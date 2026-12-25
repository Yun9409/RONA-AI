package com.korastudio.app;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.LocaleManager;
import android.app.WallpaperManager;
import android.content.ClipData;
import android.content.ComponentCallbacks2;
import android.content.ComponentName;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Debug;
import android.os.Environment;
import android.os.HardwarePropertiesManager;
import android.os.LocaleList;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.os.StatFs;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.system.Os;
import android.util.Base64;
import android.view.inputmethod.InputMethodInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.result.ActivityResult;
import androidx.appcompat.app.AppCompatDelegate;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.os.LocaleListCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.PushbackInputStream;
import java.io.RandomAccessFile;
import java.lang.ref.WeakReference;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.HttpURLConnection;
import java.util.Enumeration;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipInputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.io.BufferedOutputStream;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "KoraOnDevice",
    permissions = {
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
    }
)
public class KoraOnDevicePlugin extends Plugin {
    private static final ExecutorService IO_EXECUTOR = newBoundedDaemonPool("kora-io-pool-", 24, 256);
    private static final ExecutorService ENGINE_LIFECYCLE_EXECUTOR = newLifecycleDaemonPool("kora-engine-lifecycle-", 2);
    private static final ExecutorService FILE_SAVE_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final Pattern UNIX_PROC_PID_PATTERN = Pattern.compile("\\bpid=(\\d+)");
    private static volatile WeakReference<KoraOnDevicePlugin> sActivePlugin = null;
    private final Object gameDirMigrationLock = new Object();
    private final Object legacyFastModelsLock = new Object();
    private final Map<String, NativeFileSaveSession> nativeFileSaveSessions = new ConcurrentHashMap<>();
    private final Map<String, File> ronaModuleZipUploadFiles = new ConcurrentHashMap<>();
    private final KoraAiCoreBridge aiCoreBridge = new KoraAiCoreBridge();
    private volatile KoraMlKitGenAiBridge mlKitBridge = null;
    private final AtomicInteger embeddingGemmaActiveOps = new AtomicInteger(0);
    private final AtomicInteger llamaActiveInferenceOps = new AtomicInteger(0);
    private final AtomicLong latestGallerySearchToken = new AtomicLong(0L);
    private final AtomicInteger latestGallerySearchReqId = new AtomicInteger(0);

    private synchronized KoraMlKitGenAiBridge getMlKitBridge() {
        if (mlKitBridge == null) {
            mlKitBridge = new KoraMlKitGenAiBridge(getContext().getApplicationContext(), aiCoreBridge);
        }
        return mlKitBridge;
    }

    private static final class NativeFileSaveSession {
        final String id;
        final String fileName;
        final String mimeType;
        final String displayPath;
        final Uri mediaStoreUri;
        final File legacyFile;
        final OutputStream out;
        long bytesWritten = 0L;

        NativeFileSaveSession(
            String id,
            String fileName,
            String mimeType,
            String displayPath,
            Uri mediaStoreUri,
            File legacyFile,
            OutputStream out
        ) {
            this.id = id;
            this.fileName = fileName;
            this.mimeType = mimeType;
            this.displayPath = displayPath;
            this.mediaStoreUri = mediaStoreUri;
            this.legacyFile = legacyFile;
            this.out = out;
        }
    }

    @Override
    public void load() {
        super.load();
        sActivePlugin = new WeakReference<>(this);
        KoraMediaVaultManager.ensureSubtitleBridgeRegistered();
        RonaSubtitleHostBridge.setLlmDelegate(new RonaSubtitleHostBridge.LlmDelegate() {
            @Override
            public String prepareMediaSubtitleLlmSwap(Context ctx, File targetGguf, int requestedCtx) {
                return prepareMediaSubtitleLlmSwapStatic(ctx, targetGguf, requestedCtx);
            }

            @Override
            public void releaseMediaSubtitleLlmSwap(boolean restoreMainLlm) {
                releaseMediaSubtitleLlmSwapStatic(restoreMainLlm);
            }

            @Override
            public String getLocalLlamaCompletionsUrl() {
                return getLocalLlamaCompletionsUrlStatic();
            }

            @Override
            public String getLocalLlamaBearerToken() {
                return getLocalLlamaBearerTokenStatic();
            }

            @Override
            public boolean isAiCoreAvailable() {
                return isAiCoreAvailableStatic();
            }

            @Override
            public String translateViaAiCoreLightweight(String prompt) {
                return translateViaAiCoreLightweightStatic(prompt);
            }

            @Override
            public String getActiveMediaSwapModelName() {
                return getActiveMediaSwapModelNameStatic();
            }

            @Override
            public boolean hasSavedMainSlotSnapshot() {
                return hasSavedMainSlotSnapshotStatic();
            }
        });
        IO_EXECUTOR.execute(this::ensureManagedGameDirsHiddenFromMediaStore);
        IO_EXECUTOR.execute(() -> reconcileLegacyFastModelsInternal(getContext()));
        restoreMobileNodeIfPersistedEnabled();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        restoreMobileNodeIfPersistedEnabled();
    }

    private void restoreMobileNodeIfPersistedEnabled() {
        final Context rawCtx = getContext();
        final Context appCtx = rawCtx != null
            ? (rawCtx.getApplicationContext() != null ? rawCtx.getApplicationContext() : rawCtx)
            : null;
        if (appCtx == null) return;
        if (!RonaMobileNodeServer.isPersistedEnabled(appCtx)) return;
        final int savedPort = RonaMobileNodeServer.getPersistedPort(appCtx);
        IO_EXECUTOR.execute(() -> {
            try {
                if (!RonaMobileNodeServer.isPersistedEnabled(appCtx)) return;
                RonaMobileNodeServer srv = getOrCreateMobileNodeServer();
                boolean wasRunning = srv.isRunning();
                boolean standbyActive = KoraKeepAliveService.isMobileNodeStandbyActive();
                if (!wasRunning || !standbyActive) {
                    JSONObject status = srv.start(savedPort);
                    try {
                        notifyListeners("mobileNodeStatusChanged", new JSObject(status.toString()));
                    } catch (Throwable ignored) {
                    }
                }
            } catch (Throwable t) {
                android.util.Log.w("KoraOnDevicePlugin", "모바일 노드 자동 복원 실패: " + t.getMessage());
            }
        });
    }

    private static ExecutorService newLifecycleDaemonPool(final String namePrefix, int threads) {
        final AtomicInteger seq = new AtomicInteger(1);
        ThreadPoolExecutor pool = new ThreadPoolExecutor(
            threads,
            threads,
            60L,
            TimeUnit.SECONDS,
            new LinkedBlockingQueue<Runnable>(),
            r -> {
                Thread t = new Thread(r, namePrefix + seq.getAndIncrement());
                t.setDaemon(true);
                return t;
            }
        );
        pool.allowCoreThreadTimeOut(true);
        return pool;
    }

    private static ExecutorService newBoundedDaemonPool(final String namePrefix, int threads, int queueCapacity) {
        final AtomicInteger seq = new AtomicInteger(1);
        ThreadPoolExecutor pool = new ThreadPoolExecutor(
            threads,
            threads,
            60L,
            TimeUnit.SECONDS,
            new LinkedBlockingQueue<Runnable>(queueCapacity),
            r -> {
                Thread t = new Thread(r, namePrefix + seq.getAndIncrement());
                t.setDaemon(true);
                return t;
            },
            new ThreadPoolExecutor.CallerRunsPolicy()
        );
        pool.allowCoreThreadTimeOut(true);
        return pool;
    }

    private boolean isSdBusyInternal() {
        Process p = sdProcess;
        return p != null
            && p.isAlive()
            && !"idle".equals(sdCurrentStage)
            && !"ready".equals(sdCurrentStage)
            && !"error".equals(sdCurrentStage);
    }

    private boolean isEmbeddingGemmaBusy() {
        return embeddingGemmaActiveOps.get() > 0;
    }

    private boolean isLlamaServerSlotsBusy() {
        Process p = llamaProcess;
        if (p == null || !p.isAlive()) return false;
        int port = llamaPort > 0 ? llamaPort : 8080;
        HttpURLConnection conn = null;
        try {
            URL url = new URL("http://127.0.0.1:" + port + "/slots");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(400);
            conn.setReadTimeout(700);
            conn.setUseCaches(false);
            String token = getOrCreateLocalLlmApiToken();
            if (token != null && !token.isEmpty()) {
                conn.setRequestProperty("Authorization", "Bearer " + token);
            }
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                return false;
            }
            String body;
            try (InputStream is = conn.getInputStream()) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = is.read(buf)) != -1) {
                    baos.write(buf, 0, n);
                }
                body = new String(baos.toByteArray(), StandardCharsets.UTF_8).trim();
            }
            if (body.isEmpty()) return false;
            JSONArray slots = null;
            if (body.startsWith("[")) {
                slots = new JSONArray(body);
            } else if (body.startsWith("{")) {
                JSONObject obj = new JSONObject(body);
                slots = obj.optJSONArray("slots");
                if (slots == null && (obj.optBoolean("is_processing", false) || obj.optInt("state", 0) != 0)) {
                    return true;
                }
            }
            if (slots != null) {
                for (int i = 0; i < slots.length(); i++) {
                    JSONObject slot = slots.optJSONObject(i);
                    if (slot == null) continue;
                    if (slot.optBoolean("is_processing", false) || slot.optInt("state", 0) != 0) {
                        return true;
                    }
                }
            }
            return false;
        } catch (SocketTimeoutException timeout) {
            // A live llama-server timing out on /slots is typically saturated mid-prefill/decode.
            Process stillAlive = llamaProcess;
            return stillAlive != null && stillAlive.isAlive();
        } catch (Throwable ignored) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private boolean isLlamaInferenceActive() {
        Process p = llamaProcess;
        if (p == null || !p.isAlive()) {
            return false;
        }
        if (llamaActiveInferenceOps.get() > 0 || mediaSubtitleSwapActive) {
            return true;
        }
        return isLlamaServerSlotsBusy();
    }

    @PluginMethod
    public void setKeepAliveWorkloadState(PluginCall call) {
        final boolean llmActive = safeBool(call, "llmActive", false);
        final boolean imageActive = safeBool(call, "imageActive", false);
        llamaActiveInferenceOps.set(llmActive ? 1 : 0);
        Context ctx = getContext();
        KoraKeepAliveService.setTaskActive(ctx, "llama_inference", llmActive);
        KoraKeepAliveService.setTaskActive(ctx, "js_image_generation", imageActive);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("active", KoraKeepAliveService.hasActiveTasks());
        call.resolve(ret);
    }

    public static void onSystemTrimMemory(int level) {
        WeakReference<KoraOnDevicePlugin> ref = sActivePlugin;
        KoraOnDevicePlugin plugin = ref != null ? ref.get() : null;
        if (plugin == null) return;
        // Foreground severe pressure: unload ONLY an idle sd-server (never an active generation / chat engine).
        if (level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL) {
            if (plugin.sdProcess != null && plugin.sdProcess.isAlive()) {
                ENGINE_LIFECYCLE_EXECUTOR.execute(() -> {
                    synchronized (plugin.engineSwitchLock) {
                        final boolean stillBusy = plugin.isSdBusyInternal();
                        if (!stillBusy && plugin.stopSdInternal()) {
                            System.gc();
                        }
                    }
                });
            }
            return;
        }
        // When Android signals background moderate/complete memory pressure, proactively unload
        // ONLY idle local engines while protecting active LiteRT-LM, llama.cpp, EmbeddingGemma 2,
        // and busy sd-server workloads.
        if (level >= ComponentCallbacks2.TRIM_MEMORY_MODERATE) {
            ENGINE_LIFECYCLE_EXECUTOR.execute(() -> {
                final boolean llamaBusy = plugin.isLlamaInferenceActive();
                final boolean liteRtBusy = plugin.liteRtRuntime.hasActiveConversation();
                final boolean embeddingBusy = plugin.isEmbeddingGemmaBusy();
                final boolean sdBusy = plugin.isSdBusyInternal();
                final boolean excludeSd = sdBusy || level < ComponentCallbacks2.TRIM_MEMORY_COMPLETE;
                plugin.ensureAllLocalEnginesUnloadedInternal(
                    "onTrimMemory(" + level + ")",
                    false,
                    excludeSd,
                    llamaBusy,
                    liteRtBusy,
                    embeddingBusy,
                    null,
                    false
                );
            });
        }
    }

    private static final Set<String> VALID_KV_TYPES = new HashSet<>(Arrays.asList(
        "f32", "f16", "bf16", "q8_0", "q5_1", "q5_0", "q4_1", "q4_0", "iq4_nl"
    ));

    private static final Set<String> VALID_BUILTIN_TEMPLATES = new HashSet<>(Arrays.asList(
        "chatml", "llama3", "gemma", "deepseek3", "mistral-v3", "command-r", "phi3", "phi4", "zephyr", "vicuna"
    ));

    // Embedded llama.cpp process state (.gguf)
    private volatile Process llamaProcess = null;
    private volatile String llamaLoadedModel = "";
    private volatile String llamaLoadedPath = "";
    private volatile String llamaLoadedMmprojPath = "";
    private volatile String llamaLoadedDraftPath = "";
    private volatile String llamaActiveBackend = "";
    private volatile String llamaBackendKind = "";
    private volatile String llamaFallbackReason = "";
    private volatile int llamaPort = 8080;
    private volatile int llamaLoadedContextSize = 0;
    private volatile int llamaRequestedContextSize = 0;
    private volatile int llamaEffectiveThreads = 0;
    private volatile int llamaEffectiveThreadsBatch = 0;
    private volatile int llamaEffectiveBatchSize = 0;
    private volatile int llamaEffectiveUbatchSize = 0;
    private volatile boolean llamaSpecNgramActive = false;
    private volatile String llamaActiveSpecNgramType = "";
    private volatile boolean llamaSpecMtpActive = false;
    private volatile String llamaActiveSpecMtpType = "";
    private volatile String llamaLoadedMtpModelPath = "";
    private volatile int llamaActiveSpecMtpDraftMax = 0;
    private volatile boolean llamaExtraArgsFallback = false;
    private volatile boolean llamaDraftFallback = false;
    private volatile boolean llamaMtpFallback = false;
    private volatile String llamaMemoryPressureWarning = "";
    private final Deque<String> llamaLogRing = new ArrayDeque<>();
    // Cached runtime capability probe for bundled libllama_server.so
    private volatile boolean llamaCapsProbed = false;
    private volatile boolean llamaSupportsLoadModeFlag = false;
    private volatile boolean llamaSupportsDeviceFlag = false;
    private volatile boolean llamaSupportsContextShiftFlag = true;
    private volatile boolean llamaSupportsNoJinjaFlag = true;
    private volatile boolean llamaSupportsNoWebuiFlag = true;
    private volatile boolean llamaSupportsNoWarmupFlag = true;
    private volatile boolean llamaSupportsCorsOriginsFlag = false;
    private volatile boolean llamaSupportsReasoningFormatFlag = false;
    private volatile boolean llamaSupportsReasoningBudgetFlag = false;
    private volatile int llamaActiveReasoningBudget = -1;
    private volatile boolean llamaSupportsCacheReuseFlag = false;
    private volatile boolean llamaSupportsApiKeyFlag = false;
    private volatile boolean llamaSupportsSpecTypeFlag = false;
    private volatile String llamaBestNgramSpecType = "";
    private volatile boolean llamaSupportsMtpSpec = false;
    private volatile String llamaBestMtpSpecType = "";
    private volatile boolean llamaSupportsSpecNgramSizeNFlag = false;
    private volatile boolean llamaSupportsSpecDraftNMaxFlag = false;
    private volatile boolean llamaSupportsDraftMaxFlag = false;
    private volatile String llamaBestDraftMaxFlag = "";
    private volatile boolean llamaSupportsDraftMinFlag = false;
    private volatile boolean llamaSupportsSpecDraftModelFlag = false;
    private volatile boolean llamaSupportsDraftModelFlag = false;
    private volatile String llamaBestDraftModelFlag = "";
    private volatile boolean llamaSupportsSlotSavePathFlag = false;
    private volatile boolean llamaSupportsCpuMoeFlag = false;
    private volatile boolean llamaSupportsNCpuMoeFlag = false;
    private volatile boolean llamaSupportsNoRepackFlag = false;
    private volatile String llamaActiveMoeMode = "auto";
    private volatile int llamaActiveNCpuMoe = 0;
    private final AtomicLong llamaLoadGeneration = new AtomicLong(0L);
    private final AtomicBoolean llamaLoadInFlight = new AtomicBoolean(false);
    private volatile long activeLlamaLoadGen = 0L;
    private volatile String localLlmApiToken = "";

    // Embedded stable-diffusion.cpp (sd-server) process state
    private volatile Process sdProcess = null;
    private volatile int sdPort = 8081;
    private volatile String sdLoadedModel = "";
    private volatile String sdLoadedSignature = "";
    private volatile String sdActiveBackend = "";
    private volatile String sdBackendKind = "";
    private volatile String sdBackendOffloadSuffix = "";
    private volatile boolean sdVulkanSafeActive = false;
    private volatile int sdVulkanCompatLevel = 0;
    private volatile boolean sdOpenClRuntimeFailed = false;
    private volatile boolean sdHexagonRuntimeFailed = false;
    private volatile boolean sdHtpDevicesProbed = false;
    private volatile List<String> sdDetectedHtpDevices = Collections.emptyList();
    private volatile int sdDetectedHexagonArch = 0;
    private volatile int sdDetectedPhysicalCdspCount = 1;
    private volatile String sdHexagonSupportCheckedDir = null;
    private volatile boolean sdHexagonSupportCached = false;
    private volatile int sdLiveStep = 0;
    private volatile int sdLiveTotalSteps = 0;
    private static final Pattern SD_PROGRESS_STEP_PAT = Pattern.compile(
        "\\|\\s*(\\d+)\\s*/\\s*(\\d+)\\s*-\\s*[\\d.]+\\s*(?:s/it|it/s)",
        Pattern.CASE_INSENSITIVE
    );
    private volatile String sdFallbackReason = "";
    private volatile String sdDiagnosticSummary = "";
    private volatile boolean sdLastRunWasNeodragon = false;
    private volatile String sdLoadedComponentsSummary = "";
    private volatile String sdCurrentStage = "idle";
    private volatile String sdLastLogLine = "";
    private volatile int sdLastExitCode = -1;
    private volatile int sdLastAttemptRawExit = Integer.MIN_VALUE;
    private volatile boolean sdLastAttemptWasAlive = false;
    private volatile String sdLastCrashReason = "";
    private volatile long sdAvailRamMb = 0L;
    private volatile long sdTotalRamMb = 0L;
    private volatile long sdStageTeMs = 0L;
    private volatile long sdStageDitMs = 0L;
    private volatile int sdStageDitSteps = 0;
    private volatile long sdStageHiresMs = 0L;
    private volatile long sdStageVaeMs = 0L;
    private volatile long sdStageUpscaleMs = 0L;
    private volatile boolean sdTimingCycleDone = false;
    private volatile boolean sdTimingCycleOpen = false;
    private volatile long sdTimingCycleId = 0L;
    private volatile String sdLastTimingSummary = "";
    private final SdPipelineStageMachine sdStageMachine = new SdPipelineStageMachine();
    private final Deque<String> sdLogRing = new ArrayDeque<>();
    private final Deque<String> sdProcessRawLines = new ArrayDeque<>();
    private volatile String localSdApiToken = "";

    // ---- SD diagnostics (real-time log viewer) ----
    private static final Pattern SD_HTP_ARCH_PAT = Pattern.compile(
        "\\bhtp\\s*arch\\s*v?(73|75|79|81|85)\\b|\\bv(73|75|79|81|85)\\b",
        Pattern.CASE_INSENSITIVE
    );
    private static final ExecutorService SD_LOG_EXECUTOR = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "kora-sd-log-writer");
        t.setDaemon(true);
        return t;
    });
    private static final int SD_LOG_RING_MAX = 160;
    private static final long SD_LOG_FILE_MAX_BYTES = 256L * 1024L;
    private volatile String sdLastCliArgsSummary = "";
    private volatile long sdLastLogAtMs = 0L;
    private volatile long sdStageStartedAtMs = 0L;
    private volatile long sdTeStartedAtMs = 0L;
    private volatile long sdDitStartedAtMs = 0L;
    private volatile long sdHiresStartedAtMs = 0L;
    private volatile long sdVaeStartedAtMs = 0L;
    private volatile long sdUpscaleStartedAtMs = 0L;
    private volatile int sdLastPollHttpStatus = 0;
    private volatile String sdLastPollError = "";
    private final Object sdLogFileQueueLock = new Object();
    private final Deque<String> sdLogFilePending = new ArrayDeque<>();
    private final AtomicBoolean sdLogFileFlushScheduled = new AtomicBoolean(false);
    private volatile long sdLogFileBytesWritten = 0L;
    private static final DateTimeFormatter SD_LOG_TIME_FORMATTER =
        DateTimeFormatter.ofPattern("HH:mm:ss.SSS", Locale.US).withZone(ZoneId.systemDefault());
    private static final DateTimeFormatter SD_LOG_HEADER_FORMATTER =
        DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss", Locale.US).withZone(ZoneId.systemDefault());

    private void syncSdStageFieldsFromMachine(boolean applyErrorFlags) {
        sdCurrentStage = sdStageMachine.currentStage;
        sdStageStartedAtMs = sdStageMachine.stageStartedAtMs;
        sdTeStartedAtMs = sdStageMachine.teStartedAtMs;
        sdDitStartedAtMs = sdStageMachine.ditStartedAtMs;
        sdHiresStartedAtMs = sdStageMachine.hiresStartedAtMs;
        sdVaeStartedAtMs = sdStageMachine.vaeStartedAtMs;
        sdUpscaleStartedAtMs = sdStageMachine.upscaleStartedAtMs;
        sdStageTeMs = sdStageMachine.stageTeMs;
        sdStageDitMs = sdStageMachine.stageDitMs;
        sdStageDitSteps = sdStageMachine.stageDitSteps;
        sdStageHiresMs = sdStageMachine.stageHiresMs;
        sdStageVaeMs = sdStageMachine.stageVaeMs;
        sdStageUpscaleMs = sdStageMachine.stageUpscaleMs;
        sdTimingCycleDone = sdStageMachine.timingCycleDone;
        sdTimingCycleOpen = sdStageMachine.timingCycleOpen;
        sdTimingCycleId = sdStageMachine.timingCycleId;
        sdLastTimingSummary = sdStageMachine.lastTimingSummary;
        sdLiveStep = sdStageMachine.liveStep;
        sdLiveTotalSteps = sdStageMachine.liveTotalSteps;
        if (applyErrorFlags) {
            if (sdStageMachine.hexagonRuntimeFailed) {
                sdHexagonRuntimeFailed = true;
            }
            if (sdStageMachine.openClRuntimeFailed) {
                sdOpenClRuntimeFailed = true;
            }
            if (sdStageMachine.didErrorOnLastLine) {
                sdLastCrashReason = sdStageMachine.lastCrashReason;
            } else if (sdStageMachine.didOpenNewCycleOnLastLine) {
                sdLastCrashReason = "";
            }
        }
    }

    private void resetSdStageTracking(String initialStage) {
        sdStageMachine.reset(initialStage, System.currentTimeMillis());
        syncSdStageFieldsFromMachine(false);
        KoraKeepAliveService.setTaskActive(
            getContext(),
            "sd_generation",
            SdPipelineStageMachine.isActiveRunningStage(sdCurrentStage)
        );
    }

    private void setSdCurrentStage(String nextStage) {
        final String next = nextStage != null ? nextStage : "idle";
        final long now = System.currentTimeMillis();
        sdStageMachine.setStage(next, now);
        sdCurrentStage = sdStageMachine.currentStage;
        sdStageStartedAtMs = sdStageMachine.stageStartedAtMs;
        sdTeStartedAtMs = sdStageMachine.teStartedAtMs;
        sdDitStartedAtMs = sdStageMachine.ditStartedAtMs;
        sdHiresStartedAtMs = sdStageMachine.hiresStartedAtMs;
        sdVaeStartedAtMs = sdStageMachine.vaeStartedAtMs;
        sdUpscaleStartedAtMs = sdStageMachine.upscaleStartedAtMs;
        sdStageHiresMs = sdStageMachine.stageHiresMs;
        sdStageUpscaleMs = sdStageMachine.stageUpscaleMs;
        final boolean sdStageBusy = SdPipelineStageMachine.isActiveRunningStage(sdCurrentStage);
        KoraKeepAliveService.setTaskActive(getContext(), "sd_generation", sdStageBusy);
    }

    private File getSdLastRunLogFile() {
        return new File(new File(getContext().getFilesDir(), "rona_logs"), "sd_last_run.log");
    }

    private void resetSdLastRunLogFileAsync(final String headerText) {
        final File logFile = getSdLastRunLogFile();
        synchronized (sdLogFileQueueLock) {
            sdLogFilePending.clear();
            sdLogFileBytesWritten = 0L;
        }
        final String stamp = SD_LOG_HEADER_FORMATTER.format(Instant.now());
        SD_LOG_EXECUTOR.execute(() -> {
            try {
                File dir = logFile.getParentFile();
                if (dir != null && !dir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    dir.mkdirs();
                }
                if (dir != null) ensureNoMediaFile(dir, false);
                byte[] head = ("=== RONA SD Run Log (" + stamp + ") ===\n" + headerText + "\n")
                    .getBytes(StandardCharsets.UTF_8);
                try (FileOutputStream fos = new FileOutputStream(logFile, false)) {
                    fos.write(head);
                }
                sdLogFileBytesWritten = head.length;
            } catch (Throwable ignored) {
                // best-effort diagnostics
            }
        });
    }

    private void enqueueSdLastRunLogLine(final String line) {
        if (line == null || line.isEmpty()) return;
        synchronized (sdLogFileQueueLock) {
            if (sdLogFilePending.size() >= 256) sdLogFilePending.removeFirst();
            sdLogFilePending.addLast("[" + SD_LOG_TIME_FORMATTER.format(Instant.now()) + "] " + line);
        }
        scheduleSdLastRunLogFlush();
    }

    private void scheduleSdLastRunLogFlush() {
        if (!sdLogFileFlushScheduled.compareAndSet(false, true)) return;
        final File logFile = getSdLastRunLogFile();
        SD_LOG_EXECUTOR.execute(() -> {
            try {
                sdLogFileFlushScheduled.set(false);
                final StringBuilder sb = new StringBuilder();
                synchronized (sdLogFileQueueLock) {
                    while (!sdLogFilePending.isEmpty()) {
                        sb.append(sdLogFilePending.removeFirst()).append('\n');
                    }
                }
                if (sb.length() == 0) return;
                if (sdLogFileBytesWritten >= SD_LOG_FILE_MAX_BYTES) return;
                byte[] data = sb.toString().getBytes(StandardCharsets.UTF_8);
                if (sdLogFileBytesWritten + data.length > SD_LOG_FILE_MAX_BYTES) {
                    data = "[KORA-SD-LOG] log file capped at 256KB\n".getBytes(StandardCharsets.UTF_8);
                    sdLogFileBytesWritten = SD_LOG_FILE_MAX_BYTES;
                } else {
                    sdLogFileBytesWritten += data.length;
                }
                File dir = logFile.getParentFile();
                if (dir != null && !dir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    dir.mkdirs();
                }
                try (FileOutputStream fos = new FileOutputStream(logFile, true)) {
                    fos.write(data);
                }
            } catch (Throwable ignored) {
                // best-effort diagnostics
            }
        });
    }

    private void flushSdLastRunLogNow() {
        scheduleSdLastRunLogFlush();
    }

    private String getSdFullLogs(int maxLines) {
        synchronized (sdLogRing) {
            int skip = Math.max(0, sdLogRing.size() - Math.max(10, maxLines));
            StringBuilder sb = new StringBuilder();
            int i = 0;
            for (String s : sdLogRing) {
                if (i++ < skip) continue;
                if (s == null) continue;
                sb.append(s.length() > 600 ? s.substring(0, 600) : s).append('\n');
            }
            return sb.toString();
        }
    }

    private static String normalizeSdBackendKindLabel(String kind, String active) {
        String k = kind != null ? kind.toLowerCase(Locale.ROOT) : "";
        if ("hexagon".equals(k)) {
            String a = active != null ? active : "";
            java.util.regex.Matcher m = Pattern.compile("HTP\\d(?:~\\d)?").matcher(a);
            return m.find() ? m.group() : "HTP0";
        }
        if ("opencl".equals(k)) return "OpenCL";
        if ("vulkan".equals(k)) return "Vulkan";
        if ("litert_cpu".equals(k)) return "LiteRT CPU";
        if ("cpu".equals(k)) return "CPU";
        return "";
    }

    private JSObject buildSdPollDiagObject(boolean includeLogs) {
        final Process p = sdProcess;
        final boolean alive = p != null && p.isAlive();
        final long nowMs = System.currentTimeMillis();
        JSObject o = new JSObject();
        o.put("alive", alive);
        o.put("running", alive);
        o.put("exitCode", alive ? -1 : sdLastExitCode);
        o.put("crashReason", sdLastCrashReason != null ? sdLastCrashReason : "");
        o.put("backend", sdActiveBackend != null ? sdActiveBackend : "");
        o.put("backendKind", normalizeSdBackendKindLabel(sdBackendKind, sdActiveBackend));
        o.put("cliArgsSummary", sdLastCliArgsSummary);
        o.put("fallbackReason", sdFallbackReason != null ? sdFallbackReason : "");
        o.put("diagSummary", sdDiagnosticSummary != null ? sdDiagnosticSummary : "");
        final String pollStage = alive ? sdCurrentStage : (sdLastCrashReason != null && !sdLastCrashReason.isEmpty() ? "error" : "idle");
        o.put("stage", pollStage);
        o.put("stageStartedAtMs", sdStageStartedAtMs);
        o.put("stageElapsedMs", alive && SdPipelineStageMachine.isActiveRunningStage(pollStage) && sdStageStartedAtMs > 0L ? Math.max(0L, nowMs - sdStageStartedAtMs) : 0L);
        o.put("teStartedAtMs", sdTeStartedAtMs);
        o.put("ditStartedAtMs", sdDitStartedAtMs);
        o.put("hiresStartedAtMs", sdHiresStartedAtMs);
        o.put("vaeStartedAtMs", sdVaeStartedAtMs);
        o.put("upscaleStartedAtMs", sdUpscaleStartedAtMs);
        o.put("stageTeMs", sdStageTeMs);
        o.put("stageDitMs", sdStageDitMs);
        o.put("stageDitSteps", sdStageDitSteps);
        o.put("stageHiresMs", sdStageHiresMs);
        o.put("hiresMs", sdStageHiresMs);
        o.put("stageVaeMs", sdStageVaeMs);
        o.put("stageUpscaleMs", sdStageUpscaleMs);
        o.put("upscaleMs", sdStageUpscaleMs);
        o.put("timingSummary", sdLastTimingSummary != null ? sdLastTimingSummary : "");
        o.put("timingCycleDone", sdTimingCycleDone);
        o.put("timingCycleId", sdTimingCycleId);
        o.put("lastLog", sdLastLogLine != null ? sdLastLogLine : "");
        o.put("lastLogAtMs", sdLastLogAtMs);
        o.put("lastLogAgeMs", sdLastLogAtMs > 0L ? Math.max(0L, nowMs - sdLastLogAtMs) : -1L);
        o.put("lastPollHttpStatus", sdLastPollHttpStatus);
        o.put("lastPollError", sdLastPollError);
        o.put("liveStep", alive ? sdLiveStep : 0);
        o.put("liveTotalSteps", alive ? sdLiveTotalSteps : 0);
        if (includeLogs || !alive || "error".equals(sdCurrentStage)) {
            o.put("recentLogs", getSdRecentLogs(6));
            o.put("logTail", getSdLogTail());
        }
        return o;
    }

    private synchronized String getOrCreateLocalLlmApiToken() {
        if (localLlmApiToken == null || localLlmApiToken.isEmpty()) {
            localLlmApiToken = UUID.randomUUID().toString().replace("-", "")
                + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        }
        return localLlmApiToken;
    }

    private synchronized String getOrCreateLocalSdApiToken() {
        if (localSdApiToken == null || localSdApiToken.isEmpty()) {
            localSdApiToken = UUID.randomUUID().toString().replace("-", "")
                + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        }
        return localSdApiToken;
    }

    private static String resolveSafeLocalCorsOrigin(String rawOrigin) {
        if (rawOrigin == null) return null;
        if (rawOrigin.indexOf('\r') >= 0 || rawOrigin.indexOf('\n') >= 0) return null;
        String trimmed = rawOrigin.trim();
        if (trimmed.isEmpty()) return null;
        if ("capacitor://localhost".equalsIgnoreCase(trimmed)) {
            return "capacitor://localhost";
        }
        try {
            URL u = new URL(trimmed);
            String scheme = u.getProtocol() != null ? u.getProtocol().toLowerCase(Locale.ROOT) : "";
            String host = u.getHost() != null ? u.getHost().toLowerCase(Locale.ROOT) : "";
            if (("http".equals(scheme) || "https".equals(scheme))
                && ("localhost".equals(host) || "127.0.0.1".equals(host))) {
                int port = u.getPort();
                return scheme + "://" + host + (port > 0 ? ":" + port : "");
            }
        } catch (Exception ignored) {
            // Invalid URL
        }
        return null;
    }

    private static boolean isAllowedLocalHttpHostHeader(String hostHeader) {
        if (hostHeader == null || hostHeader.trim().isEmpty()) return true;
        String h = hostHeader.trim().toLowerCase(Locale.ROOT);
        int colon = h.lastIndexOf(':');
        if (colon > 0 && !h.startsWith("[")) {
            h = h.substring(0, colon);
        }
        return "127.0.0.1".equals(h) || "localhost".equals(h);
    }

    // Global mutual-exclusion lock so ONLY ONE on-device LLM engine (llama.cpp or LiteRT-LM) is ever resident in RAM
    private final Object engineSwitchLock = new Object();

    // Embedded Google AI Edge LiteRT-LM state (.litertlm / .task)
    private final KoraLiteRtEngine liteRtRuntime = new KoraLiteRtEngine(new KoraLiteRtEngine.HostBridge() {
        @Override public Context getContext() { return KoraOnDevicePlugin.this.getContext(); }
        @Override public ExecutorService getIoExecutor() { return IO_EXECUTOR; }
        @Override public void ensureAllLocalEnginesUnloaded(String reason) { ensureAllLocalEnginesUnloadedInternal(reason); }
        @Override public long getAvailableRamBytes() { return readRealMemoryStats().availBytes; }
        @Override public void sweepBackgroundAppsIfAllowed() { if (Build.VERSION.SDK_INT < 34 || hasSuBinary()) sweepNonEssentialBackgroundApps(); }
        @Override public String getOrCreateLocalLlmApiToken() { return KoraOnDevicePlugin.this.getOrCreateLocalLlmApiToken(); }
        @Override public boolean isAllowedLocalHttpHostHeader(String h) { return KoraOnDevicePlugin.isAllowedLocalHttpHostHeader(h); }
        @Override public void emitLiteRtDelta(String requestId, String delta) {
            JSObject ev = new JSObject();
            ev.put("requestId", requestId);
            ev.put("delta", delta);
            notifyListeners("liteRtChunk", ev);
        }
        @Override public void emitLiteRtReplace(String requestId, String text) {
            JSObject ev = new JSObject();
            ev.put("requestId", requestId);
            ev.put("replace", true);
            ev.put("text", text);
            notifyListeners("liteRtChunk", ev);
        }
    });

    // On-device EmbeddingGemma 2 (.litertlm) multimodal search engine (lazy-loaded only on user search, bfloat16/float32 ONLY)
    private final KoraEmbeddingGemmaEngine embeddingGemmaEngine = new KoraEmbeddingGemmaEngine(
        new KoraEmbeddingGemmaEngine.HostBridge() {
            @Override
            public Context getContext() {
                return KoraOnDevicePlugin.this.getContext();
            }

            @Override
            public void onBeforeEmbeddingLoad(long estimatedModelBytes) {
                long avail = readRealMemoryStats().availBytes;
                long needed = Math.max(512L * 1024L * 1024L, estimatedModelBytes + 384L * 1024L * 1024L);
                if (avail > 0 && avail < needed) {
                    ensureAllLocalEnginesUnloadedInternal("embeddingGemmaLowRam", true, false, null, false);
                }
            }
        }
    );

    // Short TTL cache for thermal sysfs/hwmon polling to avoid redundant file reads on every turn
    private final Object thermalCacheLock = new Object();
    private long lastThermalScanMs = 0L;
    private List<ThermalSensorReading> cachedThermalSensors = Collections.emptyList();
    private ThermalSensorReading cachedBestPrimaryThermal = null;
    private ThermalSensorReading cachedBestChipThermal = null;
    private double cachedBatteryTempC = -1.0;
    private int cachedThermalStatus = 0;
    private double cachedThermalHeadroom = -1.0;

    // Native on-device Model / LoRA / Companion file downloader state
    private final Object downloadLock = new Object();
    private volatile boolean dlActive = false;
    private volatile boolean dlCancelRequested = false;
    private volatile String dlId = "";
    private volatile String dlFileName = "";
    private volatile String dlTargetPath = "";
    private volatile long dlDownloadedBytes = 0L;
    private volatile long dlTotalBytes = 0L;
    private volatile String dlStatus = "idle";
    private volatile String dlError = "";
    private volatile long dlSpeedBytesPerSec = 0L;
    private volatile int dlHttpStatus = 0;
    private volatile String dlMetaJson = "";

    // Component auto-updater progress state (Web OTA / RisuAI OTA / In-place APK update)
    private final AtomicBoolean updateInProgress = new AtomicBoolean(false);
    private final AtomicBoolean risuOtaInProgress = new AtomicBoolean(false);
    private volatile boolean updateActive = false;
    private volatile String updateStage = "idle";
    private volatile String updateComponent = "";
    private volatile int updatePercent = 0;
    private volatile long updateDownloadedBytes = 0L;
    private volatile long updateTotalBytes = 0L;
    private volatile String updateMessage = "";

    private File getNativeBinary(String fileName) {
        String libDir = getContext().getApplicationInfo().nativeLibraryDir;
        return new File(libDir, fileName);
    }

    private boolean hasAllFilesAccess() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.READ_EXTERNAL_STORAGE
        ) == PackageManager.PERMISSION_GRANTED;
    }

    private int safeInt(PluginCall call, String key, int fallback) {
        Integer v = call.getInt(key, fallback);
        return v != null ? v : fallback;
    }

    private double safeDouble(PluginCall call, String key, double fallback) {
        Double v = call.getDouble(key, fallback);
        return v != null ? v : fallback;
    }

    private boolean safeBool(PluginCall call, String key, boolean fallback) {
        Boolean v = call.getBoolean(key, fallback);
        return v != null ? v : fallback;
    }

    private static final class MemoryStats {
        long totalBytes;
        long availBytes;
        long usedBytes;
        long amAvailBytes;
        long kernelAvailBytes;
        long reclaimableBytes;
        long appPssBytes;
        boolean lowMemory;
    }

    private static final class SweepAppsResult {
        int sweptCount;
        int rootForceStoppedCount;
        boolean osRestrictedOtherApps;
        boolean usedRootKill;
    }

    private static final class ThermalSensorReading {
        final String name;
        final String label;
        final String category; // "chip" | "skin" | "battery" | "other"
        final double tempC;
        final int priority; // lower = preferred chip sensor

        ThermalSensorReading(String name, String label, String category, double tempC, int priority) {
            this.name = name;
            this.label = label;
            this.category = category;
            this.tempC = tempC;
            this.priority = priority;
        }
    }

    private long getChildProcessPid(Process proc) {
        if (proc == null || !proc.isAlive()) return -1L;
        try {
            Method m = proc.getClass().getMethod("pid");
            Object v = m.invoke(proc);
            if (v instanceof Number) return ((Number) v).longValue();
        } catch (Throwable ignored) {
            // Try reflective field fallback for Android UNIXProcess
        }
        try {
            Field f = proc.getClass().getDeclaredField("pid");
            f.setAccessible(true);
            Object v = f.get(proc);
            if (v instanceof Number) return ((Number) v).longValue();
        } catch (Throwable ignored) {
            // Unavailable on this JVM/ART build (e.g. Android hidden API restrictions)
        }
        try {
            // Android UNIXProcess.toString() includes "Process[pid=12345, ...]" via public API
            String desc = proc.toString();
            if (desc != null) {
                Matcher matcher = UNIX_PROC_PID_PATTERN.matcher(desc);
                if (matcher.find()) {
                    long parsed = Long.parseLong(matcher.group(1));
                    if (parsed > 0L) return parsed;
                }
            }
        } catch (Throwable ignored) {
            // Ignore toString fallback failure
        }
        return -1L;
    }

    private long readPidVmRssBytes(long pid) {
        if (pid <= 0L) return 0L;
        File statusFile = new File("/proc/" + pid + "/status");
        if (!statusFile.canRead()) return 0L;
        try (BufferedReader br = new BufferedReader(new FileReader(statusFile))) {
            String line;
            while ((line = br.readLine()) != null) {
                if (line.startsWith("VmRSS:")) {
                    String[] parts = line.trim().split("\\s+");
                    if (parts.length >= 2) {
                        return Math.max(0L, Long.parseLong(parts[1]) * 1024L);
                    }
                    break;
                }
            }
        } catch (Throwable ignored) {
            // Ignore unreadable /proc/<pid>/status
        }
        return 0L;
    }

    private long[] readProcessRssStats(Process proc) {
        long[] out = new long[]{ 0L, 0L }; // [0] = VmRSS bytes, [1] = RssFile bytes (mmap'd weights/libs inside /proc/meminfo Cached)
        long pid = getChildProcessPid(proc);
        if (pid <= 0L) return out;
        File statusFile = new File("/proc/" + pid + "/status");
        if (!statusFile.canRead()) return out;
        boolean foundFile = false;
        try (BufferedReader br = new BufferedReader(new FileReader(statusFile))) {
            String line;
            while ((line = br.readLine()) != null) {
                if (line.startsWith("VmRSS:")) {
                    String[] parts = line.trim().split("\\s+");
                    if (parts.length >= 2) {
                        out[0] = Math.max(0L, Long.parseLong(parts[1]) * 1024L);
                    }
                } else if (line.startsWith("RssFile:")) {
                    String[] parts = line.trim().split("\\s+");
                    if (parts.length >= 2) {
                        out[1] = Math.max(0L, Long.parseLong(parts[1]) * 1024L);
                        foundFile = true;
                    }
                }
            }
        } catch (Throwable ignored) {
            // Ignore unreadable /proc/<pid>/status
        }
        if (!foundFile && out[0] > 0L) {
            out[1] = out[0];
        }
        return out;
    }

    private MemoryStats readRealMemoryStats() {
        MemoryStats stats = new MemoryStats();
        Context ctx = getContext();
        ActivityManager am = ctx != null ? (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE) : null;
        try {
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                stats.totalBytes = Math.max(0L, mi.totalMem);
                stats.amAvailBytes = Math.max(0L, mi.availMem);
                stats.availBytes = stats.amAvailBytes;
                stats.lowMemory = mi.lowMemory;
            }
        } catch (Throwable ignored) {
            // Ignore ActivityManager fallback
        }

        // Measure current process live PSS via Debug.getMemoryInfo() — NEVER ActivityManager.getProcessMemoryInfo()
        // which Android 10+ rate-limits/caches for 5 minutes and breaks 3-second real-time monitoring.
        try {
            Debug.MemoryInfo selfMem = new Debug.MemoryInfo();
            Debug.getMemoryInfo(selfMem);
            long selfPss = Math.max(0L, selfMem.getTotalPss() * 1024L);
            if (selfPss > 0L) {
                stats.appPssBytes = selfPss;
            } else {
                long selfRss = readPidVmRssBytes(android.os.Process.myPid());
                if (selfRss > 0L) {
                    stats.appPssBytes = selfRss;
                } else {
                    Runtime rt = Runtime.getRuntime();
                    stats.appPssBytes = Math.max(0L, rt.totalMemory() - rt.freeMemory());
                }
            }
        } catch (Throwable ignored) {
            long selfRss = readPidVmRssBytes(android.os.Process.myPid());
            if (selfRss > 0L) {
                stats.appPssBytes = selfRss;
            } else {
                Runtime rt = Runtime.getRuntime();
                stats.appPssBytes = Math.max(0L, rt.totalMemory() - rt.freeMemory());
            }
        }

        // Include sibling app processes belonging to this package if readable
        try {
            if (am != null && ctx != null) {
                String myPkg = ctx.getPackageName();
                int myPid = android.os.Process.myPid();
                List<ActivityManager.RunningAppProcessInfo> procs = am.getRunningAppProcesses();
                if (procs != null) {
                    for (ActivityManager.RunningAppProcessInfo p : procs) {
                        if (p != null && p.pid != myPid && p.processName != null && p.processName.startsWith(myPkg + ":")) {
                            stats.appPssBytes += readPidVmRssBytes(p.pid);
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
            // Ignore sibling process measurement errors
        }

        // Include active native child server process (llama-server) in Kora app RAM footprint
        // and track its resident mmap'd file cache (RssFile) so active GGUF weights aren't miscounted as free RAM.
        long[] llamaRss = readProcessRssStats(llamaProcess);
        long childVmRssBytes = llamaRss[0];
        long childFileRssBytes = llamaRss[1];
        stats.appPssBytes += childVmRssBytes;

        // Read /proc/meminfo using MemAvailable as the single authoritative kernel metric.
        long procTotalKb = -1L;
        long procAvailKb = -1L;
        long procBuffersKb = 0L;
        long procCachedKb = 0L;
        long procActiveFileKb = 0L;
        long procInactiveFileKb = 0L;
        long procSReclaimKb = 0L;
        long procKReclaimKb = 0L;
        long procShmemKb = 0L;
        File meminfo = new File("/proc/meminfo");
        if (meminfo.canRead()) {
            try (BufferedReader br = new BufferedReader(new FileReader(meminfo))) {
                String line;
                while ((line = br.readLine()) != null) {
                    if (line.startsWith("MemTotal:")) procTotalKb = parseMeminfoKb(line);
                    else if (line.startsWith("MemAvailable:")) procAvailKb = parseMeminfoKb(line);
                    else if (line.startsWith("Buffers:")) procBuffersKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("Cached:")) procCachedKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("Active(file):")) procActiveFileKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("Inactive(file):")) procInactiveFileKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("SReclaimable:")) procSReclaimKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("KReclaimable:")) procKReclaimKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("Shmem:")) procShmemKb = Math.max(0L, parseMeminfoKb(line));
                }
            } catch (Throwable ignored) {
                // Keep ActivityManager numbers
            }
        }

        if (procTotalKb > 0L) {
            stats.totalBytes = procTotalKb * 1024L;
        }
        if (procAvailKb >= 0L) {
            stats.kernelAvailBytes = Math.min(stats.totalBytes, procAvailKb * 1024L);
        }

        // Informational reclaimable page/slab cache metric
        long fileCacheKb = (procActiveFileKb + procInactiveFileKb) > 0L
            ? (procActiveFileKb + procInactiveFileKb)
            : Math.max(0L, procCachedKb - procShmemKb);
        long childFileRssKb = childFileRssBytes / 1024L;
        long reclaimableCacheKb = procBuffersKb
            + Math.max(0L, fileCacheKb - childFileRssKb)
            + Math.max(procKReclaimKb, procSReclaimKb);
        stats.reclaimableBytes = Math.min(stats.totalBytes, Math.max(0L, reclaimableCacheKb * 1024L));

        // Authoritative available RAM:
        // Use Linux kernel /proc/meminfo MemAvailable directly (never Math.max with ActivityManager.availMem,
        // which over-counts reclaimable file cache by 1-2GB+ on many Android/One UI devices and under-reports used RAM).
        // Fall back to ActivityManager.availMem ONLY when /proc/meminfo MemAvailable is unreadable.
        long effectiveAvail = (procAvailKb >= 0L) ? stats.kernelAvailBytes : stats.amAvailBytes;

        // Linux si_mem_available() treats almost all Active(file)+Inactive(file) page cache as freeable,
        // so mmap'd GGUF weights actively held by llama-server are counted inside MemAvailable.
        // Subtract resident llama-server RssFile (capped to file page cache) so used/free RAM reflects true pressure.
        if (childFileRssBytes > 0L && effectiveAvail > 0L) {
            long fileCacheBytes = fileCacheKb > 0L ? (fileCacheKb * 1024L) : childFileRssBytes;
            long nonReclaimableModelCache = Math.min(childFileRssBytes, fileCacheBytes);
            effectiveAvail = Math.max(0L, effectiveAvail - nonReclaimableModelCache);
        }

        stats.availBytes = Math.max(0L, Math.min(stats.totalBytes, effectiveAvail));
        stats.usedBytes = Math.max(0L, stats.totalBytes - stats.availBytes);
        return stats;
    }

    private Set<String> buildEssentialSystemPackageSet(Context ctx, PackageManager pm) {
        Set<String> essential = new HashSet<>();
        if (ctx != null && ctx.getPackageName() != null) {
            essential.add(ctx.getPackageName());
        }
        // Core Android / Telephony / SystemUI / Security / Connectivity / Biometrics packages
        essential.addAll(Arrays.asList(
            "android",
            "system",
            "com.android.systemui",
            "com.android.phone",
            "com.android.server.telecom",
            "com.android.incallui",
            "com.samsung.android.incallui",
            "com.android.providers.telephony",
            "com.android.providers.settings",
            "com.android.providers.media",
            "com.android.providers.media.module",
            "com.google.android.providers.media.module",
            "com.android.bluetooth",
            "com.google.android.bluetooth",
            "com.android.nfc",
            "com.android.se",
            "com.android.networkstack",
            "com.google.android.networkstack",
            "com.android.networkstack.tethering",
            "com.google.android.networkstack.tethering",
            "com.android.keychain",
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller",
            "com.android.externalstorage",
            "com.android.documentsui",
            "com.google.android.documentsui",
            "com.android.shell",
            "com.android.ims",
            "com.sec.imsservice",
            "com.sec.epdg",
            "com.sec.phone",
            "com.samsung.android.biometrics.app.setting",
            "com.samsung.android.bio.face.service",
            "com.samsung.android.authfw",
            "com.samsung.android.kgclient",
            "com.samsung.android.knox.containercore",
            "com.samsung.android.honeyboard",
            "com.sec.android.app.launcher",
            "com.android.settings",
            "com.android.captiveportallogin",
            "com.google.android.captiveportallogin",
            "com.qualcomm.qti.telephonyservice",
            "com.qti.dpmserviceapp",
            "com.android.localtransport",
            "com.android.inputdevices",
            "com.android.location.fused",
            "com.android.pacprocessor",
            "com.android.proxyhandler",
            "com.android.companiondevicemanager",
            "com.android.cellbroadcastreceiver",
            "com.google.android.cellbroadcastreceiver",
            "com.google.android.cellbroadcastservice",
            "com.google.android.webview",
            "com.android.webview"
        ));

        // Active Default Home Launcher
        try {
            Intent homeIntent = new Intent(Intent.ACTION_MAIN);
            homeIntent.addCategory(Intent.CATEGORY_HOME);
            ResolveInfo homeInfo = pm.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY);
            if (homeInfo != null && homeInfo.activityInfo != null && homeInfo.activityInfo.packageName != null) {
                essential.add(homeInfo.activityInfo.packageName);
            }
        } catch (Throwable ignored) {
            // Ignore launcher query error
        }

        // Active Default & Enabled Keyboards (IME) so typing never breaks
        try {
            String defIme = Settings.Secure.getString(ctx.getContentResolver(), Settings.Secure.DEFAULT_INPUT_METHOD);
            if (defIme != null && defIme.contains("/")) {
                essential.add(defIme.substring(0, defIme.indexOf('/')));
            }
            InputMethodManager imm = (InputMethodManager) ctx.getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                List<InputMethodInfo> imes = imm.getEnabledInputMethodList();
                if (imes != null) {
                    for (InputMethodInfo imi : imes) {
                        if (imi != null && imi.getPackageName() != null) {
                            essential.add(imi.getPackageName());
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
            // Ignore IME query error
        }

        // Active System WebView provider (CRITICAL so Kora's own Capacitor WebView never dies)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                PackageInfo wvPkg = WebView.getCurrentWebViewPackage();
                if (wvPkg != null && wvPkg.packageName != null) {
                    essential.add(wvPkg.packageName);
                }
            } catch (Throwable ignored) {
                // Ignore WebView provider query error
            }
        }

        // Active Live Wallpaper if present
        try {
            WallpaperManager wm = WallpaperManager.getInstance(ctx);
            if (wm != null && wm.getWallpaperInfo() != null && wm.getWallpaperInfo().getPackageName() != null) {
                essential.add(wm.getWallpaperInfo().getPackageName());
            }
        } catch (Throwable ignored) {
            // Ignore wallpaper query error
        }

        return essential;
    }

    private boolean isOverlayOrCoreFrameworkPkg(String pkg) {
        return pkg.startsWith("com.android.internal.")
            || pkg.startsWith("com.android.overlay.")
            || pkg.startsWith("com.samsung.android.overlay.")
            || pkg.startsWith("android.auto_generated_rro")
            || pkg.startsWith("com.google.android.overlay.");
    }

    private boolean hasSuBinary() {
        String[] paths = new String[]{
            "/system/bin/su",
            "/system/xbin/su",
            "/sbin/su",
            "/su/bin/su",
            "/vendor/bin/su"
        };
        for (String p : paths) {
            try {
                File f = new File(p);
                if (f.exists() && f.canExecute()) return true;
            } catch (Throwable ignored) {
                // Ignore permission check failure
            }
        }
        return false;
    }

    private SweepAppsResult sweepNonEssentialBackgroundApps() {
        SweepAppsResult res = new SweepAppsResult();
        Context ctx = getContext();
        if (ctx == null) return res;
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        PackageManager pm = ctx.getPackageManager();
        if (am == null || pm == null) return res;

        Set<String> essential = buildEssentialSystemPackageSet(ctx, pm);
        Set<String> launcherPkgs = new HashSet<>();
        try {
            Intent launchIntent = new Intent(Intent.ACTION_MAIN);
            launchIntent.addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> resolved = pm.queryIntentActivities(launchIntent, 0);
            if (resolved != null) {
                for (ResolveInfo ri : resolved) {
                    if (ri != null && ri.activityInfo != null && ri.activityInfo.packageName != null) {
                        launcherPkgs.add(ri.activityInfo.packageName);
                    }
                }
            }
        } catch (Throwable ignored) {
            // Ignore launcher enumeration error
        }

        Set<String> targets = new LinkedHashSet<>();

        // 1) Collect all non-essential, non-stopped installed apps (user apps, updated OEM/Google apps, launchable apps)
        try {
            List<ApplicationInfo> installed = pm.getInstalledApplications(0);
            if (installed != null) {
                for (ApplicationInfo app : installed) {
                    if (app == null || app.packageName == null || app.packageName.isEmpty()) continue;
                    String pkg = app.packageName;
                    if (essential.contains(pkg) || isOverlayOrCoreFrameworkPkg(pkg)) continue;
                    if ((app.flags & ApplicationInfo.FLAG_PERSISTENT) != 0) continue;
                    if (app.uid < android.os.Process.FIRST_APPLICATION_UID) continue;
                    if ((app.flags & ApplicationInfo.FLAG_STOPPED) != 0) continue;

                    boolean isUserApp = (app.flags & ApplicationInfo.FLAG_SYSTEM) == 0;
                    boolean isUpdatedSystem = (app.flags & ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0;
                    boolean isLaunchable = launcherPkgs.contains(pkg);
                    boolean isHeavyOemOrGoogle =
                        pkg.startsWith("com.google.android.apps.")
                            || pkg.startsWith("com.samsung.android.app.")
                            || pkg.startsWith("com.sec.android.app.")
                            || pkg.startsWith("com.samsung.android.game.")
                            || pkg.startsWith("com.samsung.android.bixby.")
                            || pkg.equals("com.google.android.youtube")
                            || pkg.equals("com.android.chrome")
                            || pkg.equals("com.android.vending");
                    if (isUserApp || isUpdatedSystem || isLaunchable || isHeavyOemOrGoogle) {
                        targets.add(pkg);
                    }
                }
            }
        } catch (Throwable ignored) {
            // Ignore package enumeration error
        }

        // 2) Also include any currently visible running app processes / services not in essential whitelist
        try {
            List<ActivityManager.RunningAppProcessInfo> procs = am.getRunningAppProcesses();
            if (procs != null) {
                for (ActivityManager.RunningAppProcessInfo p : procs) {
                    if (p == null) continue;
                    if (p.pkgList != null) {
                        for (String pkg : p.pkgList) {
                            if (pkg != null && !pkg.isEmpty() && !essential.contains(pkg) && !isOverlayOrCoreFrameworkPkg(pkg)) {
                                targets.add(pkg);
                            }
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
            // Ignore running process query error
        }

        // 3) Terminate background processes via ActivityManager (only effective on Android < 14;
        // Android 14+ ignores killBackgroundProcesses for other apps)
        if (Build.VERSION.SDK_INT < 34) {
            for (String pkg : targets) {
                try {
                    am.killBackgroundProcesses(pkg);
                    res.sweptCount++;
                } catch (Throwable ignored) {
                    // Ignore individual package rejection
                }
            }
            res.osRestrictedOtherApps = false;
        } else {
            // 4) On Android 14+ (API 34+), OS blocks unprivileged killBackgroundProcesses() for other apps.
            // If rooted (su present), run fast & safe `am kill-all` (reclaims all cached/background processes
            // without permanently force-stopping user messengers/notifications or timing out on 120 force-stops).
            if (hasSuBinary()) {
                Process suProc = null;
                try {
                    suProc = new ProcessBuilder("su", "-c", "am kill-all >/dev/null 2>&1").start();
                    boolean finished = suProc.waitFor(2500, TimeUnit.MILLISECONDS);
                    if (finished && suProc.exitValue() == 0) {
                        res.usedRootKill = true;
                        res.rootForceStoppedCount = Math.max(1, targets.size());
                    }
                } catch (Throwable ignored) {
                    // Root unavailable or denied
                } finally {
                    if (suProc != null) {
                        try {
                            suProc.destroyForcibly();
                        } catch (Throwable ignored) {
                            // Ignore cleanup
                        }
                    }
                }
            }
            res.osRestrictedOtherApps = !res.usedRootKill;
        }

        return res;
    }

    private long parseMeminfoKb(String line) {
        try {
            String[] parts = line.trim().split("\\s+");
            if (parts.length >= 2) {
                return Long.parseLong(parts[1]);
            }
        } catch (Throwable ignored) {
            // Ignore malformed line
        }
        return -1L;
    }

    private String readSmallSysfsFile(File f) {
        if (f == null || !f.exists() || !f.canRead()) return null;
        try (BufferedReader br = new BufferedReader(new FileReader(f))) {
            String line = br.readLine();
            return line != null ? line.trim() : null;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private boolean isNonTempThermalZoneName(String lower) {
        // Qualcomm/Exynos/Samsung kernels expose non-temperature BCL (Battery Current Limiting),
        // voltage/current alarm, step-trip threshold, and virtual ceiling zones that output constant
        // sentinel values such as 100000/105000 (100°C/105°C) even when the phone is cool.
        return lower.contains("bcl")
            || lower.contains("step")
            || lower.contains("trip")
            || lower.contains("limit")
            || lower.contains("alarm")
            || lower.contains("crit")
            || lower.contains("virtual")
            || lower.contains("test")
            || lower.contains("lmh")
            || lower.contains("ibat")
            || lower.contains("vbat")
            || lower.contains("vph")
            || lower.contains("socd")
            || lower.contains("modem-lte")
            || lower.contains("sdr")
            || lower.contains("cw-")
            || lower.equals("cw");
    }

    private double normalizeRawTempC(double raw) {
        if (Double.isNaN(raw) || Double.isInfinite(raw)) return Double.NaN;
        double abs = Math.abs(raw);
        double c;
        if (abs >= 1000.0) {
            c = raw / 1000.0;
        } else if (abs >= 200.0) {
            c = raw / 10.0;
        } else {
            c = raw;
        }
        // Reject impossible/sentinel values (smartphone SoCs shut down around 92-95°C)
        if (c < 10.0 || c > 95.0) return Double.NaN;
        return Math.round(c * 10.0) / 10.0;
    }

    private ThermalSensorReading classifyThermalSensor(String rawName, double tempC) {
        String cleanName = (rawName == null || rawName.trim().isEmpty()) ? "sensor" : rawName.trim();
        String lower = cleanName.toLowerCase(Locale.ROOT);

        // Battery sensors (lowest priority when chip temperature is available)
        if (lower.contains("batt") || lower.contains("bms") || lower.equals("fg") || lower.contains("bcold") || lower.contains("battery")) {
            return new ThermalSensorReading(cleanName, "배터리 (" + cleanName + ")", "battery", tempC, 6);
        }
        // Primary Chip / CPU / SoC sensors (prefer -usr / real CPU die sensors)
        if (lower.contains("cpu") || lower.contains("cpuss") || lower.contains("soc")
                || lower.startsWith("ap_") || lower.startsWith("ap-") || lower.contains("apss")
                || lower.contains("mtktscpu") || lower.contains("mtktsap")
                || lower.equals("big") || lower.equals("mid") || lower.equals("little")
                || lower.contains("big-") || lower.contains("mid-") || lower.contains("little-")
                || lower.contains("prime") || lower.contains("gold") || lower.contains("silver")
                || lower.contains("cluster") || lower.contains("exynos") || lower.contains("aoss")
                || lower.contains("ddr") || lower.contains("core")) {
            int prio = lower.contains("usr") || lower.contains("avg") ? 1 : 2;
            return new ThermalSensorReading(cleanName, "칩/CPU (" + cleanName + ")", "chip", tempC, prio);
        }
        // GPU / NPU / TPU / DSP chip sensors
        if (lower.contains("gpu") || lower.contains("g3d") || lower.contains("npu")
                || lower.contains("tpu") || lower.contains("nsp") || lower.contains("mdss")
                || lower.contains("video") || lower.contains("isp")) {
            return new ThermalSensorReading(cleanName, "칩/GPU (" + cleanName + ")", "chip", tempC, 2);
        }
        // Generic SoC die / tsens sensors
        if (lower.contains("tsens") || lower.contains("msm_therm") || lower.contains("qcom")
                || lower.contains("chip") || lower.contains("die") || lower.contains("silicon")) {
            return new ThermalSensorReading(cleanName, "SoC 칩 (" + cleanName + ")", "chip", tempC, 3);
        }
        // Board / Skin / PMIC / Charger / Modem sensors
        if (lower.contains("skin") || lower.contains("quiet") || lower.contains("board")
                || lower.contains("pmic") || lower.contains("pm8") || lower.contains("xo")
                || lower.contains("modem") || lower.contains("pa_therm") || lower.contains("chg")
                || lower.contains("charger") || lower.contains("usb") || lower.contains("flash")
                || lower.contains("display") || lower.contains("wifi") || lower.contains("wlan")
                || lower.contains("shell")) {
            return new ThermalSensorReading(cleanName, "보드/스킨 (" + cleanName + ")", "skin", tempC, 4);
        }
        return new ThermalSensorReading(cleanName, cleanName, "other", tempC, 5);
    }

    private void scanThermalZonesDir(File dir, Map<String, ThermalSensorReading> out) {
        if (dir == null || !dir.isDirectory()) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File zone : children) {
            String zName = zone.getName();
            if (!zName.startsWith("thermal_zone")) continue;
            String typeStr = readSmallSysfsFile(new File(zone, "type"));
            String sensorName = (typeStr != null && !typeStr.isEmpty()) ? typeStr : zName;
            String key = sensorName.toLowerCase(Locale.ROOT);
            if (isNonTempThermalZoneName(key)) continue;
            String tempStr = readSmallSysfsFile(new File(zone, "temp"));
            if (tempStr == null || tempStr.isEmpty()) continue;
            try {
                double tempC = normalizeRawTempC(Double.parseDouble(tempStr));
                if (Double.isNaN(tempC)) continue;
                ThermalSensorReading reading = classifyThermalSensor(sensorName, tempC);
                ThermalSensorReading existing = out.get(key);
                if (existing == null || reading.tempC > existing.tempC) {
                    out.put(key, reading);
                }
            } catch (Throwable ignored) {
                // Ignore non-numeric thermal zone
            }
        }
    }

    private void scanHwmonDir(File dir, Map<String, ThermalSensorReading> out) {
        if (dir == null || !dir.isDirectory()) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File hw : children) {
            if (!hw.isDirectory()) continue;
            String baseName = readSmallSysfsFile(new File(hw, "name"));
            if (baseName == null || baseName.isEmpty()) baseName = hw.getName();
            File[] files = hw.listFiles();
            if (files == null) continue;
            for (File f : files) {
                String fn = f.getName();
                if (!fn.startsWith("temp") || !fn.endsWith("_input")) continue;
                String tempStr = readSmallSysfsFile(f);
                if (tempStr == null || tempStr.isEmpty()) continue;
                try {
                    double tempC = normalizeRawTempC(Double.parseDouble(tempStr));
                    if (Double.isNaN(tempC)) continue;
                    String labelFile = fn.replace("_input", "_label");
                    String subLabel = readSmallSysfsFile(new File(hw, labelFile));
                    String sensorName = (subLabel != null && !subLabel.isEmpty())
                        ? (baseName + ":" + subLabel)
                        : baseName;
                    String key = sensorName.toLowerCase(Locale.ROOT);
                    ThermalSensorReading reading = classifyThermalSensor(sensorName, tempC);
                    if (!out.containsKey(key)) {
                        out.put(key, reading);
                    }
                } catch (Throwable ignored) {
                    // Ignore malformed hwmon entry
                }
            }
        }
    }

    private void populateHardwareMetrics(JSObject ret, MemoryStats mem) {
        double gbDiv = 1024.0 * 1024.0 * 1024.0;
        double totalRamGB = Math.round((mem.totalBytes / gbDiv) * 100.0) / 100.0;
        double usedRamGB = Math.round((mem.usedBytes / gbDiv) * 100.0) / 100.0;
        double freeRamGB = Math.round((mem.availBytes / gbDiv) * 100.0) / 100.0;
        double kernelAvailGB = Math.round((mem.kernelAvailBytes / gbDiv) * 100.0) / 100.0;
        double amAvailGB = Math.round((mem.amAvailBytes / gbDiv) * 100.0) / 100.0;
        double reclaimableCacheGB = Math.round((mem.reclaimableBytes / gbDiv) * 100.0) / 100.0;
        int ramUsagePercent = mem.totalBytes > 0L
            ? (int) Math.max(0L, Math.min(100L, Math.round((mem.usedBytes * 100.0) / mem.totalBytes)))
            : 0;
        int appRamMB = (int) Math.max(0L, Math.round(mem.appPssBytes / (1024.0 * 1024.0)));

        ret.put("totalRamGB", totalRamGB);
        ret.put("usedRamGB", usedRamGB);
        ret.put("freeRamGB", freeRamGB);
        ret.put("kernelAvailGB", kernelAvailGB);
        ret.put("amAvailGB", amAvailGB);
        ret.put("reclaimableCacheGB", reclaimableCacheGB);
        ret.put("ramUsagePercent", ramUsagePercent);
        ret.put("appRamMB", appRamMB);
        ret.put("lowMemory", mem.lowMemory);
        ret.put("androidSdkInt", Build.VERSION.SDK_INT);
        ret.put("cpuCores", Runtime.getRuntime().availableProcessors());

        long nowMs = System.currentTimeMillis();
        List<ThermalSensorReading> sorted;
        ThermalSensorReading bestPrimary;
        ThermalSensorReading bestChip;
        double batteryTempC;
        int thermalStatus;
        double thermalHeadroom;

        synchronized (thermalCacheLock) {
            if (lastThermalScanMs > 0L && (nowMs - lastThermalScanMs) < 2000L) {
                sorted = cachedThermalSensors;
                bestPrimary = cachedBestPrimaryThermal;
                bestChip = cachedBestChipThermal;
                batteryTempC = cachedBatteryTempC;
                thermalStatus = cachedThermalStatus;
                thermalHeadroom = cachedThermalHeadroom;
            } else {
                // Collect real hardware temperature sensors (Chip/SoC/CPU/GPU preferred over battery)
                Map<String, ThermalSensorReading> sensorMap = new LinkedHashMap<>();

                // 1) Android HardwarePropertiesManager (API 24+, works when system/OEM permits)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    try {
                        HardwarePropertiesManager hpm =
                            (HardwarePropertiesManager) getContext().getSystemService(Context.HARDWARE_PROPERTIES_SERVICE);
                        if (hpm != null) {
                            int[] types = new int[]{
                                HardwarePropertiesManager.DEVICE_TEMPERATURE_CPU,
                                HardwarePropertiesManager.DEVICE_TEMPERATURE_GPU,
                                HardwarePropertiesManager.DEVICE_TEMPERATURE_SKIN,
                                HardwarePropertiesManager.DEVICE_TEMPERATURE_BATTERY
                            };
                            String[] names = new String[]{ "CPU-HW", "GPU-HW", "Skin-HW", "Battery-HW" };
                            String[] labels = new String[]{ "칩/CPU", "칩/GPU", "보드/스킨", "배터리" };
                            String[] cats = new String[]{ "chip", "chip", "skin", "battery" };
                            int[] prios = new int[]{ 1, 2, 4, 6 };
                            for (int i = 0; i < types.length; i++) {
                                try {
                                    float[] temps = hpm.getDeviceTemperatures(types[i], HardwarePropertiesManager.TEMPERATURE_CURRENT);
                                    if (temps != null) {
                                        double maxValid = Double.NaN;
                                        for (float t : temps) {
                                            if (t != HardwarePropertiesManager.UNDEFINED_TEMPERATURE && t >= 5f && t <= 125f) {
                                                if (Double.isNaN(maxValid) || t > maxValid) maxValid = t;
                                            }
                                        }
                                        if (!Double.isNaN(maxValid)) {
                                            double rounded = Math.round(maxValid * 10.0) / 10.0;
                                            sensorMap.put(names[i].toLowerCase(Locale.ROOT),
                                                new ThermalSensorReading(names[i], labels[i], cats[i], rounded, prios[i]));
                                        }
                                    }
                                } catch (Throwable ignored) {
                                    // Individual type blocked by SELinux
                                }
                            }
                        }
                    } catch (Throwable ignored) {
                        // HardwarePropertiesManager unavailable
                    }
                }

                // 2) Linux sysfs thermal zones & hwmon
                scanThermalZonesDir(new File("/sys/class/thermal"), sensorMap);
                if (sensorMap.isEmpty()) {
                    scanThermalZonesDir(new File("/sys/devices/virtual/thermal"), sensorMap);
                }
                scanHwmonDir(new File("/sys/class/hwmon"), sensorMap);

                // 3) Android BatteryManager temperature (always available fallback)
                batteryTempC = -1.0;
                try {
                    Intent battIntent = getContext().registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
                    if (battIntent != null) {
                        int rawTenths = battIntent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, -1);
                        if (rawTenths > 0) {
                            double bt = Math.round((rawTenths / 10.0) * 10.0) / 10.0;
                            if (bt >= 5.0 && bt <= 95.0) {
                                batteryTempC = bt;
                                boolean hasBatterySensor = false;
                                for (ThermalSensorReading r : sensorMap.values()) {
                                    if ("battery".equals(r.category)) {
                                        hasBatterySensor = true;
                                        break;
                                    }
                                }
                                if (!hasBatterySensor) {
                                    sensorMap.put("battery", new ThermalSensorReading("battery", "배터리", "battery", bt, 6));
                                }
                            }
                        }
                    }
                } catch (Throwable ignored) {
                    // Battery intent unavailable
                }

                // 4) Android PowerManager SoC thermal status & headroom (works even on strict SELinux Android 12-16)
                thermalStatus = 0;
                thermalHeadroom = -1.0;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    try {
                        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
                        if (pm != null) {
                            thermalStatus = pm.getCurrentThermalStatus();
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                                float hr = pm.getThermalHeadroom(10);
                                if (!Float.isNaN(hr) && !Float.isInfinite(hr) && hr >= 0f) {
                                    thermalHeadroom = Math.round(hr * 100.0) / 100.0;
                                }
                            }
                        }
                    } catch (Throwable ignored) {
                        // Ignore thermal status errors
                    }
                }

                // Cross-check sensors against OS thermalStatus & batteryTempC to drop stuck sentinel/trip zones
                double maxPlausibleChipC = (thermalStatus <= 1) ? 80.0 : (thermalStatus == 2 ? 88.0 : 95.0);
                if (batteryTempC > 0.0 && thermalStatus <= 1) {
                    maxPlausibleChipC = Math.min(maxPlausibleChipC, batteryTempC + 36.0);
                }
                sorted = new ArrayList<>();
                for (ThermalSensorReading r : sensorMap.values()) {
                    if ("battery".equals(r.category)) {
                        sorted.add(r);
                        continue;
                    }
                    if (r.tempC > maxPlausibleChipC) continue;
                    sorted.add(r);
                }
                Collections.sort(sorted, new Comparator<ThermalSensorReading>() {
                    @Override
                    public int compare(ThermalSensorReading a, ThermalSensorReading b) {
                        if (a.priority != b.priority) return Integer.compare(a.priority, b.priority);
                        return Double.compare(b.tempC, a.tempC);
                    }
                });

                // Pick a realistic representative chip sensor (avoid single hot/stuck outlier when multiple chip sensors exist)
                List<ThermalSensorReading> chipList = new ArrayList<>();
                for (ThermalSensorReading r : sorted) {
                    if ("chip".equals(r.category)) chipList.add(r);
                }
                bestChip = null;
                if (chipList.size() >= 3) {
                    // Take upper-median (index 1 or 25% from top) of chip sensors to ignore single stuck sensors
                    bestChip = chipList.get(Math.min(1, chipList.size() - 1));
                } else if (!chipList.isEmpty()) {
                    bestChip = chipList.get(0);
                }
                bestPrimary = bestChip != null ? bestChip : (sorted.isEmpty() ? null : sorted.get(0));
                for (ThermalSensorReading r : sorted) {
                    if (batteryTempC < 0 && "battery".equals(r.category)) batteryTempC = r.tempC;
                }

                cachedThermalSensors = sorted;
                cachedBestPrimaryThermal = bestPrimary;
                cachedBestChipThermal = bestChip;
                cachedBatteryTempC = batteryTempC;
                cachedThermalStatus = thermalStatus;
                cachedThermalHeadroom = thermalHeadroom;
                lastThermalScanMs = System.currentTimeMillis();
            }
        }

        JSArray sensorArr = new JSArray();
        int limit = Math.min(sorted.size(), 24);
        for (int i = 0; i < limit; i++) {
            ThermalSensorReading r = sorted.get(i);
            JSObject item = new JSObject();
            item.put("name", r.name);
            item.put("label", r.label);
            item.put("category", r.category);
            item.put("tempC", r.tempC);
            sensorArr.put(item);
        }

        ret.put("primaryTempC", bestPrimary != null ? bestPrimary.tempC : -1.0);
        ret.put("primaryTempLabel", bestPrimary != null ? bestPrimary.label : "");
        ret.put("primaryTempSource", bestPrimary != null ? bestPrimary.category : "none");
        ret.put("chipTempC", bestChip != null ? bestChip.tempC : -1.0);
        ret.put("chipTempLabel", bestChip != null ? bestChip.label : "");
        ret.put("batteryTempC", batteryTempC);
        ret.put("thermalStatus", thermalStatus);
        ret.put("thermalHeadroom", thermalHeadroom);
        ret.put("thermalSensors", sensorArr);
    }

    @PluginMethod
    public void getHardwareMetrics(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                MemoryStats mem = readRealMemoryStats();
                boolean llamaAlive = llamaProcess != null && llamaProcess.isAlive();
                boolean liteRtReady = liteRtRuntime.isLoaded();

                JSObject ret = new JSObject();
                populateHardwareMetrics(ret, mem);
                ret.put("llamaRunning", llamaAlive);
                ret.put("llamaLoadedModel", llamaAlive ? llamaLoadedModel : "");
                ret.put("liteRtLoaded", liteRtReady);
                ret.put("liteRtRuntime.getLoadedModel()", liteRtReady ? liteRtRuntime.getLoadedModel() : "");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("하드웨어 모니터링 조회 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void cleanupDeviceMemory(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                MemoryStats before = readRealMemoryStats();
                JSArray stopped = new JSArray();

                // Strictly unload ALL active on-device engines (llama.cpp and LiteRT-LM)
                List<String> unloadedList = ensureAllLocalEnginesUnloadedInternal("cleanupDeviceMemory");
                for (String engName : unloadedList) {
                    stopped.put(engName);
                }

                // Remove only transient scratch files in app cache (never user models, saves, or IndexedDB)
                try {
                    File cacheDir = getContext().getCacheDir();
                    if (cacheDir != null && cacheDir.isDirectory()) {
                        File[] tmpFiles = cacheDir.listFiles();
                        if (tmpFiles != null) {
                            for (File f : tmpFiles) {
                                String fn = f.getName().toLowerCase(Locale.ROOT);
                                if (f.isFile() && (fn.endsWith(".tmp") || fn.equals("kora_custom_template.jinja"))) {
                                    //noinspection ResultOfMethodCallIgnored
                                    f.delete();
                                }
                            }
                        }
                    }
                } catch (Throwable ignored) {
                    // Best-effort cache file sweep
                }

                // Trim MainActivity file-resolution caches + WebView in-memory HTTP/image decode cache
                try {
                    if (getActivity() instanceof MainActivity) {
                        ((MainActivity) getActivity()).clearRuntimeCaches();
                    }
                    if (getActivity() != null && getBridge() != null && getBridge().getWebView() != null) {
                        CountDownLatch cacheLatch = new CountDownLatch(1);
                        getActivity().runOnUiThread(() -> {
                            try {
                                getBridge().getWebView().clearCache(false);
                            } catch (Throwable ignored) {
                                // Ignore WebView cache clear issues
                            } finally {
                                cacheLatch.countDown();
                            }
                        });
                        try {
                            cacheLatch.await(300L, TimeUnit.MILLISECONDS);
                        } catch (InterruptedException ie) {
                            Thread.currentThread().interrupt();
                        }
                    }
                } catch (Throwable ignored) {
                    // Ignore UI thread bridge access errors
                }

                // Evict non-essential background apps (no-op on unrooted Android 14+, fast `am kill-all` if rooted)
                SweepAppsResult sweep = sweepNonEssentialBackgroundApps();

                // Trigger JVM/ART finalization & GC and give Linux kernel a brief moment to reclaim child & killed pages
                System.runFinalization();
                Runtime.getRuntime().gc();
                System.gc();
                try {
                    Thread.sleep(450);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }

                MemoryStats after = readRealMemoryStats();
                // Report freedMB strictly consistent with displayed usedRamGB (fall back to app PSS drop only if engines were unloaded)
                long freedByUsed = Math.max(0L, before.usedBytes - after.usedBytes);
                long freedByApp = Math.max(0L, before.appPssBytes - after.appPssBytes);
                long reportedFreedBytes = freedByUsed > 0L
                    ? freedByUsed
                    : (!unloadedList.isEmpty() ? freedByApp : 0L);
                int freedMB = (int) Math.max(0L, Math.round(reportedFreedBytes / (1024.0 * 1024.0)));

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("freedMB", freedMB);
                ret.put("beforeUsedGB", Math.round((before.usedBytes / (1024.0 * 1024.0 * 1024.0)) * 100.0) / 100.0);
                ret.put("afterUsedGB", Math.round((after.usedBytes / (1024.0 * 1024.0 * 1024.0)) * 100.0) / 100.0);
                ret.put("sweptAppsCount", sweep.usedRootKill ? sweep.rootForceStoppedCount : sweep.sweptCount);
                ret.put("osRestrictedOtherApps", sweep.osRestrictedOtherApps);
                ret.put("usedRootKill", sweep.usedRootKill);
                ret.put("stoppedEngines", stopped);
                populateHardwareMetrics(ret, after);
                ret.put("llamaRunning", false);
                ret.put("llamaLoadedModel", "");
                ret.put("liteRtLoaded", false);
                ret.put("liteRtRuntime.getLoadedModel()", "");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("메모리 정리 중 오류가 발생했습니다: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void openSystemMemoryCleaner(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("컨텍스트를 가져올 수 없습니다.");
            return;
        }
        List<Intent> candidates = new ArrayList<>();

        // 1) Samsung Galaxy Device Care -> Memory screen direct entry points
        Intent samMem1 = new Intent();
        samMem1.setComponent(new ComponentName("com.samsung.android.lool", "com.samsung.android.sm.ui.memory.MemoryActivity"));
        candidates.add(samMem1);

        Intent samMem2 = new Intent("com.samsung.android.sm.ACTION_RAM");
        samMem2.setPackage("com.samsung.android.lool");
        candidates.add(samMem2);

        Intent samMem3 = new Intent();
        samMem3.setComponent(new ComponentName("com.samsung.android.sm_cn", "com.samsung.android.sm.ui.memory.MemoryActivity"));
        candidates.add(samMem3);

        Intent samDash = new Intent("com.samsung.android.sm.ACTION_DASHBOARD");
        samDash.setPackage("com.samsung.android.lool");
        candidates.add(samDash);

        try {
            Intent samLaunch = ctx.getPackageManager().getLaunchIntentForPackage("com.samsung.android.lool");
            if (samLaunch != null) candidates.add(samLaunch);
        } catch (Throwable ignored) {
            // Not a Samsung device
        }

        // 2) Standard Android Settings -> Memory / Running Services / Apps fallbacks
        Intent aospMem = new Intent();
        aospMem.setComponent(new ComponentName("com.android.settings", "com.android.settings.Settings$MemorySettingsActivity"));
        candidates.add(aospMem);

        Intent runningServices = new Intent();
        runningServices.setComponent(new ComponentName("com.android.settings", "com.android.settings.Settings$RunningServicesActivity"));
        candidates.add(runningServices);

        candidates.add(new Intent(Settings.ACTION_MANAGE_ALL_APPLICATIONS_SETTINGS));
        candidates.add(new Intent(Settings.ACTION_SETTINGS));

        for (Intent intent : candidates) {
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("target", intent.getComponent() != null
                    ? intent.getComponent().flattenToShortString()
                    : (intent.getAction() != null ? intent.getAction() : "settings"));
                call.resolve(ret);
                return;
            } catch (Throwable ignored) {
                // Try next intent candidate
            }
        }
        call.reject("기기 기본 메모리 관리 화면을 열 수 없습니다.");
    }

    @PluginMethod
    public void getEngineStatus(PluginCall call) {
        final boolean light = safeBool(call, "light", false);
        Runnable resolveStatus = () -> {
            try {
                boolean llamaAlive = llamaProcess != null && llamaProcess.isAlive();
                boolean sdAlive = sdProcess != null && sdProcess.isAlive();
                boolean liteRtReady = liteRtRuntime.isLoaded();

                JSObject ret = new JSObject();
                if (!light) {
                    File llamaBin = getNativeBinary("libllama_server.so");
                    File sdBin = getNativeBinary("libsd_server.so");
                    File sdCliBin = getNativeBinary("libsd_cli.so");
                    boolean hasLlamaBin = llamaBin.exists() && llamaBin.canExecute();
                    if (hasLlamaBin && !llamaCapsProbed) {
                        probeLlamaCapabilities(llamaBin);
                    }
                    boolean hasSdBin = sdBin.exists() && sdBin.canExecute();
                    if (hasSdBin && !sdHtpDevicesProbed && hasSdHexagonSupport(getContext().getApplicationInfo().nativeLibraryDir)) {
                        probeSdHexagonDevices(sdBin);
                    }
                    List<String> effectiveHtp = getEffectiveSdHtpDevices();
                    ret.put("hasLlamaBinary", hasLlamaBin);
                    ret.put("llamaBinaryPath", llamaBin.getAbsolutePath());
                    ret.put("hasSdBinary", hasSdBin);
                    ret.put("sdBinaryPath", sdBin.getAbsolutePath());
                    ret.put("hasSdCliBinary", sdCliBin.exists() && sdCliBin.canExecute());
                    ret.put("sdCliBinaryPath", sdCliBin.getAbsolutePath());
                    ret.put("sdHasHexagon", hasSdHexagonSupport(getContext().getApplicationInfo().nativeLibraryDir));
                    ret.put("sdDetectedHtpDevices", new JSONArray(effectiveHtp));
                    ret.put("effectiveHtpDevices", new JSONArray(effectiveHtp));
                    ret.put("detectedCDSPCount", sdDetectedPhysicalCdspCount);
                    ret.put("physicalCdspCount", sdDetectedPhysicalCdspCount);
                    ret.put("sdHexagonArch", sdDetectedHexagonArch);
                    ret.put("nativeLibDir", getContext().getApplicationInfo().nativeLibraryDir);
                    ret.put("hasAllFilesAccess", hasAllFilesAccess());
                    ret.put("llamaLogTail", getLlamaLogTail());
                    ret.put("sdLogTail", getSdLogTail());
                    ret.put("sdLoadedComponents", sdAlive ? sdLoadedComponentsSummary : "");
                } else {
                    File sdBinLight = getNativeBinary("libsd_server.so");
                    File sdCliBinLight = getNativeBinary("libsd_cli.so");
                    List<String> effectiveHtpLight = getEffectiveSdHtpDevices();
                    ret.put("hasLlamaBinary", llamaAlive);
                    ret.put("llamaBinaryPath", "");
                    ret.put("hasSdBinary", sdAlive || (sdBinLight.exists() && sdBinLight.canExecute()));
                    ret.put("sdBinaryPath", "");
                    ret.put("hasSdCliBinary", sdCliBinLight.exists() && sdCliBinLight.canExecute());
                    ret.put("sdHasHexagon", hasSdHexagonSupport(getContext().getApplicationInfo().nativeLibraryDir));
                    ret.put("sdDetectedHtpDevices", new JSONArray(effectiveHtpLight));
                    ret.put("effectiveHtpDevices", new JSONArray(effectiveHtpLight));
                    ret.put("detectedCDSPCount", sdDetectedPhysicalCdspCount);
                    ret.put("physicalCdspCount", sdDetectedPhysicalCdspCount);
                    ret.put("sdHexagonArch", sdDetectedHexagonArch);
                    ret.put("nativeLibDir", "");
                    ret.put("hasAllFilesAccess", true);
                    ret.put("llamaLogTail", "");
                    ret.put("sdLogTail", "");
                    ret.put("sdLoadedComponents", sdAlive ? sdLoadedComponentsSummary : "");
                }
                ret.put("sdRunning", sdAlive);
                ret.put("sdLoadedModel", sdAlive ? sdLoadedModel : "");
                ret.put("sdBaseUrl", "http://127.0.0.1:" + sdPort);
                ret.put("sdActiveBackend", sdAlive ? sdActiveBackend : "");
                ret.put("sdFallbackReason", sdAlive ? sdFallbackReason : "");
                ret.put("sdDiagSummary", sdAlive ? sdDiagnosticSummary : "");
                ret.put("sdStage", sdAlive ? sdCurrentStage : (sdLastCrashReason.isEmpty() ? "idle" : "error"));
                ret.put("sdLastLog", sdLastLogLine);
                ret.put("sdExitCode", sdAlive ? -1 : sdLastExitCode);
                ret.put("sdCrashReason", sdLastCrashReason);
                ret.put("localSdApiToken", getOrCreateLocalSdApiToken());
                ret.put("hasLiteRtEngine", true);
                ret.put("llamaRunning", llamaAlive);
                ret.put("llamaLoadedModel", llamaAlive ? llamaLoadedModel : "");
                ret.put("llamaLoadedPath", llamaAlive ? llamaLoadedPath : "");
                ret.put("llamaLoadedMmprojPath", llamaAlive ? llamaLoadedMmprojPath : "");
                ret.put("llamaLoadedDraftPath", llamaAlive ? llamaLoadedDraftPath : "");
                ret.put("llamaHasVision", llamaAlive && !llamaLoadedMmprojPath.isEmpty());
                ret.put("llamaSpecNgramSupported", llamaCapsProbed && !llamaBestNgramSpecType.isEmpty());
                ret.put("llamaSpecNgramType", llamaAlive && llamaSpecNgramActive ? llamaActiveSpecNgramType : llamaBestNgramSpecType);
                ret.put("llamaSpecNgramActive", llamaAlive && llamaSpecNgramActive);
                ret.put("llamaSupportsMtpSpec", llamaCapsProbed && llamaSupportsMtpSpec);
                ret.put("llamaBestMtpSpecType", llamaCapsProbed ? llamaBestMtpSpecType : "");
                ret.put("llamaSpecMtpActive", llamaAlive && llamaSpecMtpActive);
                ret.put("llamaSpecMtpType", llamaAlive && llamaSpecMtpActive ? llamaActiveSpecMtpType : llamaBestMtpSpecType);
                ret.put("llamaLoadedMtpModelPath", llamaAlive ? llamaLoadedMtpModelPath : "");
                ret.put("llamaSpecMtpDraftMax", llamaAlive && llamaSpecMtpActive ? llamaActiveSpecMtpDraftMax : 0);
                ret.put("llamaMtpFallback", llamaAlive && llamaMtpFallback);
                ret.put("llamaBestDraftModelFlag", llamaCapsProbed ? llamaBestDraftModelFlag : "");
                ret.put("llamaBestDraftMaxFlag", llamaCapsProbed ? llamaBestDraftMaxFlag : "");
                ret.put("llamaMemoryPressureWarning", llamaAlive ? llamaMemoryPressureWarning : "");
                ret.put("llamaHasHexagon", hasHexagonSupport(getContext().getApplicationInfo().nativeLibraryDir));
                ret.put("llamaSupportsCpuMoe", llamaCapsProbed && llamaSupportsCpuMoeFlag);
                ret.put("llamaSupportsNCpuMoe", llamaCapsProbed && llamaSupportsNCpuMoeFlag);
                ret.put("llamaSupportsNoRepack", llamaCapsProbed && llamaSupportsNoRepackFlag);
                ret.put("llamaExtraArgsFallback", llamaAlive && llamaExtraArgsFallback);
                ret.put("llamaDraftFallback", llamaAlive && llamaDraftFallback);
                ret.put("llamaActiveBackend", llamaAlive ? llamaActiveBackend : "");
                ret.put("llamaBackendKind", llamaAlive ? llamaBackendKind : "");
                ret.put("llamaFallbackReason", llamaAlive ? llamaFallbackReason : "");
                ret.put("llamaContextSize", llamaAlive ? llamaLoadedContextSize : 0);
                ret.put("llamaRequestedContextSize", llamaAlive ? llamaRequestedContextSize : 0);
                ret.put("llamaThreads", llamaAlive ? llamaEffectiveThreads : 0);
                ret.put("llamaThreadsBatch", llamaAlive ? llamaEffectiveThreadsBatch : 0);
                ret.put("llamaBatchSize", llamaAlive ? llamaEffectiveBatchSize : 0);
                ret.put("llamaUbatchSize", llamaAlive ? llamaEffectiveUbatchSize : 0);
                ret.put("llamaBaseUrl", "http://127.0.0.1:" + llamaPort + "/v1");
                ret.put("liteRtLoaded", liteRtReady);
                ret.put("liteRtRuntime.getLoadedModel()", liteRtReady ? liteRtRuntime.getLoadedModel() : "");
                ret.put("liteRtRuntime.getLoadedPath()", liteRtReady ? liteRtRuntime.getLoadedPath() : "");
                ret.put("liteRtBackend", liteRtReady ? liteRtRuntime.getActiveBackend() : "");
                ret.put("liteRtMaxTokens", liteRtReady ? liteRtRuntime.getLoadedMaxTokens() : 0);
                ret.put("liteRtRuntime.getRequestedMaxTokens()", liteRtReady ? liteRtRuntime.getRequestedMaxTokens() : 0);
                ret.put("liteRtRuntime.isContextFallbackApplied()", liteRtReady && liteRtRuntime.isContextFallbackApplied());
                ret.put("liteRtRuntime.getContextFallbackReason()", liteRtReady ? liteRtRuntime.getContextFallbackReason() : "");
                ret.put("liteRtRuntime.hasVision()", liteRtReady && liteRtRuntime.hasVision());
                ret.put("liteRtSpeculative", liteRtReady && liteRtRuntime.isSpeculativeEnabled());
                ret.put("aiCoreLoaded", aiCoreBridge.isLoaded());
                ret.put("aiCoreModelName", aiCoreBridge.getCachedModelName());
                ret.put("aiCoreTokenLimit", aiCoreBridge.getCachedTokenLimit());
                ret.put("localApiToken", getOrCreateLocalLlmApiToken());

                double freeGB = 0;
                double totalGB = 0;
                try {
                    StatFs stat = new StatFs(Environment.getExternalStorageDirectory().getPath());
                    long blockSize = stat.getBlockSizeLong();
                    freeGB = Math.round(((stat.getAvailableBlocksLong() * blockSize) / (1024.0 * 1024.0 * 1024.0)) * 100.0) / 100.0;
                    totalGB = Math.round(((stat.getBlockCountLong() * blockSize) / (1024.0 * 1024.0 * 1024.0)) * 100.0) / 100.0;
                } catch (Exception ignored) {
                    // Fallback to 0
                }
                ret.put("freeStorageGB", freeGB);
                ret.put("totalStorageGB", totalGB);

                if (!light) {
                    MemoryStats mem = readRealMemoryStats();
                    populateHardwareMetrics(ret, mem);
                    double totalRamGBForMoe = mem.totalBytes > 0L ? (mem.totalBytes / (1024.0 * 1024.0 * 1024.0)) : 0.0;
                    double availRamGBForMoe = mem.availBytes > 0L ? (mem.availBytes / (1024.0 * 1024.0 * 1024.0)) : 0.0;
                    int cpuCoresForMoe = Math.max(2, Runtime.getRuntime().availableProcessors());
                    boolean hasHexForMoe = hasHexagonSupport(getContext().getApplicationInfo().nativeLibraryDir);
                    MoeRecommendation moeRec = resolveDynamicMoeRecommendation(
                        totalRamGBForMoe, availRamGBForMoe, cpuCoresForMoe, hasHexForMoe, "auto", 0L
                    );
                    ret.put("recommendedMoeMode", moeRec.mode);
                    ret.put("recommendedNCpuMoe", moeRec.nCpuMoe);
                    ret.put("recommendedMoeReason", moeRec.reason);
                } else {
                    ret.put("freeRamGB", 0);
                    ret.put("totalRamGB", 0);
                    ret.put("cpuCores", Math.max(2, Runtime.getRuntime().availableProcessors()));
                }
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("엔진 상태 조회 실패: " + e.getMessage());
            }
        };
        if (light) {
            resolveStatus.run();
        } else {
            IO_EXECUTOR.execute(resolveStatus);
        }
    }

    private boolean hasHexagonSupport(String nativeDir) {
        if (nativeDir == null || nativeDir.isEmpty()) return false;
        File dir = new File(nativeDir);
        if (!dir.isDirectory()) return false;
        if (new File(dir, "libggml-hexagon.so").exists()) return true;
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                String n = f.getName().toLowerCase(Locale.ROOT);
                if (n.startsWith("libggml-htp") && n.endsWith(".so")) {
                    return true;
                }
            }
        }
        return false;
    }

    private boolean hasFastRpcDriverOrDevice() {
        for (String p : new String[] {
            "/dev/fastrpc-cdsp",
            "/dev/adsprpc-smd",
            "/vendor/lib64/libcdsprpc.so",
            "/system/vendor/lib64/libcdsprpc.so",
            "/odm/lib64/libcdsprpc.so"
        }) {
            File f = new File(p);
            if (f.exists() || f.isFile()) {
                return true;
            }
        }
        return false;
    }

    private boolean hasSdHexagonSupport(String nativeDir) {
        if (nativeDir == null || nativeDir.isEmpty()) {
            return false;
        }
        if (nativeDir.equals(sdHexagonSupportCheckedDir)) {
            return sdHexagonSupportCached;
        }
        boolean supported = false;
        if (hasFastRpcDriverOrDevice()) {
            File dir = new File(nativeDir);
            if (dir.isDirectory()) {
                File[] files = dir.listFiles();
                if (files != null) {
                    for (File f : files) {
                        String n = f.getName().toLowerCase(Locale.ROOT);
                        if (n.startsWith("libggml-htp-sd-") && n.endsWith(".so")) {
                            supported = true;
                            break;
                        }
                    }
                }
            }
        }
        sdHexagonSupportCached = supported;
        sdHexagonSupportCheckedDir = nativeDir;
        return supported;
    }

    private synchronized List<String> probeSdHexagonDevices(File sdBin) {
        if (sdHtpDevicesProbed) {
            return sdDetectedHtpDevices;
        }
        sdHtpDevicesProbed = true;
        if (sdBin == null || !sdBin.exists() || !sdBin.canExecute()) {
            return sdDetectedHtpDevices;
        }
        if (!hasSdHexagonSupport(getContext().getApplicationInfo().nativeLibraryDir)) {
            return sdDetectedHtpDevices;
        }
        final LinkedHashSet<String> found = new LinkedHashSet<>();
        int detectedArch = 0;
        Process proc = null;
        try {
            List<String> probeCmd = new ArrayList<>();
            probeCmd.add(sdBin.getAbsolutePath());
            probeCmd.add("--list-devices");
            ProcessBuilder pb = new ProcessBuilder(probeCmd);
            configureNativeAcceleratorEnv(pb, "hexagon", 4, false);
            Map<String, String> env = pb.environment();
            env.remove("LD_LIBRARY_PATH");
            env.remove("GGML_HEXAGON_ARCH");
            env.remove("GGML_HEXAGON_POWER_MODE");
            env.put("GGML_HEXAGON_DEVICES", "4");
            env.put("KORA_OPENCL_DISABLE", "1");
            pb.redirectErrorStream(true);
            pb.directory(getContext().getCacheDir());
            proc = pb.start();
            final Process probeProc = proc;
            final List<String> lines = Collections.synchronizedList(new ArrayList<>());
            Thread reader = new Thread(() -> {
                try (BufferedReader br = new BufferedReader(new InputStreamReader(probeProc.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) {
                        lines.add(line);
                    }
                } catch (Throwable ignored) {}
            });
            reader.start();
            boolean finished = proc.waitFor(4500L, TimeUnit.MILLISECONDS);
            if (!finished) {
                try { proc.destroyForcibly(); } catch (Throwable ignored) {}
            }
            reader.join(600L);
            Pattern htpPat = Pattern.compile("\\b(HTP[0-3])\\b", Pattern.CASE_INSENSITIVE);
            Pattern archPat = Pattern.compile("v(73|75|79|81|85)\\b", Pattern.CASE_INSENSITIVE);
            Pattern physPat = Pattern.compile("\\b(?:phys=|instance-id\\s+)(\\d+)\\b", Pattern.CASE_INSENSITIVE);
            final HashSet<Integer> physIds = new HashSet<>();
            synchronized (lines) {
                for (String line : lines) {
                    String lower = line.toLowerCase(Locale.ROOT);
                    if (lower.contains("error") || lower.contains("failed")) {
                        continue;
                    }
                    Matcher hm = htpPat.matcher(line);
                    while (hm.find()) {
                        found.add(hm.group(1).toUpperCase(Locale.ROOT));
                    }
                    Matcher am = archPat.matcher(line);
                    if (am.find() && detectedArch == 0) {
                        try {
                            detectedArch = Integer.parseInt(am.group(1));
                        } catch (NumberFormatException ignored) {}
                    }
                    Matcher pm = physPat.matcher(line);
                    while (pm.find()) {
                        try {
                            physIds.add(Integer.parseInt(pm.group(1)));
                        } catch (NumberFormatException ignored) {}
                    }
                }
            }
            if (!physIds.isEmpty()) {
                sdDetectedPhysicalCdspCount = Math.max(1, physIds.size());
            }
        } catch (Throwable ignored) {
            if (proc != null) {
                try { proc.destroyForcibly(); } catch (Throwable ignored2) {}
            }
        }
        List<String> sorted = new ArrayList<>(found);
        Collections.sort(sorted);
        sdDetectedHtpDevices = Collections.unmodifiableList(sorted);
        if (detectedArch > 0) {
            sdDetectedHexagonArch = detectedArch;
        }
        return sdDetectedHtpDevices;
    }

    private List<String> getEffectiveSdHtpDevices() {
        String nativeDir = getContext() != null ? getContext().getApplicationInfo().nativeLibraryDir : "";
        if (!hasSdHexagonSupport(nativeDir)) {
            return Collections.emptyList();
        }
        int physCount = Math.max(1, sdDetectedPhysicalCdspCount);
        if (physCount <= 1) {
            return Collections.singletonList("HTP0");
        }
        List<String> out = new ArrayList<>();
        for (int i = 0; i < Math.min(4, physCount); i++) {
            out.add("HTP" + i);
        }
        return Collections.unmodifiableList(out);
    }

    private static int parseQualcommFlagshipSeries(String socUpper) {
        if (socUpper == null || socUpper.isEmpty()) return 0;
        Matcher m = Pattern.compile("\\bSM(8\\d{3}|9\\d{3})\\b").matcher(socUpper);
        int best = 0;
        while (m.find()) {
            try {
                int val = Integer.parseInt(m.group(1));
                if (val > best) best = val;
            } catch (NumberFormatException ignored) {}
        }
        return best;
    }

    private double resolveSdHexagonArchCapGiB(int probedArch, double totalGiB) {
        double v81Cap = totalGiB >= 11.5 ? 7.5 : 6.5;
        if (probedArch >= 81) return v81Cap;
        if (probedArch == 79) return 3.0;
        if (probedArch == 75) return 2.8;
        if (probedArch > 0) return 2.5;
        int smSeries = parseQualcommFlagshipSeries(getDetectedSocUpper());
        if (smSeries >= 8840) {
            return v81Cap;
        }
        if (smSeries >= 8750) {
            return 3.0;
        }
        if (smSeries >= 8630) {
            return 2.8;
        }
        return 2.5;
    }

    private static List<String> parseRequestedHtpDevices(String rawDevices, List<String> availableHtp) {
        LinkedHashSet<String> picked = new LinkedHashSet<>();
        String clean = safeTrimStr(rawDevices).toUpperCase(Locale.ROOT);
        if (!clean.isEmpty()) {
            Matcher m = Pattern.compile("\\bHTP([0-3])\\b").matcher(clean);
            while (m.find()) {
                String tok = "HTP" + m.group(1);
                if (availableHtp == null || availableHtp.isEmpty() || availableHtp.contains(tok)) {
                    picked.add(tok);
                }
            }
        }
        if (picked.isEmpty()) {
            if (availableHtp != null && !availableHtp.isEmpty()) {
                picked.add(availableHtp.get(0));
            } else {
                picked.add("HTP0");
            }
        }
        return new ArrayList<>(picked);
    }

    private String findVendorOpenClPath() {
        String[] candidates = new String[] {
            "/vendor/lib64/libOpenCL.so",
            "/system/vendor/lib64/libOpenCL.so",
            "/system/lib64/libOpenCL.so",
            "/vendor/lib64/libOpenCL_adreno.so",
            "/system/vendor/lib64/libOpenCL_adreno.so",
            "/vendor/lib64/libCB.so",
            "/system/vendor/lib64/libCB.so",
            "/vendor/lib64/libOpenCL-pixel.so",
            "/vendor/lib64/egl/libGLES_mali.so",
            "/vendor/lib64/libPVROCL.so"
        };
        for (String p : candidates) {
            File f = new File(p);
            // Android 10+ vendor .so files may be execute-only (--x--x--x); check isFile() instead of canRead()
            if (f.isFile()) {
                return p;
            }
        }
        return null;
    }

    private boolean hasVendorOpenClLibrary() {
        return findVendorOpenClPath() != null;
    }

    private boolean isAdrenoOpenClPreferred() {
        if (!hasVendorOpenClLibrary()) return false;
        String[] adrenoDrivers = new String[] {
            "/vendor/lib64/libgsl.so",
            "/system/vendor/lib64/libgsl.so",
            "/vendor/lib64/libCB.so",
            "/system/vendor/lib64/libCB.so",
            "/vendor/lib64/egl/libGLESv2_adreno.so",
            "/system/vendor/lib64/egl/libGLESv2_adreno.so"
        };
        for (String p : adrenoDrivers) {
            if (new File(p).exists()) {
                return true;
            }
        }
        StringBuilder sb = new StringBuilder();
        if (Build.HARDWARE != null) sb.append(Build.HARDWARE).append(' ');
        if (Build.BOARD != null) sb.append(Build.BOARD).append(' ');
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (Build.SOC_MANUFACTURER != null) sb.append(Build.SOC_MANUFACTURER).append(' ');
            if (Build.SOC_MODEL != null) sb.append(Build.SOC_MODEL).append(' ');
        }
        String soc = sb.toString().toLowerCase(Locale.ROOT);
        return soc.contains("qcom")
            || soc.contains("qualcomm")
            || soc.contains("adreno")
            || soc.contains("sm8")
            || soc.contains("sm7")
            || soc.contains("sdm")
            || soc.contains("qcs");
    }

    private String getDetectedSocUpper() {
        StringBuilder sb = new StringBuilder();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (Build.SOC_MODEL != null) sb.append(Build.SOC_MODEL).append(' ');
            if (Build.SOC_MANUFACTURER != null) sb.append(Build.SOC_MANUFACTURER).append(' ');
        }
        if (Build.HARDWARE != null) sb.append(Build.HARDWARE).append(' ');
        if (Build.BOARD != null) sb.append(Build.BOARD).append(' ');
        return sb.toString().trim().toUpperCase(Locale.ROOT);
    }

    private static boolean containsSocToken(String paddedUpperSoc, String token) {
        return paddedUpperSoc.contains(" " + token + " ");
    }

    private boolean isUltraFlagshipAdrenoGpu() {
        if (sdDetectedHexagonArch >= 79) {
            return true;
        }
        int smSeries = parseQualcommFlagshipSeries(getDetectedSocUpper());
        return smSeries >= 8750;
    }

    private boolean isFlagshipAdrenoGpu(double totalGiB) {
        if (isUltraFlagshipAdrenoGpu()) {
            return true;
        }
        if (sdDetectedHexagonArch >= 73) {
            return true;
        }
        String soc = getDetectedSocUpper();
        int smSeries = parseQualcommFlagshipSeries(soc);
        if (smSeries >= 8550 && (smSeries % 100) != 35) {
            return true;
        }
        if (soc.contains("SM7") || soc.contains("SM6") || (smSeries > 0 && smSeries < 8550) || (smSeries % 100) == 35) {
            return false;
        }
        return isAdrenoOpenClPreferred() && totalGiB >= 10.5;
    }

    private boolean isAdrenoXmemSdpaSafeSoc() {
        if (isUltraFlagshipAdrenoGpu() || sdDetectedHexagonArch >= 73) {
            return true;
        }
        int smSeries = parseQualcommFlagshipSeries(getDetectedSocUpper());
        // Full flagship Adreno tiers support xmem SDPA; exclude s-tier (*35) workgroup limits
        return smSeries >= 8550 && (smSeries % 100) != 35;
    }

    private static long fileLengthOrZero(String path) {
        if (path == null || path.isEmpty()) return 0L;
        File f = new File(path);
        return f.isFile() ? f.length() : 0L;
    }

    private File ensureOpenClIcdDir(boolean enableVendor) {
        File dir = new File(getContext().getCacheDir(), enableVendor ? "opencl_icd" : "opencl_empty");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        File icdFile = new File(dir, "vendor.icd");
        if (enableVendor) {
            String vendorPath = findVendorOpenClPath();
            if (vendorPath != null) {
                try (FileOutputStream fos = new FileOutputStream(icdFile, false)) {
                    fos.write((vendorPath + "\n").getBytes(StandardCharsets.UTF_8));
                } catch (Throwable ignored) {}
            } else if (icdFile.exists()) {
                icdFile.delete();
            }
        } else if (icdFile.exists()) {
            icdFile.delete();
        }
        return dir;
    }

    private void configureNativeAcceleratorEnv(ProcessBuilder pb, String accelerator) {
        configureNativeAcceleratorEnv(pb, accelerator, 1, false);
    }

    private void configureNativeAcceleratorEnv(ProcessBuilder pb, String accelerator, int hexagonDevices) {
        configureNativeAcceleratorEnv(pb, accelerator, hexagonDevices, false);
    }

    private void configureNativeAcceleratorEnv(
        ProcessBuilder pb,
        String accelerator,
        int hexagonDevices,
        boolean vulkanDisableF16
    ) {
        String nativeDir = getContext().getApplicationInfo().nativeLibraryDir;
        java.util.Map<String, String> env = pb.environment();
        boolean hasDynamicBackends = new File(nativeDir, "libggml-hexagon.so").exists()
            || new File(nativeDir, "libggml-vulkan.so").exists()
            || new File(nativeDir, "libllama.so").exists();
        boolean hasHexagon = hasHexagonSupport(nativeDir);

        if (hasDynamicBackends) {
            env.put("LD_LIBRARY_PATH", nativeDir);
        } else {
            // Static Android NDK Vulkan+CPU/Hexagon binary: NEVER pollute LD_LIBRARY_PATH with /system/lib64:/vendor/lib64!
            // Android 14-16 linker64 resolves libvulkan.so cleanly through its own default namespace; overriding
            // LD_LIBRARY_PATH can cross linker namespaces and SIGSEGV (exit 139) before main().
            env.remove("LD_LIBRARY_PATH");
        }
        if (hasHexagon) {
            String dspPath = nativeDir + ";/vendor/lib/rfsa/adsp;/vendor/dsp/cdsp;/system/lib/rfsa/adsp;/dsp";
            env.put("GGML_HEXAGON_LIBHTP_DIR", nativeDir);
            env.put("ADSP_LIBRARY_PATH", dspPath);
            env.put("DSP_LIBRARY_PATH", dspPath);
        }

        // Never override ggml-hexagon math/fusion knobs (NHVX=0/NHMX=1/OPFUSION=1 trigger HTP v73-v81 MUL_MAT inf/gibberish)
        env.remove("GGML_HEXAGON_NDEV");
        env.remove("GGML_HEXAGON_NHVX");
        env.remove("GGML_HEXAGON_NHMX");
        env.remove("GGML_HEXAGON_OPFUSION");
        env.remove("GGML_HEXAGON_HOSTBUF");
        env.remove("GGML_OPENCL_DEVICE");

        int htpCount = Math.max(1, Math.min(4, hexagonDevices));
        String acc = accelerator != null ? accelerator.trim().toLowerCase(Locale.ROOT) : "auto";
        if ("cpu".equals(acc)) {
            env.put("GGML_DISABLE_VULKAN", "1");
            env.put("GGML_VK_VISIBLE_DEVICES", "");
            env.put("GGML_HEXAGON_DEVICES", "none");
            env.put("OCL_ICD_VENDORS", ensureOpenClIcdDir(false).getAbsolutePath());
            env.remove("GGML_VK_DISABLE_COOPMAT");
            env.remove("GGML_VK_DISABLE_COOPMAT2");
            env.remove("GGML_VK_DISABLE_F16");
            env.remove("GGML_HEXAGON_POWER_MODE");
        } else if ("opencl".equals(acc)) {
            env.put("GGML_DISABLE_VULKAN", "1");
            env.put("GGML_VK_VISIBLE_DEVICES", "");
            env.put("GGML_HEXAGON_DEVICES", "none");
            env.put("OCL_ICD_VENDORS", ensureOpenClIcdDir(true).getAbsolutePath());
            env.remove("GGML_VK_DISABLE_COOPMAT");
            env.remove("GGML_VK_DISABLE_COOPMAT2");
            env.remove("GGML_VK_DISABLE_F16");
            env.remove("GGML_HEXAGON_POWER_MODE");
        } else if ("vulkan".equals(acc) || !hasHexagon) {
            env.remove("GGML_DISABLE_VULKAN");
            env.remove("GGML_VK_VISIBLE_DEVICES");
            env.put("GGML_VK_DISABLE_COOPMAT", "1");
            env.put("GGML_VK_DISABLE_COOPMAT2", "1");
            if (vulkanDisableF16) {
                env.put("GGML_VK_DISABLE_F16", "1");
            } else {
                env.remove("GGML_VK_DISABLE_F16");
            }
            env.put("GGML_HEXAGON_DEVICES", "none");
            env.put("OCL_ICD_VENDORS", ensureOpenClIcdDir(false).getAbsolutePath());
            env.remove("GGML_HEXAGON_POWER_MODE");
        } else {
            // Isolate Hexagon NPU from Vulkan & OpenCL in both "hexagon" and "auto" (when Hexagon is present);
            // startLlamaServer falls back cleanly to isolated Vulkan / OpenCL if Hexagon boot or coherence fails.
            env.put("GGML_HEXAGON_DEVICES", String.valueOf(htpCount));
            env.put("GGML_HEXAGON_POWER_MODE", "burst");
            env.put("GGML_DISABLE_VULKAN", "1");
            env.put("GGML_VK_VISIBLE_DEVICES", "");
            env.put("OCL_ICD_VENDORS", ensureOpenClIcdDir(false).getAbsolutePath());
            env.remove("GGML_VK_DISABLE_COOPMAT");
            env.remove("GGML_VK_DISABLE_COOPMAT2");
            env.remove("GGML_VK_DISABLE_F16");
        }
    }

    private String detectHardwareBackendFromLog(String line, String current) {
        if (line == null || line.isEmpty()) return current;
        String lower = line.toLowerCase(Locale.ROOT);
        if (lower.contains("htp3") && !lower.contains("error") && !lower.contains("failed")) {
            return "Hexagon NPU (HTP0~3 풀로드)";
        }
        if (lower.contains("htp1") && !lower.contains("error") && !lower.contains("failed")
                && !current.contains("HTP0~3")) {
            return "Hexagon NPU (HTP0~1+)";
        }
        if (lower.contains("htp0") || lower.contains("ggml-hex: device") || lower.contains("ggml_hexagon")) {
            if (lower.contains("error") || lower.contains("failed") || lower.contains("not found") || lower.contains("skipping")) {
                return current;
            }
            if (!current.contains("Hexagon NPU")) {
                return current.isEmpty() || "CPU".equals(current)
                    ? "Hexagon NPU (HTP)"
                    : "Hexagon NPU + " + current;
            }
        }
        int vkIdx = lower.indexOf("vulkan0:");
        if (vkIdx >= 0) {
            String rest = line.substring(vkIdx + 8).trim();
            int pipe = rest.indexOf('|');
            if (pipe > 0) rest = rest.substring(0, pipe).trim();
            int paren = rest.indexOf('(');
            if (paren > 28) rest = rest.substring(0, paren).trim();
            if (rest.length() > 36) rest = rest.substring(0, 36).trim();
            String vkName = rest.isEmpty() ? "Vulkan GPU" : ("Vulkan GPU (" + rest + ")");
            if (current.contains("Hexagon NPU")) {
                return "Hexagon NPU + " + vkName;
            }
            return vkName;
        }
        if (lower.contains("using vulkan") || lower.contains("ggml_vulkan: found")) {
            if (current.isEmpty() || "CPU".equals(current)) {
                return "Vulkan GPU";
            }
        }
        if ((lower.contains("ggml_opencl:") || lower.contains("ggml_opencl"))
                && !lower.contains("error") && !lower.contains("failed")) {
            if (lower.contains("selecting device:")) {
                int selIdx = lower.indexOf("selecting device:");
                String dev = line.substring(selIdx + 17).trim().replace("'", "");
                if (!dev.isEmpty()) {
                    if (dev.length() > 36) dev = dev.substring(0, 36).trim();
                    return "OpenCL GPU (" + dev + ")";
                }
            }
            if (current.isEmpty() || "CPU".equals(current)) {
                return "OpenCL GPU";
            }
        }
        if (lower.contains("using cpu backend") && current.isEmpty()) {
            return "CPU";
        }
        return current;
    }

    @PluginMethod
    public void requestStoragePermission(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity를 찾을 수 없습니다.");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                List<String> runtimePerms = new ArrayList<>();
                if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_IMAGES) != PackageManager.PERMISSION_GRANTED) {
                    runtimePerms.add(Manifest.permission.READ_MEDIA_IMAGES);
                }
                if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_VIDEO) != PackageManager.PERMISSION_GRANTED) {
                    runtimePerms.add(Manifest.permission.READ_MEDIA_VIDEO);
                }
                if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    runtimePerms.add(Manifest.permission.POST_NOTIFICATIONS);
                }
                if (!runtimePerms.isEmpty()) {
                    try {
                        activity.requestPermissions(runtimePerms.toArray(new String[0]), 1002);
                    } catch (Throwable ignored) {}
                }
            }
            if (Environment.isExternalStorageManager()) {
                JSObject ret = new JSObject();
                ret.put("granted", true);
                call.resolve(ret);
                return;
            }
            try {
                Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                activity.startActivity(intent);
            } catch (Exception e) {
                try {
                    Intent fallback = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                    activity.startActivity(fallback);
                } catch (Exception fallbackErr) {
                    call.reject("저장소 권한 설정 화면을 열 수 없습니다: " + fallbackErr.getMessage());
                    return;
                }
            }
            JSObject ret = new JSObject();
            ret.put("granted", false);
            ret.put("openedSettings", true);
            call.resolve(ret);
        } else {
            activity.requestPermissions(
                new String[] {
                    Manifest.permission.READ_EXTERNAL_STORAGE,
                    Manifest.permission.WRITE_EXTERNAL_STORAGE
                },
                1001
            );
            JSObject ret = new JSObject();
            ret.put("granted", hasAllFilesAccess());
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void scanLocalModels(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                Context ctx = getContext();
                // Recover or deduplicate any legacy files left in internal filesDir/models_fast/
                reconcileLegacyFastModelsInternal(ctx);
                List<File> roots = new ArrayList<>();
                File vaultLlmDir = getKoraVaultLlmModelsDir(ctx);
                if (vaultLlmDir != null) {
                    ensureNoMediaFile(getKoraVaultRoot(ctx), false);
                    ensureNoMediaFile(vaultLlmDir, false);
                    if (vaultLlmDir.exists()) {
                        roots.add(vaultLlmDir);
                    }
                }
                File legacyVaultLlmDir = getLegacyKoraVaultLlmModelsDir(ctx);
                if (legacyVaultLlmDir != null && legacyVaultLlmDir.exists()) {
                    roots.add(legacyVaultLlmDir);
                }
                File appExt = ctx != null ? ctx.getExternalFilesDir(null) : null;
                if (appExt != null) {
                    File appKoraModels = new File(appExt, "KoraModels");
                    if (appKoraModels.exists()) {
                        roots.add(appKoraModels);
                    }
                    File importedDir = new File(appExt, "imported_models");
                    if (importedDir.exists()) {
                        roots.add(importedDir);
                    }
                }
                File extRoot = Environment.getExternalStorageDirectory();
                if (extRoot != null && extRoot.exists()) {
                    // Read-only backward compatibility for legacy public folders (never create Download/KoraModels)
                    File koraModelsDir = new File(extRoot, "Download/KoraModels");
                    if (koraModelsDir.exists()) {
                        roots.add(koraModelsDir);
                    }
                    File ronaDownloadDir = new File(extRoot, "Download/RonaAI");
                    if (ronaDownloadDir.exists()) {
                        roots.add(ronaDownloadDir);
                    }
                    roots.add(new File(extRoot, "Download"));
                    roots.add(new File(extRoot, "Documents"));
                    roots.add(new File(extRoot, "RonaAI"));
                    roots.add(new File(extRoot, "KoraStudio"));
                    roots.add(new File(extRoot, "Models"));
                    roots.add(new File(extRoot, "models"));
                }
                File vaultGamesDir = getKoraVaultGamesDir(ctx);
                if (vaultGamesDir != null && vaultGamesDir.exists()) {
                    roots.add(vaultGamesDir);
                }
                File legacyVaultGamesDir = getLegacyKoraVaultGamesDir(ctx);
                if (legacyVaultGamesDir != null && legacyVaultGamesDir.exists()) {
                    roots.add(legacyVaultGamesDir);
                }
                if (ctx != null) {
                    File leftoverFastDir = new File(ctx.getFilesDir(), "models_fast");
                    if (leftoverFastDir.exists() && leftoverFastDir.isDirectory()) {
                        roots.add(leftoverFastDir);
                    }
                }

                Set<String> seenPaths = new HashSet<>();
                JSArray filesArr = new JSArray();
                JSArray scannedArr = new JSArray();

                for (File root : roots) {
                    if (root.exists() && root.isDirectory() && root.canRead()) {
                        scannedArr.put(root.getAbsolutePath());
                        scanRecursive(root, 0, 5, seenPaths, filesArr);
                    }
                }

                JSObject ret = new JSObject();
                ret.put("files", filesArr);
                ret.put("scannedRoots", scannedArr);
                ret.put("hasAllFilesAccess", hasAllFilesAccess());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("로컬 LLM 모델 스캔 중 오류: " + e.getMessage());
            }
        });
    }

    private boolean isImageDiffusionModelName(String lowerName) {
        if (lowerName == null) return false;
        if (lowerName.endsWith(".safetensors") || lowerName.endsWith(".ckpt")) {
            return true;
        }
        return lowerName.contains("lora") ||
            lowerName.contains("vae") ||
            lowerName.contains("taesd") ||
            lowerName.equals("ae.gguf") ||
            lowerName.contains("t5xxl") ||
            lowerName.contains("umt5") ||
            lowerName.contains("clip_l") ||
            lowerName.contains("clip_g") ||
            lowerName.contains("clip-l") ||
            lowerName.contains("clip-g") ||
            lowerName.contains("text_encoder") ||
            lowerName.contains("moss-image") ||
            lowerName.contains("moss_image") ||
            lowerName.contains("flux") ||
            lowerName.contains("sdxl") ||
            lowerName.contains("illustrious") ||
            lowerName.contains("pony") ||
            lowerName.contains("noobai") ||
            lowerName.contains("sd15") ||
            lowerName.contains("sd_xl") ||
            lowerName.contains("sd3") ||
            lowerName.contains("chroma") ||
            lowerName.contains("z-image") ||
            lowerName.contains("z_image") ||
            lowerName.contains("qwen-image") ||
            lowerName.contains("qwen_image") ||
            lowerName.contains("wan2") ||
            lowerName.contains("wan_2") ||
            lowerName.contains("ovis-image") ||
            lowerName.contains("hidream") ||
            lowerName.contains("controlnet");
    }

    private String classifyModelCategory(String lowerName) {
        if (lowerName.endsWith(".litertlm") || lowerName.endsWith(".task")) {
            return "llm";
        }
        if (lowerName.endsWith(".tflite") || lowerName.endsWith(".onnx")) {
            if (lowerName.contains("embed")) return "embedding";
            if (lowerName.contains("magic_touch") || lowerName.contains("segment")) return "vision";
            return "llm";
        }
        if (lowerName.endsWith(".gguf") && (
            lowerName.contains("mmproj") ||
            lowerName.contains("vision-proj") ||
            lowerName.contains("vision_proj") ||
            lowerName.contains("visual-proj") ||
            lowerName.contains("visual_proj") ||
            lowerName.contains("projector")
        )) {
            return "encoder";
        }
        return "llm";
    }

    private void scanRecursive(File dir, int depth, int maxDepth, Set<String> seen, JSArray out) {
        if (depth > maxDepth || dir == null || !dir.isDirectory()) return;
        File sdVaultDir = getKoraVaultSdModelsDir(getContext());
        if (sdVaultDir != null && isWithinDirectory(dir, sdVaultDir)) return;
        File legacySdVaultDir = getLegacyKoraVaultSdModelsDir(getContext());
        if (legacySdVaultDir != null && isWithinDirectory(dir, legacySdVaultDir)) return;
        String dirPathNorm = dir.getAbsolutePath().replace('\\', '/').toLowerCase(Locale.ROOT);
        if (dirPathNorm.contains("/rona_vault/sd_models")
                || dirPathNorm.contains("/kora_vault/sd_models")
                || dirPathNorm.contains("/rona_vault/gallery")
                || dirPathNorm.contains("/kora_vault/gallery")
                || dirPathNorm.contains("/android/data/com.korastudio.app/files/models")) return;
        File[] children = dir.listFiles();
        if (children == null) return;

        for (File f : children) {
            String name = f.getName();
            if (name.startsWith(".")) continue;
            if (f.isDirectory()) {
                if (name.equalsIgnoreCase("Android") && depth == 0) continue;
                scanRecursive(f, depth + 1, maxDepth, seen, out);
            } else if (f.isFile()) {
                String lower = name.toLowerCase(Locale.ROOT);
                boolean isGguf = lower.endsWith(".gguf");
                boolean isEdgeModel =
                    lower.endsWith(".litertlm") ||
                    lower.endsWith(".task") ||
                    lower.endsWith(".tflite") ||
                    lower.endsWith(".onnx");
                long minBytes = isGguf ? (8L * 1024L * 1024L) : (64L * 1024L);
                if ((isGguf || isEdgeModel) && f.length() >= minBytes && !isImageDiffusionModelName(lower)) {
                    String path;
                    try {
                        path = f.getCanonicalPath();
                    } catch (Exception e) {
                        path = f.getAbsolutePath();
                    }
                    if (!seen.add(path)) continue;
                    String category = classifyModelCategory(lower);
                    JSObject obj = new JSObject();
                    obj.put("path", path);
                    obj.put("name", name);
                    obj.put("sizeBytes", f.length());
                    obj.put("folder", f.getParent() != null ? f.getParent() : "");
                    obj.put("category", category);
                    out.put(obj);
                }
            }
        }
    }

    @PluginMethod
    public void pickSdModelFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (safeBool(call, "multiple", false)) {
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        startActivityForResult(call, intent, "handlePickSdModelFile");
    }

    @ActivityCallback
    private void handlePickSdModelFile(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("파일 선택이 취소되었습니다.");
            return;
        }
        final Intent data = result.getData();
        final List<Uri> selectedUris = new ArrayList<>();
        final ClipData clipData = data.getClipData();
        if (clipData != null && clipData.getItemCount() > 0) {
            for (int i = 0; i < clipData.getItemCount(); i++) {
                ClipData.Item item = clipData.getItemAt(i);
                if (item != null && item.getUri() != null) {
                    selectedUris.add(item.getUri());
                }
            }
        } else if (data.getData() != null) {
            selectedUris.add(data.getData());
        }
        if (selectedUris.isEmpty()) {
            call.reject("선택된 파일 URI가 비어 있습니다.");
            return;
        }
        final String rawCat = call.getString("category", "checkpoints");
        final String safeCategory = ("loras".equals(rawCat)
            || "vae".equals(rawCat)
            || "encoders".equals(rawCat)
            || "upscalers".equals(rawCat))
            ? rawCat
            : "checkpoints";

        IO_EXECUTOR.execute(() -> {
            File activeTmpFile = null;
            try {
                Context ctx = getContext();
                File sdVaultRoot = getKoraVaultSdModelsDir(ctx);
                if (sdVaultRoot == null) {
                    call.reject("앱 내부 보관함 경로를 열 수 없습니다.");
                    return;
                }
                ensureNoMediaFile(getKoraVaultRoot(ctx), false);
                ensureNoMediaFile(sdVaultRoot, false);

                File targetDir = new File(sdVaultRoot, safeCategory);
                if (!targetDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    targetDir.mkdirs();
                }
                ensureNoMediaFile(targetDir, false);

                JSArray filesArr = new JSArray();
                JSObject firstObj = null;

                for (int idx = 0; idx < selectedUris.size(); idx++) {
                    Uri uri = selectedUris.get(idx);
                    if (uri == null) continue;
                    String displayName = queryDisplayName(ctx, uri);
                    long displaySize = queryDisplaySize(ctx, uri);
                    String directPath = resolveRealPathFromUri(ctx, uri, displayName);
                    if (directPath != null) {
                        File directFile = new File(directPath);
                        if (directFile.exists() && directFile.canRead() && isWithinDirectory(directFile, targetDir)) {
                            JSObject fileObj = new JSObject();
                            fileObj.put("path", directFile.getAbsolutePath());
                            fileObj.put("name", directFile.getName());
                            fileObj.put("sizeBytes", directFile.length() > 0 ? directFile.length() : displaySize);
                            fileObj.put("category", safeCategory);
                            fileObj.put("copied", false);
                            fileObj.put("inVault", true);
                            if ("loras".equals(safeCategory)
                                && directFile.getName().toLowerCase(Locale.ROOT).endsWith(".safetensors")) {
                                String metaJson = readSafetensorsMetadataJson(directFile);
                                if (metaJson != null && !metaJson.isEmpty()) {
                                    fileObj.put("safetensorsMetadataJson", metaJson);
                                }
                            }
                            filesArr.put(fileObj);
                            if (firstObj == null) {
                                firstObj = fileObj;
                            }
                            continue;
                        }
                    }

                    String safeName = sanitizeVaultModelFileName(
                        displayName,
                        "sd_" + System.currentTimeMillis() + "_" + idx + ".safetensors"
                    );

                    File outFile = new File(targetDir, safeName);
                    File tmpFile = new File(targetDir, safeName + ".tmp." + System.currentTimeMillis() + "_" + idx);
                    activeTmpFile = tmpFile;

                    try (
                        InputStream in = ctx.getContentResolver().openInputStream(uri);
                        FileOutputStream out = new FileOutputStream(tmpFile)
                    ) {
                        if (in == null) {
                            call.reject("선택한 파일 스트림을 열 수 없습니다: " + safeName);
                            return;
                        }
                        byte[] buf = new byte[256 * 1024];
                        int read;
                        while ((read = in.read(buf)) != -1) {
                            out.write(buf, 0, read);
                        }
                        out.flush();
                    }

                    if (outFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        outFile.delete();
                    }
                    if (!tmpFile.renameTo(outFile)) {
                        try (
                            FileInputStream fis = new FileInputStream(tmpFile);
                            FileOutputStream fos = new FileOutputStream(outFile)
                        ) {
                            byte[] buf = new byte[256 * 1024];
                            int read;
                            while ((read = fis.read(buf)) != -1) {
                                fos.write(buf, 0, read);
                            }
                            fos.flush();
                        }
                        //noinspection ResultOfMethodCallIgnored
                        tmpFile.delete();
                    }
                    activeTmpFile = null;

                    long finalSize = outFile.length() > 0 ? outFile.length() : displaySize;
                    JSObject fileObj = new JSObject();
                    fileObj.put("path", outFile.getAbsolutePath());
                    fileObj.put("name", outFile.getName());
                    fileObj.put("sizeBytes", finalSize);
                    fileObj.put("category", safeCategory);
                    fileObj.put("copied", true);
                    fileObj.put("inVault", true);
                    if ("loras".equals(safeCategory)
                        && outFile.getName().toLowerCase(Locale.ROOT).endsWith(".safetensors")) {
                        String metaJson = readSafetensorsMetadataJson(outFile);
                        if (metaJson != null && !metaJson.isEmpty()) {
                            fileObj.put("safetensorsMetadataJson", metaJson);
                        }
                    }
                    filesArr.put(fileObj);
                    if (firstObj == null) {
                        firstObj = fileObj;
                    }
                }

                if (firstObj == null) {
                    call.reject("선택된 파일을 복사하지 못했습니다.");
                    return;
                }

                JSObject ret = new JSObject();
                ret.put("path", firstObj.optString("path", ""));
                ret.put("name", firstObj.optString("name", ""));
                ret.put("sizeBytes", firstObj.optLong("sizeBytes", 0L));
                ret.put("category", safeCategory);
                ret.put("copied", firstObj.optBoolean("copied", true));
                ret.put("inVault", true);
                String firstMetaJson = firstObj.optString("safetensorsMetadataJson", "");
                if (!firstMetaJson.isEmpty()) {
                    ret.put("safetensorsMetadataJson", firstMetaJson);
                }
                ret.put("files", filesArr);
                call.resolve(ret);
            } catch (Exception e) {
                if (activeTmpFile != null && activeTmpFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    activeTmpFile.delete();
                }
                call.reject("SD 파일 앱 내부 보관함 복사 실패: " + e.getMessage());
            }
        });
    }

    private static String readSafetensorsMetadataJson(File file) {
        if (file == null || !file.isFile() || file.length() < 12L) return null;
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] lenBuf = new byte[8];
            int lenRead = 0;
            while (lenRead < 8) {
                int n = fis.read(lenBuf, lenRead, 8 - lenRead);
                if (n < 0) return null;
                lenRead += n;
            }
            long headerLen = 0L;
            for (int i = 0; i < 8; i++) {
                headerLen |= ((long) (lenBuf[i] & 0xFF)) << (i * 8);
            }
            if (headerLen <= 2L || headerLen > 2L * 1024L * 1024L) {
                return null;
            }
            int size = (int) headerLen;
            byte[] headerBytes = new byte[size];
            int totalRead = 0;
            while (totalRead < size) {
                int n = fis.read(headerBytes, totalRead, size - totalRead);
                if (n < 0) break;
                totalRead += n;
            }
            if (totalRead < size) return null;
            String jsonStr = new String(headerBytes, StandardCharsets.UTF_8);
            JSONObject root = new JSONObject(jsonStr);
            JSONObject meta = root.optJSONObject("__metadata__");
            if (meta == null || meta.length() == 0) return null;
            String metaStr = meta.toString();
            if (metaStr.length() <= 65536) {
                return metaStr;
            }
            JSONObject compact = new JSONObject();
            String[] keys = new String[] {
                "modelspec.trigger_phrase",
                "trigger_words",
                "ss_trigger_words",
                "ss_tag_frequency",
                "ss_base_model_version",
                "ss_sd_model_name",
                "modelspec.architecture",
                "modelspec.title",
                "ss_network_module",
                "ss_v2"
            };
            for (String k : keys) {
                if (meta.has(k)) {
                    compact.put(k, meta.opt(k));
                }
            }
            if (compact.length() == 0) return null;
            String compactStr = compact.toString();
            return compactStr.length() <= 65536 ? compactStr : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    @PluginMethod
    public void deleteSdVaultFile(PluginCall call) {
        final String rawPath = call.getString("filePath", "");
        final String targetPath = rawPath != null ? rawPath.trim() : "";
        if (targetPath.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("deleted", false);
            ret.put("deletedBytes", 0L);
            call.resolve(ret);
            return;
        }
        IO_EXECUTOR.execute(() -> {
            synchronized (engineSwitchLock) {
                try {
                    Context ctx = getContext();
                    File sdVaultRoot = getKoraVaultSdModelsDir(ctx);
                    File legacySdVaultRoot = getLegacyKoraVaultSdModelsDir(ctx);
                    File targetFile = new File(targetPath);
                    boolean deleted = false;
                    long deletedBytes = 0L;
                    boolean withinAllowedSdVault =
                        (sdVaultRoot != null && isWithinDirectory(targetFile, sdVaultRoot))
                        || (legacySdVaultRoot != null && isWithinDirectory(targetFile, legacySdVaultRoot));
                    if (withinAllowedSdVault && sdProcess != null && sdProcess.isAlive()) {
                        stopSdInternal();
                    }
                    if (targetFile.isFile() && withinAllowedSdVault) {
                        long len = targetFile.length();
                        if (targetFile.delete()) {
                            deleted = true;
                            deletedBytes += Math.max(0L, len);
                        }
                    }
                    File partSibling = new File(targetFile.getAbsolutePath() + ".part");
                    if (partSibling.isFile() && withinAllowedSdVault) {
                        long pLen = partSibling.length();
                        if (partSibling.delete()) {
                            deleted = true;
                            deletedBytes += Math.max(0L, pLen);
                        }
                    }
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("deleted", deleted);
                    ret.put("deletedBytes", deletedBytes);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.reject("SD 보관함 파일 삭제 실패: " + e.getMessage());
                }
            }
        });
    }

    @PluginMethod
    public void listSdVaultFiles(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                Context ctx = getContext();
                File sdVaultRoot = getKoraVaultSdModelsDir(ctx);
                File legacySdVaultRoot = getLegacyKoraVaultSdModelsDir(ctx);
                File[] roots = new File[] { sdVaultRoot, legacySdVaultRoot };
                Set<String> seenPaths = new HashSet<>();
                JSArray arr = new JSArray();
                String[] cats = new String[] { "checkpoints", "loras", "vae", "encoders", "upscalers", "neodragon" };
                for (File root : roots) {
                    if (root == null || !root.isDirectory()) continue;
                    for (String cat : cats) {
                        File sub = new File(root, cat);
                        if (!sub.isDirectory()) continue;
                        File[] files = sub.listFiles();
                        if (files == null) continue;
                        final String exposedCat = "neodragon".equals(cat) ? "checkpoints" : cat;
                        for (File f : files) {
                            if (!f.isFile()) continue;
                            String name = f.getName();
                            String lower = name.toLowerCase(Locale.ROOT);
                            if (name.startsWith(".") || lower.endsWith(".part") || lower.endsWith(".tmp") || lower.contains(".tmp.")) continue;
                            if ("upscalers".equals(cat)
                                && !(lower.endsWith(".pth") || lower.endsWith(".safetensors") || lower.endsWith(".gguf"))) {
                                continue;
                            }
                            String canonPath = canonicalPathOrAbs(f);
                            if (!seenPaths.add(canonPath)) continue;
                            JSObject obj = new JSObject();
                            obj.put("path", f.getAbsolutePath());
                            obj.put("name", name);
                            obj.put("sizeBytes", f.length());
                            obj.put("category", exposedCat);
                            arr.put(obj);
                        }
                    }
                }
                JSObject ret = new JSObject();
                ret.put("files", arr);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("SD 보관함 목록 조회 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void importFileToVault(PluginCall call) {
        final String rawSourcePath = safeTrimStr(call.getString("sourcePath", ""));
        final String rawTargetVault = safeTrimStr(call.getString("targetVault", "llm_vault"));
        final String rawSdCategory = safeTrimStr(call.getString("sdCategory", "checkpoints"));
        final String safeCategory = ("loras".equals(rawSdCategory)
            || "vae".equals(rawSdCategory)
            || "encoders".equals(rawSdCategory)
            || "upscalers".equals(rawSdCategory))
            ? rawSdCategory
            : "checkpoints";
        if (rawSourcePath.isEmpty()) {
            call.reject("복사할 원본 파일 경로(sourcePath)가 비어 있습니다.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            File activeTmpFile = null;
            try {
                final Context ctx = getContext();
                final boolean isSd = "sd_vault".equalsIgnoreCase(rawTargetVault);
                final File targetDir;
                if (isSd) {
                    File sdVaultRoot = getKoraVaultSdModelsDir(ctx);
                    if (sdVaultRoot == null) {
                        call.reject("RONA SD 앱 내부 보관함 경로를 열 수 없습니다.");
                        return;
                    }
                    ensureNoMediaFile(getKoraVaultRoot(ctx), false);
                    ensureNoMediaFile(sdVaultRoot, false);
                    targetDir = new File(sdVaultRoot, safeCategory);
                } else {
                    File llmDir = getKoraVaultLlmModelsDir(ctx);
                    if (llmDir == null) {
                        File fallbackBase = ctx.getExternalFilesDir(null) != null
                            ? ctx.getExternalFilesDir(null)
                            : ctx.getFilesDir();
                        targetDir = new File(
                            new File(fallbackBase, RonaVaultContract.RONA_VAULT_DIR),
                            RonaVaultContract.KORA_VAULT_LLM_MODELS_SUBDIR
                        );
                    } else {
                        targetDir = llmDir;
                    }
                    ensureNoMediaFile(getKoraVaultRoot(ctx), false);
                }
                if (!targetDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    targetDir.mkdirs();
                }
                ensureNoMediaFile(targetDir, false);

                if (rawSourcePath.startsWith("content://")) {
                    Uri uri = Uri.parse(rawSourcePath);
                    String displayName = queryDisplayName(ctx, uri);
                    long displaySize = queryDisplaySize(ctx, uri);
                    String fallbackName = isSd
                        ? ("sd_" + System.currentTimeMillis() + ".safetensors")
                        : ("model_" + System.currentTimeMillis() + ".gguf");
                    String safeName = sanitizeVaultModelFileName(displayName, fallbackName);
                    File outFile = new File(targetDir, safeName);
                    File tmpFile = new File(targetDir, safeName + ".tmp." + System.currentTimeMillis());
                    activeTmpFile = tmpFile;
                    try (
                        InputStream in = ctx.getContentResolver().openInputStream(uri);
                        FileOutputStream out = new FileOutputStream(tmpFile)
                    ) {
                        if (in == null) {
                            call.reject("파일 스트림을 열 수 없습니다: " + safeName);
                            return;
                        }
                        byte[] buf = new byte[256 * 1024];
                        int read;
                        while ((read = in.read(buf)) != -1) {
                            out.write(buf, 0, read);
                        }
                        out.flush();
                    }
                    if (outFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        outFile.delete();
                    }
                    if (!tmpFile.renameTo(outFile)) {
                        copyFileWithTempAtomic(tmpFile, outFile);
                        //noinspection ResultOfMethodCallIgnored
                        tmpFile.delete();
                    }
                    activeTmpFile = null;
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("path", outFile.getAbsolutePath());
                    ret.put("name", outFile.getName());
                    ret.put("sizeBytes", outFile.length() > 0 ? outFile.length() : displaySize);
                    ret.put("copied", true);
                    ret.put("inVault", true);
                    call.resolve(ret);
                    return;
                }

                File srcFile = new File(rawSourcePath);
                if (!srcFile.isFile() || !srcFile.canRead()) {
                    call.reject("원본 파일을 읽을 수 없습니다: " + rawSourcePath);
                    return;
                }
                if (isWithinDirectory(srcFile, targetDir)) {
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("path", srcFile.getAbsolutePath());
                    ret.put("name", srcFile.getName());
                    ret.put("sizeBytes", srcFile.length());
                    ret.put("copied", false);
                    ret.put("inVault", true);
                    call.resolve(ret);
                    return;
                }
                String safeName = sanitizeVaultModelFileName(srcFile.getName(), srcFile.getName());
                File outFile = new File(targetDir, safeName);
                copyFileWithTempAtomic(srcFile, outFile);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("path", outFile.getAbsolutePath());
                ret.put("name", outFile.getName());
                ret.put("sizeBytes", outFile.length());
                ret.put("copied", true);
                ret.put("inVault", true);
                call.resolve(ret);
            } catch (Exception e) {
                if (activeTmpFile != null && activeTmpFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    activeTmpFile.delete();
                }
                call.reject("앱 내부 보관함 복사 실패: " + e.getMessage());
            }
        });
    }

    private static boolean isVaultTempJunkFileName(String name) {
        if (name == null || name.isEmpty()) return false;
        String lower = name.toLowerCase(Locale.ROOT);
        return lower.startsWith(".kora_convert_")
            || lower.endsWith(".part")
            || lower.endsWith(".tmp")
            || lower.contains(".tmp.");
    }

    private boolean hasMatchingValidConvertedGguf(File srcFile, File ronaCkptDir) {
        if (srcFile == null) return false;
        String name = srcFile.getName();
        int dot = name.lastIndexOf('.');
        String stem = (dot > 0 ? name.substring(0, dot) : name).toLowerCase(Locale.ROOT);
        if (stem.isEmpty()) return false;
        long minBytes = Math.max(1024L * 1024L, Math.min(16L * 1024L * 1024L, srcFile.length() / 16L));
        File[] searchDirs = new File[] { srcFile.getParentFile(), ronaCkptDir };
        for (File dir : searchDirs) {
            if (dir == null || !dir.isDirectory()) continue;
            File[] siblings = dir.listFiles();
            if (siblings == null) continue;
            for (File sib : siblings) {
                if (!sib.isFile()) continue;
                String sLower = sib.getName().toLowerCase(Locale.ROOT);
                if (!sLower.endsWith(".gguf")) continue;
                if (sLower.startsWith(stem + "-") && validateConvertedGgufFile(sib, minBytes)) {
                    return true;
                }
            }
        }
        return false;
    }

    @PluginMethod
    public void inspectVaultStorage(PluginCall call) {
        final JSArray rawRefs = call.getArray("referencedPaths");
        IO_EXECUTOR.execute(() -> {
            try {
                final Context ctx = getContext();
                final Set<String> refLower = new HashSet<>();
                if (rawRefs != null) {
                    for (int i = 0; i < rawRefs.length(); i++) {
                        String raw = safeTrimStr(rawRefs.optString(i, ""));
                        if (raw.isEmpty()) continue;
                        refLower.add(raw.toLowerCase(Locale.ROOT));
                        if (!raw.startsWith("content://")) {
                            File rf = new File(raw);
                            if (rf.exists()) {
                                refLower.add(canonicalPathOrAbs(rf).toLowerCase(Locale.ROOT));
                            }
                        }
                    }
                }

                final String activeDlTargetLower = (dlActive && dlTargetPath != null)
                    ? dlTargetPath.trim().toLowerCase(Locale.ROOT)
                    : "";
                final String activeDlPartLower = !activeDlTargetLower.isEmpty()
                    ? (activeDlTargetLower + ".part")
                    : "";

                File llmDir = getKoraVaultLlmModelsDir(ctx);
                File legacyLlmDir = getLegacyKoraVaultLlmModelsDir(ctx);
                File sdDir = getKoraVaultSdModelsDir(ctx);
                File legacySdDir = getLegacyKoraVaultSdModelsDir(ctx);
                File ronaCkptDir = sdDir != null ? new File(sdDir, "checkpoints") : null;

                Set<String> seenCanon = new HashSet<>();
                long llmBytes = 0L;
                long sdBytes = 0L;
                long junkBytes = 0L;
                JSArray junkArr = new JSArray();
                JSArray llmArr = new JSArray();

                File legacyFastDir = ctx != null ? new File(ctx.getFilesDir(), "models_fast") : null;
                File[] llmRoots = new File[] { llmDir, legacyLlmDir, legacyFastDir };
                for (File root : llmRoots) {
                    if (root == null || !root.isDirectory()) continue;
                    File[] files = root.listFiles();
                    if (files == null) continue;
                    for (File f : files) {
                        if (!f.isFile()) continue;
                        String name = f.getName();
                        if (".nomedia".equalsIgnoreCase(name)) continue;
                        String canon = canonicalPathOrAbs(f);
                        if (!seenCanon.add(canon)) continue;
                        long len = Math.max(0L, f.length());
                        llmBytes += len;

                        String absLower = f.getAbsolutePath().toLowerCase(Locale.ROOT);
                        String canonLower = canon.toLowerCase(Locale.ROOT);
                        if (!activeDlTargetLower.isEmpty()
                            && (absLower.equals(activeDlTargetLower)
                                || canonLower.equals(activeDlTargetLower)
                                || absLower.equals(activeDlPartLower)
                                || canonLower.equals(activeDlPartLower))) {
                            continue;
                        }

                        if (isVaultTempJunkFileName(name)) {
                            junkBytes += len;
                            JSObject jObj = new JSObject();
                            jObj.put("path", f.getAbsolutePath());
                            jObj.put("name", name);
                            jObj.put("sizeBytes", len);
                            jObj.put("reason", "temp_part");
                            junkArr.put(jObj);
                        } else if (!name.startsWith(".")) {
                            JSObject lObj = new JSObject();
                            lObj.put("path", f.getAbsolutePath());
                            lObj.put("name", name);
                            lObj.put("sizeBytes", len);
                            llmArr.put(lObj);
                            if (!refLower.contains(absLower) && !refLower.contains(canonLower)) {
                                junkBytes += len;
                                JSObject jObj = new JSObject();
                                jObj.put("path", f.getAbsolutePath());
                                jObj.put("name", name);
                                jObj.put("sizeBytes", len);
                                jObj.put("reason", "orphan");
                                junkArr.put(jObj);
                            }
                        }
                    }
                }

                File[] sdRoots = new File[] { sdDir, legacySdDir };
                String[] sdCats = new String[] { "checkpoints", "loras", "vae", "encoders", "upscalers" };
                for (File root : sdRoots) {
                    if (root == null || !root.isDirectory()) continue;
                    for (String cat : sdCats) {
                        File sub = new File(root, cat);
                        if (!sub.isDirectory()) continue;
                        File[] files = sub.listFiles();
                        if (files == null) continue;
                        for (File f : files) {
                            if (!f.isFile()) continue;
                            String name = f.getName();
                            if (".nomedia".equalsIgnoreCase(name)) continue;
                            String canon = canonicalPathOrAbs(f);
                            if (!seenCanon.add(canon)) continue;
                            long len = Math.max(0L, f.length());
                            sdBytes += len;

                            String absLower = f.getAbsolutePath().toLowerCase(Locale.ROOT);
                            String canonLower = canon.toLowerCase(Locale.ROOT);
                            if (!activeDlTargetLower.isEmpty()
                                && (absLower.equals(activeDlTargetLower)
                                    || canonLower.equals(activeDlTargetLower)
                                    || absLower.equals(activeDlPartLower)
                                    || canonLower.equals(activeDlPartLower))) {
                                continue;
                            }

                            if (isVaultTempJunkFileName(name)) {
                                junkBytes += len;
                                JSObject jObj = new JSObject();
                                jObj.put("path", f.getAbsolutePath());
                                jObj.put("name", name);
                                jObj.put("sizeBytes", len);
                                jObj.put("reason", "temp_part");
                                junkArr.put(jObj);
                            } else if ("checkpoints".equals(cat) && !name.startsWith(".")) {
                                boolean isReferenced = refLower.contains(absLower) || refLower.contains(canonLower);
                                if (!isReferenced) {
                                    String reason = (isConvertibleSourceModelPath(name)
                                        && hasMatchingValidConvertedGguf(f, ronaCkptDir))
                                        ? "unconverted_original"
                                        : "orphan";
                                    junkBytes += len;
                                    JSObject jObj = new JSObject();
                                    jObj.put("path", f.getAbsolutePath());
                                    jObj.put("name", name);
                                    jObj.put("sizeBytes", len);
                                    jObj.put("reason", reason);
                                    junkArr.put(jObj);
                                }
                            }
                        }
                    }
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("totalVaultBytes", llmBytes + sdBytes);
                ret.put("llmVaultBytes", llmBytes);
                ret.put("sdVaultBytes", sdBytes);
                ret.put("junkTotalBytes", junkBytes);
                ret.put("junkFiles", junkArr);
                ret.put("llmFiles", llmArr);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("보관함 저장공간 검사 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void cleanupVaultJunk(PluginCall call) {
        final JSArray rawPaths = call.getArray("paths");
        IO_EXECUTOR.execute(() -> {
            synchronized (engineSwitchLock) {
                try {
                    final Context ctx = getContext();
                    final File[] allowedRoots = new File[] {
                        getKoraVaultLlmModelsDir(ctx),
                        getLegacyKoraVaultLlmModelsDir(ctx),
                        getKoraVaultSdModelsDir(ctx),
                        getLegacyKoraVaultSdModelsDir(ctx),
                        ctx != null ? new File(ctx.getFilesDir(), "models_fast") : null,
                    };

                    Set<String> protectedLower = new HashSet<>();
                    String[] activePaths = new String[] {
                        llamaLoadedPath,
                        llamaLoadedMmprojPath,
                        llamaLoadedDraftPath,
                        liteRtRuntime.getLoadedPath(),
                        dlActive ? dlTargetPath : "",
                        dlActive && dlTargetPath != null && !dlTargetPath.isEmpty() ? (dlTargetPath + ".part") : "",
                    };
                    for (String ap : activePaths) {
                        if (ap != null && !ap.trim().isEmpty()) {
                            protectedLower.add(ap.trim().toLowerCase(Locale.ROOT));
                        }
                    }
                    final boolean sdAlive = sdProcess != null && sdProcess.isAlive();
                    final String sdSig = sdLoadedSignature != null ? sdLoadedSignature.toLowerCase(Locale.ROOT) : "";

                    int deletedCount = 0;
                    long freedBytes = 0L;
                    if (rawPaths != null) {
                        for (int i = 0; i < rawPaths.length(); i++) {
                            String p = safeTrimStr(rawPaths.optString(i, ""));
                            if (p.isEmpty()) continue;
                            File f = resolveLocalModelDeleteTarget(ctx, p, "");
                            if (f == null || !f.isFile() || ".nomedia".equalsIgnoreCase(f.getName())) continue;
                            boolean inVault = false;
                            for (File root : allowedRoots) {
                                if (root != null && isWithinDirectory(f, root)) {
                                    inVault = true;
                                    break;
                                }
                            }
                            if (!inVault) continue;
                            String absLower = f.getAbsolutePath().toLowerCase(Locale.ROOT);
                            String canonLower = canonicalPathOrAbs(f).toLowerCase(Locale.ROOT);
                            if (protectedLower.contains(absLower) || protectedLower.contains(canonLower)) {
                                continue;
                            }
                            if (sdAlive && (sdSig.contains(absLower) || sdSig.contains(canonLower))) {
                                continue;
                            }
                            long len = Math.max(0L, f.length());
                            if (f.delete()) {
                                deletedCount++;
                                freedBytes += len;
                            }
                        }
                    }

                    cleanupEmptyFastModelsDir(ctx);

                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("deletedCount", deletedCount);
                    ret.put("freedBytes", freedBytes);
                    ret.put("freedMB", Math.round((freedBytes / 1048576.0) * 10.0) / 10.0);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.reject("불필요한 보관함 파일 정리 실패: " + e.getMessage());
                }
            }
        });
    }

    @PluginMethod
    public void pickModelFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickModelFile");
    }

    @ActivityCallback
    private void handlePickModelFile(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("파일 선택이 취소되었습니다.");
            return;
        }
        Uri uri = result.getData().getData();
        if (uri == null) {
            call.reject("선택된 파일 URI가 비어 있습니다.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            try {
                try {
                    getContext().getContentResolver().takePersistableUriPermission(
                        uri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION
                    );
                } catch (Throwable ignored) {
                    // Persistable permission optional
                }

                String displayName = queryDisplayName(getContext(), uri);
                long displaySize = queryDisplaySize(getContext(), uri);
                String lowerDisplay = displayName != null ? displayName.toLowerCase(Locale.ROOT) : "";
                final boolean strictModelExt = safeBool(call, "strictModelExt", false);
                final boolean ggufOnly = safeBool(call, "ggufOnly", false);
                if (lowerDisplay.endsWith(".safetensors") || lowerDisplay.endsWith(".ckpt")) {
                    call.reject("로컬 모델 관리는 온디바이스 모델(.gguf, .litertlm, .task, .tflite, .onnx) 전용입니다. 이미지 디퓨전 모델은 SD 스튜디오 또는 ComfyUI에서 관리해 주세요.");
                    return;
                }
                if (ggufOnly) {
                    if (!lowerDisplay.endsWith(".gguf")) {
                        call.reject("드래프트 모델은 .gguf 파일만 등록할 수 있습니다.");
                        return;
                    }
                    if (isMmprojFileName(lowerDisplay)) {
                        call.reject("비전 프로젝터(mmproj) 파일은 드래프트 모델로 등록할 수 없습니다.");
                        return;
                    }
                    if (isImageDiffusionGgufName(lowerDisplay)) {
                        call.reject("이미지 생성/인코더용 GGUF 파일은 드래프트 모델로 등록할 수 없습니다.");
                        return;
                    }
                }
                if (strictModelExt) {
                    boolean validSlotExt =
                        lowerDisplay.endsWith(".task") ||
                        lowerDisplay.endsWith(".tflite") ||
                        lowerDisplay.endsWith(".litertlm") ||
                        lowerDisplay.endsWith(".gguf") ||
                        lowerDisplay.endsWith(".onnx");
                    if (!validSlotExt) {
                        call.reject("지원하는 온디바이스 모델 파일(.task, .tflite, .litertlm, .gguf, .onnx)을 선택해 주세요.");
                        return;
                    }
                }

                Context ctx = getContext();
                File targetDir = getKoraVaultLlmModelsDir(ctx);
                if (targetDir == null) {
                    File fallbackBase = ctx.getExternalFilesDir(null) != null ? ctx.getExternalFilesDir(null) : ctx.getFilesDir();
                    targetDir = new File(new File(fallbackBase, RonaVaultContract.RONA_VAULT_DIR), RonaVaultContract.KORA_VAULT_LLM_MODELS_SUBDIR);
                }
                if (!targetDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    targetDir.mkdirs();
                }
                ensureNoMediaFile(getKoraVaultRoot(ctx), false);
                ensureNoMediaFile(targetDir, false);

                File legacyLlmVaultDir = getLegacyKoraVaultLlmModelsDir(ctx);
                String directPath = resolveRealPathFromUri(ctx, uri, displayName);
                if (directPath != null) {
                    File directFile = new File(directPath);
                    if (directFile.exists() && directFile.canRead() && (
                        isWithinDirectory(directFile, targetDir)
                        || (legacyLlmVaultDir != null && isWithinDirectory(directFile, legacyLlmVaultDir))
                    )) {
                        JSObject ret = new JSObject();
                        ret.put("path", directFile.getAbsolutePath());
                        ret.put("name", directFile.getName());
                        ret.put("sizeBytes", directFile.length());
                        ret.put("copied", false);
                        ret.put("inVault", true);
                        call.resolve(ret);
                        return;
                    }
                }

                // Isolate all imported LLM / LiteRT / mmproj models inside private rona_vault/llm_models (.nomedia)
                // using a 256 KB streaming buffer + atomic .tmp rename (never buffering into Java/JS heap).
                final String safeName = sanitizeVaultModelFileName(
                    displayName,
                    "model_" + System.currentTimeMillis() + ".gguf"
                );
                File outFile = new File(targetDir, safeName);
                File tmpFile = new File(targetDir, safeName + ".tmp." + System.currentTimeMillis());
                try {
                    try (
                        InputStream in = ctx.getContentResolver().openInputStream(uri);
                        FileOutputStream out = new FileOutputStream(tmpFile)
                    ) {
                        if (in == null) {
                            call.reject("파일 스트림을 열 수 없습니다. 파일 접근 권한을 확인해 주세요.");
                            return;
                        }
                        byte[] buf = new byte[256 * 1024];
                        int read;
                        while ((read = in.read(buf)) != -1) {
                            out.write(buf, 0, read);
                        }
                        out.flush();
                    }
                    if (outFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        outFile.delete();
                    }
                    if (!tmpFile.renameTo(outFile)) {
                        try (
                            FileInputStream fis = new FileInputStream(tmpFile);
                            FileOutputStream fos = new FileOutputStream(outFile)
                        ) {
                            byte[] buf = new byte[256 * 1024];
                            int read;
                            while ((read = fis.read(buf)) != -1) {
                                fos.write(buf, 0, read);
                            }
                            fos.flush();
                        }
                        //noinspection ResultOfMethodCallIgnored
                        tmpFile.delete();
                    }
                } catch (Exception copyErr) {
                    if (tmpFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        tmpFile.delete();
                    }
                    throw copyErr;
                }

                JSObject ret = new JSObject();
                ret.put("path", outFile.getAbsolutePath());
                ret.put("name", safeName);
                ret.put("sizeBytes", outFile.length() > 0 ? outFile.length() : displaySize);
                ret.put("copied", true);
                ret.put("inVault", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("파일 앱 내부 보관함 가져오기 실패: " + e.getMessage());
            }
        });
    }

    private static boolean isAllowedLocalModelExtension(String name) {
        if (name == null) return false;
        String lower = name.toLowerCase(Locale.ROOT);
        return lower.endsWith(".gguf")
            || lower.endsWith(".litertlm")
            || lower.endsWith(".task")
            || lower.endsWith(".tflite")
            || lower.endsWith(".onnx")
            || lower.endsWith(".part");
    }

    private long deleteModelFileByNameRecursive(File dir, String targetNameLower, int depth) {
        if (dir == null || !dir.exists() || !dir.isDirectory() || depth > 5) return 0L;
        File sdVaultDir = getKoraVaultSdModelsDir(getContext());
        if (sdVaultDir != null && isWithinDirectory(dir, sdVaultDir)) return 0L;
        File legacySdVaultDir = getLegacyKoraVaultSdModelsDir(getContext());
        if (legacySdVaultDir != null && isWithinDirectory(dir, legacySdVaultDir)) return 0L;
        File[] children = dir.listFiles();
        if (children == null) return 0L;
        long freed = 0L;
        for (File child : children) {
            if (child.isDirectory()) {
                freed += deleteModelFileByNameRecursive(child, targetNameLower, depth + 1);
            } else if (child.isFile() && isAllowedLocalModelExtension(child.getName())) {
                String n = child.getName().toLowerCase(Locale.ROOT);
                if (n.equals(targetNameLower) || n.equals(targetNameLower + ".part")) {
                    long len = child.length();
                    if (child.delete()) {
                        freed += Math.max(0L, len);
                    }
                }
            }
        }
        return freed;
    }

    private File getLegacyFastModelsDir(Context ctx) {
        if (ctx == null) return null;
        File filesDir = ctx.getFilesDir();
        return filesDir != null ? new File(filesDir, "models_fast") : null;
    }

    private File resolveLocalModelDeleteTarget(Context ctx, String rawPath, String fallbackName) {
        if (rawPath == null) return null;
        String trimmed = rawPath.trim();
        if (trimmed.isEmpty() || trimmed.startsWith("content://")) return null;
        if (trimmed.startsWith("file://")) {
            try {
                String uriPath = Uri.parse(trimmed).getPath();
                if (uriPath != null && !uriPath.trim().isEmpty()) {
                    trimmed = uriPath.trim();
                } else {
                    trimmed = trimmed.substring("file://".length());
                }
            } catch (Exception ignored) {
                trimmed = trimmed.substring("file://".length());
            }
        }
        String normalized = trimmed.replace('\\', '/');
        File fastDir = getLegacyFastModelsDir(ctx);

        // Explicitly resolve relative or virtual models_fast/... paths into context.getFilesDir()/models_fast/
        String relNoLead = normalized;
        while (relNoLead.startsWith("./")) {
            relNoLead = relNoLead.substring(2);
        }
        String relNoSlash = relNoLead.startsWith("/") ? relNoLead.substring(1) : relNoLead;
        if (fastDir != null && (relNoSlash.startsWith("models_fast/") || relNoSlash.equals("models_fast"))) {
            String sub = relNoSlash.length() > "models_fast/".length()
                ? relNoSlash.substring("models_fast/".length())
                : "";
            if (!sub.isEmpty()) {
                return new File(fastDir, sub);
            }
        }

        if (!normalized.startsWith("/")) {
            if (ctx != null && ctx.getFilesDir() != null) {
                File inFilesDir = new File(ctx.getFilesDir(), relNoLead);
                if (inFilesDir.exists()) return inFilesDir;
            }
            File vaultLlmDir = getKoraVaultLlmModelsDir(ctx);
            if (vaultLlmDir != null) {
                File inVaultLlm = new File(vaultLlmDir, relNoLead);
                if (inVaultLlm.exists()) return inVaultLlm;
            }
            if (fastDir != null && !relNoLead.contains("/")) {
                File inFast = new File(fastDir, relNoLead);
                if (inFast.exists()) return inFast;
            }
            return ctx != null && ctx.getFilesDir() != null
                ? new File(ctx.getFilesDir(), relNoLead)
                : new File(trimmed);
        }

        File direct = new File(trimmed);
        if (direct.exists()) return direct;

        // Handle /data/data/<pkg>/files/models_fast/... or stale prefix pointing into models_fast/
        int fastIdx = normalized.toLowerCase(Locale.ROOT).indexOf("/models_fast/");
        if (fastDir != null && fastIdx >= 0) {
            String tail = normalized.substring(fastIdx + "/models_fast/".length());
            if (!tail.isEmpty()) {
                File remapped = new File(fastDir, tail);
                if (remapped.exists()) return remapped;
                String leaf = new File(tail).getName();
                if (!leaf.isEmpty()) {
                    File byLeaf = new File(fastDir, leaf);
                    if (byLeaf.exists()) return byLeaf;
                }
                return remapped;
            }
        }

        if (fastDir != null && fallbackName != null && !fallbackName.trim().isEmpty()) {
            File byFallback = new File(fastDir, new File(fallbackName.trim()).getName());
            if (byFallback.exists()) return byFallback;
        }
        return direct;
    }

    private long deleteFastModelMatchingName(File fastDir, String targetNameLower) {
        if (fastDir == null || !fastDir.isDirectory() || targetNameLower == null || targetNameLower.isEmpty()) {
            return 0L;
        }
        File[] children = fastDir.listFiles();
        if (children == null) return 0L;
        long freed = 0L;
        for (File child : children) {
            if (child == null) continue;
            if (child.isDirectory()) {
                freed += deleteFastModelMatchingName(child, targetNameLower);
            } else if (child.isFile() && isAllowedLocalModelExtension(child.getName())) {
                String n = child.getName().toLowerCase(Locale.ROOT);
                if (n.equals(targetNameLower)
                        || n.equals(targetNameLower + ".part")
                        || n.equals(targetNameLower + ".tmp")) {
                    long len = child.length();
                    if (child.delete()) {
                        freed += Math.max(0L, len);
                    }
                }
            }
        }
        return freed;
    }

    private boolean cleanupEmptyFastModelsDir(Context ctx) {
        File fastDir = getLegacyFastModelsDir(ctx);
        if (fastDir == null || !fastDir.exists() || !fastDir.isDirectory()) return false;
        File[] children = fastDir.listFiles();
        if (children == null) return false;
        boolean hasRealEntry = false;
        for (File child : children) {
            if (child == null) continue;
            if (child.isDirectory()) {
                File[] sub = child.listFiles();
                if (sub == null || sub.length == 0) {
                    //noinspection ResultOfMethodCallIgnored
                    child.delete();
                } else {
                    hasRealEntry = true;
                }
            } else if (!".nomedia".equalsIgnoreCase(child.getName())) {
                hasRealEntry = true;
            }
        }
        if (hasRealEntry) return false;
        File[] rem = fastDir.listFiles();
        if (rem != null) {
            for (File child : rem) {
                if (child != null && ".nomedia".equalsIgnoreCase(child.getName())) {
                    //noinspection ResultOfMethodCallIgnored
                    child.delete();
                }
            }
        }
        return fastDir.delete();
    }

    @PluginMethod
    public void deleteLocalModelFile(PluginCall call) {
        String rawPath = call.getString("filePath", "");
        String rawName = call.getString("fileName", "");
        final String filePath = rawPath != null ? rawPath.trim() : "";
        final String fileName = rawName != null ? rawName.trim() : "";

        IO_EXECUTOR.execute(() -> {
            synchronized (engineSwitchLock) {
                try {
                    Context ctx = getContext();
                    String resolvedPath = filePath;
                    if (resolvedPath.startsWith("content://")) {
                        Uri contentUri = Uri.parse(resolvedPath);
                        String direct = resolveRealPathFromUri(ctx, contentUri, queryDisplayName(ctx, contentUri));
                        if (direct != null) {
                            resolvedPath = direct;
                        }
                    }

                    File targetFile = resolveLocalModelDeleteTarget(ctx, resolvedPath, fileName);
                    if (targetFile != null) {
                        resolvedPath = targetFile.getAbsolutePath();
                    }
                    String targetLeafName = targetFile != null ? targetFile.getName() : "";
                    String rawNameLeaf = !fileName.isEmpty() ? new File(fileName).getName() : "";
                    String effectiveName = !rawNameLeaf.isEmpty() && isAllowedLocalModelExtension(rawNameLeaf)
                        ? rawNameLeaf
                        : (!targetLeafName.isEmpty() ? targetLeafName : rawNameLeaf);

                    // Unload active engine first if deleting the currently loaded model file
                    String targetCanon = targetFile != null ? canonicalPathOrAbs(targetFile) : "";
                    if ((!resolvedPath.isEmpty() && (resolvedPath.equals(llamaLoadedPath)
                            || resolvedPath.equals(llamaLoadedMmprojPath)
                            || resolvedPath.equals(llamaLoadedDraftPath)
                            || resolvedPath.equals(liteRtRuntime.getLoadedPath())))
                        || (!targetCanon.isEmpty() && (targetCanon.equals(llamaLoadedPath)
                            || targetCanon.equals(llamaLoadedMmprojPath)
                            || targetCanon.equals(llamaLoadedDraftPath)
                            || targetCanon.equals(liteRtRuntime.getLoadedPath())))
                        || (!effectiveName.isEmpty() && (effectiveName.equalsIgnoreCase(llamaLoadedModel)
                            || effectiveName.equalsIgnoreCase(liteRtRuntime.getLoadedModel())))) {
                        ensureAllLocalEnginesUnloadedInternal("deleteLocalModelFile");
                    }

                    File fastModelsDir = getLegacyFastModelsDir(ctx);
                    File vaultLlmDir = getKoraVaultLlmModelsDir(ctx);
                    File legacyVaultLlmDir = getLegacyKoraVaultLlmModelsDir(ctx);
                    List<File> allowedModelRoots = new ArrayList<>();
                    if (fastModelsDir != null) allowedModelRoots.add(fastModelsDir);
                    if (ctx.getFilesDir() != null) allowedModelRoots.add(ctx.getFilesDir());
                    if (vaultLlmDir != null) allowedModelRoots.add(vaultLlmDir);
                    if (legacyVaultLlmDir != null) allowedModelRoots.add(legacyVaultLlmDir);
                    File appExt = ctx.getExternalFilesDir(null);
                    if (appExt != null) allowedModelRoots.add(appExt);
                    File extRoot = Environment.getExternalStorageDirectory();
                    if (extRoot != null) {
                        allowedModelRoots.add(new File(extRoot, "Download"));
                        allowedModelRoots.add(new File(extRoot, "Documents"));
                        allowedModelRoots.add(new File(extRoot, "RonaAI"));
                        allowedModelRoots.add(new File(extRoot, "KoraStudio"));
                        allowedModelRoots.add(new File(extRoot, "Models"));
                        allowedModelRoots.add(new File(extRoot, "models"));
                    }

                    long deletedBytes = 0L;
                    boolean deletedAny = false;
                    boolean alreadyMissing = false;

                    File sdVaultRoot = getKoraVaultSdModelsDir(ctx);
                    File legacySdVaultRoot = getLegacyKoraVaultSdModelsDir(ctx);
                    boolean targetInFastDir = targetFile != null && fastModelsDir != null
                        && isWithinDirectory(targetFile, fastModelsDir);
                    boolean targetInAllowedRoots = targetFile != null && (targetInFastDir
                        || isWithinAllowedGalleryRoots(targetFile, allowedModelRoots));
                    if (targetFile != null
                            && (sdVaultRoot == null || !isWithinDirectory(targetFile, sdVaultRoot))
                            && (legacySdVaultRoot == null || !isWithinDirectory(targetFile, legacySdVaultRoot))
                            && targetFile.isFile()
                            && isAllowedLocalModelExtension(targetFile.getName())
                            && targetInAllowedRoots) {
                        long len = targetFile.length();
                        if (targetFile.delete()) {
                            deletedBytes += Math.max(0L, len);
                            deletedAny = true;
                        }
                        for (String suffix : new String[] { ".part", ".tmp" }) {
                            File sibling = new File(targetFile.getAbsolutePath() + suffix);
                            if (sibling.isFile()) {
                                long sLen = sibling.length();
                                if (sibling.delete()) {
                                    deletedBytes += Math.max(0L, sLen);
                                    deletedAny = true;
                                }
                            }
                        }
                    }

                    if (!deletedAny && !effectiveName.isEmpty() && isAllowedLocalModelExtension(effectiveName)) {
                        String targetNameLower = effectiveName.toLowerCase(Locale.ROOT);
                        if (fastModelsDir != null && fastModelsDir.isDirectory()) {
                            long fb = deleteFastModelMatchingName(fastModelsDir, targetNameLower);
                            if (fb > 0L) {
                                deletedBytes += fb;
                                deletedAny = true;
                            }
                        }
                        if (!deletedAny) {
                            List<File> internalRoots = new ArrayList<>();
                            if (fastModelsDir != null) internalRoots.add(fastModelsDir);
                            if (ctx.getFilesDir() != null) internalRoots.add(ctx.getFilesDir());
                            if (vaultLlmDir != null) internalRoots.add(vaultLlmDir);
                            if (legacyVaultLlmDir != null) internalRoots.add(legacyVaultLlmDir);
                            if (appExt != null) internalRoots.add(appExt);
                            if (extRoot != null) {
                                internalRoots.add(new File(extRoot, "Download/RonaAI"));
                                internalRoots.add(new File(extRoot, "RonaAI"));
                                internalRoots.add(new File(extRoot, "Download/KoraModels"));
                                internalRoots.add(new File(extRoot, "Download/KoraStudio"));
                                internalRoots.add(new File(extRoot, "KoraStudio"));
                            }
                            for (File r : internalRoots) {
                                long b = deleteModelFileByNameRecursive(r, targetNameLower, 0);
                                if (b > 0L) {
                                    deletedBytes += b;
                                    deletedAny = true;
                                }
                            }
                        }
                    }

                    // If the target was inside app-owned filesDir/models_fast/ and is already absent on disk
                    // (e.g. previously cleaned up or relocated), allow UI to purge the stale entry cleanly.
                    if (!deletedAny && targetInFastDir && targetFile != null && !targetFile.exists()) {
                        alreadyMissing = true;
                        deletedAny = true;
                    }

                    boolean cleanedEmptyFastDir = cleanupEmptyFastModelsDir(ctx);

                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("deleted", deletedAny || deletedBytes > 0L);
                    ret.put("alreadyMissing", alreadyMissing);
                    ret.put("cleanedEmptyFastDir", cleanedEmptyFastDir);
                    ret.put("deletedBytes", deletedBytes);
                    ret.put("freedMB", Math.round((deletedBytes / 1048576.0) * 10.0) / 10.0);
                    ret.put("path", resolvedPath);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.reject("모델 파일 삭제 실패: " + e.getMessage());
                }
            }
        });
    }

    private String queryDisplayName(Context ctx, Uri uri) {
        try (Cursor cursor = ctx.getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) return cursor.getString(idx);
            }
        } catch (Exception ignored) {
            // ignore
        }
        String last = uri.getLastPathSegment();
        if (last != null && last.contains("/")) {
            last = last.substring(last.lastIndexOf('/') + 1);
        }
        return last;
    }

    private long queryDisplaySize(Context ctx, Uri uri) {
        try (Cursor cursor = ctx.getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (idx >= 0 && !cursor.isNull(idx)) return cursor.getLong(idx);
            }
        } catch (Exception ignored) {
            // ignore
        }
        return 0L;
    }

    private String normalizeResolvedFsPath(String rawPath) {
        if (rawPath == null || rawPath.isEmpty()) return null;
        String p = rawPath.trim();
        if (p.startsWith("/mnt/user/0/primary/")) {
            p = "/storage/emulated/0/" + p.substring("/mnt/user/0/primary/".length());
        } else if (p.startsWith("/mnt/pass_through/0/emulated/0/")) {
            p = "/storage/emulated/0/" + p.substring("/mnt/pass_through/0/emulated/0/".length());
        } else if (p.startsWith("/data/media/0/")) {
            p = "/storage/emulated/0/" + p.substring("/data/media/0/".length());
        }
        File f = new File(p);
        if (f.exists() && f.isFile() && f.canRead()) {
            try {
                return f.getCanonicalPath();
            } catch (Exception ignored) {
                return f.getAbsolutePath();
            }
        }
        return null;
    }

    private String resolveRealPathFromUri(Context ctx, Uri uri, String displayName) {
        if ("file".equalsIgnoreCase(uri.getScheme())) {
            String normalized = normalizeResolvedFsPath(uri.getPath());
            return normalized != null ? normalized : uri.getPath();
        }

        // 1) Zero-copy kernel FD symlink resolution (/proc/self/fd/<fd> -> real storage path)
        // Resolves SAF content:// URIs (Samsung My Files, Google Files, Downloads msf:) without copying bytes!
        try (ParcelFileDescriptor pfd = ctx.getContentResolver().openFileDescriptor(uri, "r")) {
            if (pfd != null) {
                String fdLink = Os.readlink("/proc/self/fd/" + pfd.getFd());
                if (fdLink != null && fdLink.startsWith("/") && !fdLink.startsWith("/proc/")) {
                    String normalized = normalizeResolvedFsPath(fdLink);
                    if (normalized != null) {
                        return normalized;
                    }
                }
            }
        } catch (Throwable ignored) {
            // Fall through to DocumentsContract / MediaStore resolution
        }

        // 2) Standard DocumentsContract URI mapping
        if (DocumentsContract.isDocumentUri(ctx, uri)) {
            String authority = uri.getAuthority();
            String docId = DocumentsContract.getDocumentId(uri);
            if ("com.android.externalstorage.documents".equals(authority) && docId != null) {
                String[] parts = docId.split(":", 2);
                if (parts.length == 2) {
                    if ("primary".equalsIgnoreCase(parts[0])) {
                        String cand = normalizeResolvedFsPath(Environment.getExternalStorageDirectory() + "/" + parts[1]);
                        if (cand != null) return cand;
                    }
                    String sdCand = normalizeResolvedFsPath("/storage/" + parts[0] + "/" + parts[1]);
                    if (sdCand != null) return sdCand;
                }
            } else if ("com.android.providers.downloads.documents".equals(authority) && docId != null) {
                if (docId.startsWith("raw:")) {
                    String cand = normalizeResolvedFsPath(docId.substring(4));
                    if (cand != null) return cand;
                }
                if (docId.startsWith("msf:") || docId.startsWith("msd:")) {
                    String mediaId = docId.substring(4);
                    try (Cursor c = ctx.getContentResolver().query(
                        MediaStore.Files.getContentUri("external"),
                        new String[]{ MediaStore.MediaColumns.DATA },
                        MediaStore.MediaColumns._ID + "=?",
                        new String[]{ mediaId },
                        null
                    )) {
                        if (c != null && c.moveToFirst()) {
                            String dataPath = c.getString(0);
                            String cand = normalizeResolvedFsPath(dataPath);
                            if (cand != null) return cand;
                        }
                    } catch (Throwable ignored) {
                        // Ignore MediaStore fallback failure
                    }
                }
                if (displayName != null && !displayName.isEmpty()) {
                    String cand = normalizeResolvedFsPath(
                        new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), displayName).getAbsolutePath()
                    );
                    if (cand != null) return cand;
                }
            }
        }

        // 3) Direct _data column query fallback
        try (Cursor c = ctx.getContentResolver().query(uri, new String[]{ MediaStore.MediaColumns.DATA }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String cand = normalizeResolvedFsPath(c.getString(0));
                if (cand != null) return cand;
            }
        } catch (Throwable ignored) {
            // Ignore
        }

        // 4) Common LLM model directories fallback by filename
        if (displayName != null && !displayName.isEmpty()) {
            File[] commonDirs = new File[] {
                getKoraVaultLlmModelsDir(ctx),
                getLegacyKoraVaultLlmModelsDir(ctx),
                new File(Environment.getExternalStorageDirectory(), "Download/KoraModels"),
                new File(Environment.getExternalStorageDirectory(), "Download/RonaAI"),
                new File(Environment.getExternalStorageDirectory(), "Download"),
                new File(Environment.getExternalStorageDirectory(), "Download/KoraStudio"),
                new File(Environment.getExternalStorageDirectory(), "Download/KoraStudio/Models"),
                new File(Environment.getExternalStorageDirectory(), "RonaAI"),
                new File(Environment.getExternalStorageDirectory(), "KoraStudio"),
                new File(Environment.getExternalStorageDirectory(), "Models"),
                new File(Environment.getExternalStorageDirectory(), "Documents"),
            };
            for (File d : commonDirs) {
                if (d == null) continue;
                String cand = normalizeResolvedFsPath(new File(d, displayName).getAbsolutePath());
                if (cand != null) return cand;
            }
        }
        return null;
    }

    // ==================== 1. Embedded llama.cpp Engine (.gguf) ====================

    private int detectPerformanceCoreCount() {
        int availCores = Math.max(2, Runtime.getRuntime().availableProcessors());
        try {
            long[] freqs = new long[availCores];
            long peak = 0L;
            for (int i = 0; i < availCores; i++) {
                File f = new File("/sys/devices/system/cpu/cpu" + i + "/cpufreq/cpuinfo_max_freq");
                if (f.isFile() && f.canRead()) {
                    String s = readFileUtf8(f).trim();
                    if (!s.isEmpty()) {
                        long v = Long.parseLong(s);
                        freqs[i] = v;
                        if (v > peak) peak = v;
                    }
                }
            }
            if (peak > 0L) {
                long threshold = (long) (peak * 0.72);
                int perf = 0;
                for (long v : freqs) {
                    if (v >= threshold) perf++;
                }
                if (perf > 0) {
                    return availCores < 4 ? availCores : Math.max(2, Math.min(6, perf));
                }
            }
        } catch (Throwable ignored) {
            // Fall back to processor-based heuristic
        }
        return availCores < 4 ? availCores : Math.max(2, Math.min(6, availCores / 2));
    }

    private static boolean isMmprojFileName(String lowerName) {
        if (lowerName == null) return false;
        String lower = lowerName.toLowerCase(Locale.ROOT);
        if (!lower.endsWith(".gguf")) return false;
        return lower.contains("mmproj")
            || lower.contains("vision-proj")
            || lower.contains("vision_proj")
            || lower.contains("visual-proj")
            || lower.contains("visual_proj")
            || lower.contains("projector");
    }

    private static boolean isImageDiffusionGgufName(String lowerName) {
        if (lowerName == null) return false;
        String lower = lowerName.toLowerCase(Locale.ROOT);
        return lower.contains("moss-image")
            || lower.contains("moss_image")
            || lower.contains("flux")
            || lower.contains("sdxl")
            || lower.contains("sd3")
            || lower.contains("illustrious")
            || lower.contains("noobai")
            || lower.contains("pony")
            || lower.contains("animagine")
            || lower.contains("chroma")
            || lower.contains("z-image")
            || lower.contains("z_image")
            || lower.contains("qwen-image")
            || lower.contains("qwen_image")
            || lower.contains("stable-diffusion")
            || lower.contains("t5xxl")
            || lower.contains("clip_l")
            || lower.contains("clip_g")
            || lower.contains("vae");
    }

    private static List<String> tokenizeExtraArgs(String raw) {
        List<String> tokens = new ArrayList<>();
        if (raw == null || raw.trim().isEmpty()) return tokens;
        StringBuilder cur = new StringBuilder();
        boolean inSingle = false;
        boolean inDouble = false;
        boolean hasToken = false;
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c == '\0' || c == '\r' || c == '\n') {
                continue;
            }
            if (inSingle) {
                if (c == '\'') {
                    inSingle = false;
                } else {
                    cur.append(c);
                }
                hasToken = true;
                continue;
            }
            if (inDouble) {
                if (c == '"') {
                    inDouble = false;
                } else if (c == '\\' && i + 1 < raw.length()) {
                    char next = raw.charAt(i + 1);
                    if (next == '"' || next == '\\' || next == '$') {
                        cur.append(next);
                        i++;
                    } else {
                        cur.append(c);
                    }
                } else {
                    cur.append(c);
                }
                hasToken = true;
                continue;
            }
            if (Character.isWhitespace(c)) {
                if (hasToken) {
                    tokens.add(cur.toString());
                    cur.setLength(0);
                    hasToken = false;
                }
            } else if (c == '\'') {
                inSingle = true;
                hasToken = true;
            } else if (c == '"') {
                inDouble = true;
                hasToken = true;
            } else if (c == '\\' && i + 1 < raw.length()) {
                char next = raw.charAt(i + 1);
                if (next != '\0' && next != '\r' && next != '\n') {
                    cur.append(next);
                    hasToken = true;
                }
                i++;
            } else {
                cur.append(c);
                hasToken = true;
            }
        }
        if (hasToken) {
            tokens.add(cur.toString());
        }
        return tokens;
    }

    private static List<String> sanitizeLlamaExtraArgs(List<String> rawTokens, List<String> skippedFlagsOut) {
        List<String> out = new ArrayList<>();
        if (rawTokens == null || rawTokens.isEmpty()) return out;
        final String[] protectedFlags = new String[] {
            "--port", "--host", "-m", "--model", "--api-key", "--cors-origins"
        };
        for (int i = 0; i < rawTokens.size(); i++) {
            String tok = rawTokens.get(i);
            if (tok == null || tok.isEmpty()) continue;
            String lower = tok.toLowerCase(Locale.ROOT);
            boolean isProtected = false;
            boolean hasInlineEquals = false;
            for (String pf : protectedFlags) {
                if (lower.equals(pf)) {
                    isProtected = true;
                    break;
                }
                if (lower.startsWith(pf + "=")) {
                    isProtected = true;
                    hasInlineEquals = true;
                    break;
                }
            }
            if (isProtected) {
                if (skippedFlagsOut != null) {
                    skippedFlagsOut.add(tok);
                }
                if (!hasInlineEquals && i + 1 < rawTokens.size()) {
                    String nextTok = rawTokens.get(i + 1);
                    if (nextTok != null && !nextTok.startsWith("-")) {
                        i++;
                    }
                }
                continue;
            }
            out.add(tok);
        }
        return out;
    }

    private static boolean hasCliFlag(List<String> tokens, String... flags) {
        if (tokens == null || tokens.isEmpty() || flags == null) return false;
        for (String tok : tokens) {
            if (tok == null) continue;
            String lower = tok.toLowerCase(Locale.ROOT);
            for (String f : flags) {
                String lf = f.toLowerCase(Locale.ROOT);
                if (lower.equals(lf) || lower.startsWith(lf + "=")) {
                    return true;
                }
            }
        }
        return false;
    }

    @PluginMethod
    public void startLlamaServer(PluginCall call) {
        String modelPath = call.getString("modelPath", "");
        String mmprojPath = call.getString("mmprojPath", "");
        int port = safeInt(call, "port", 8080);
        int contextSize = safeInt(call, "contextSize", 4096);
        int availCores = Math.max(2, Runtime.getRuntime().availableProcessors());
        final int threads = safeInt(call, "threads", 0);
        final int threadsBatch = safeInt(call, "threadsBatch", 0);
        int batchSize = safeInt(call, "batchSize", 512);
        int ubatchSize = safeInt(call, "ubatchSize", 256);
        int nGpuLayers = safeInt(call, "nGpuLayers", -1);
        final int effThreads = Math.max(1, Math.min(availCores, threads <= 0
            ? detectPerformanceCoreCount()
            : threads));
        final int effThreadsBatch = Math.max(1, Math.min(availCores, threadsBatch <= 0
            ? Math.max(effThreads, Math.min(8, availCores))
            : threadsBatch));

        String kvCacheTypeK = call.getString("kvCacheTypeK", "f16");
        String kvCacheTypeV = call.getString("kvCacheTypeV", "f16");
        String flashAttn = call.getString("flashAttn", "off");
        boolean useMmap = safeBool(call, "useMmap", true);
        boolean useMlock = safeBool(call, "useMlock", false);
        boolean contextShift = safeBool(call, "contextShift", true);
        boolean useJinja = safeBool(call, "useJinja", true);
        String chatTemplateMode = call.getString("chatTemplateMode", "auto");
        String customChatTemplate = call.getString("customChatTemplate", "");
        double ropeFreqBase = safeDouble(call, "ropeFreqBase", 0.0);
        double ropeFreqScale = safeDouble(call, "ropeFreqScale", 0.0);
        String accelerator = call.getString("accelerator", "auto");
        boolean maxMemoryMode = safeBool(call, "maxMemoryMode", true);
        int parallelSlots = Math.max(1, Math.min(4, safeInt(call, "parallelSlots", 1)));
        String reasoningFormat = call.getString("reasoningFormat", "deepseek");
        final boolean enableThinking = safeBool(call, "enableThinking", true);
        boolean vulkanSafeMode = safeBool(call, "vulkanSafeMode", true);
        final boolean specNgramEnabled = safeBool(call, "specNgramEnabled", false);
        final String rawDraftModelPath = call.getString("draftModelPath", "");
        final boolean specMtpEnabled = safeBool(call, "specMtpEnabled", false);
        final String rawSpecMtpModelPath = call.getString("specMtpModelPath", "");
        final int specMtpDraftMax = Math.max(1, Math.min(4, safeInt(call, "specMtpDraftMax", 2)));
        final String rawExtraArgs = call.getString("extraArgs", "");
        final String rawMoeMode = call.getString("moeMode", "auto");
        final int rawNCpuMoe = Math.max(0, Math.min(128, safeInt(call, "nCpuMoe", 0)));

        if (modelPath == null || modelPath.trim().isEmpty()) {
            call.reject("실행할 GGUF 모델 파일 경로를 먼저 선택해 주세요.");
            return;
        }
        String resolvedModelPath = modelPath.trim();
        if (resolvedModelPath.startsWith("content://")) {
            Uri contentUri = Uri.parse(resolvedModelPath);
            String direct = resolveRealPathFromUri(getContext(), contentUri, queryDisplayName(getContext(), contentUri));
            if (direct != null) {
                resolvedModelPath = direct;
            }
        }
        File modelFile = new File(resolvedModelPath);
        if (!modelFile.exists() || !modelFile.canRead()) {
            call.reject("모델 파일에 접근할 수 없습니다: " + resolvedModelPath + " (모든 파일 접근 권한을 확인해 주세요)");
            return;
        }
        File mmprojFile = null;
        if (mmprojPath != null && !mmprojPath.trim().isEmpty()) {
            File candidateMmproj = new File(mmprojPath.trim());
            if (!candidateMmproj.exists() || !candidateMmproj.canRead()) {
                call.reject("비전 프로젝터(mmproj) 파일에 접근할 수 없습니다: " + mmprojPath);
                return;
            }
            mmprojFile = candidateMmproj;
        }
        File draftCandidateFile = null;
        boolean draftInvalidFlag = false;
        if (rawDraftModelPath != null && !rawDraftModelPath.trim().isEmpty()) {
            String resolvedDraftPath = rawDraftModelPath.trim();
            if (resolvedDraftPath.startsWith("content://")) {
                Uri draftUri = Uri.parse(resolvedDraftPath);
                String directDraft = resolveRealPathFromUri(getContext(), draftUri, queryDisplayName(getContext(), draftUri));
                if (directDraft != null) {
                    resolvedDraftPath = directDraft;
                }
            }
            File df = new File(resolvedDraftPath);
            String lowerDfName = df.getName().toLowerCase(Locale.ROOT);
            boolean sameAsMain = false;
            try {
                sameAsMain = df.getCanonicalPath().equals(modelFile.getCanonicalPath());
            } catch (Exception ignored) {
                sameAsMain = df.getAbsolutePath().equals(modelFile.getAbsolutePath());
            }
            if (df.exists() && df.canRead()
                    && lowerDfName.endsWith(".gguf")
                    && !isMmprojFileName(lowerDfName)
                    && !isImageDiffusionGgufName(lowerDfName)
                    && !sameAsMain) {
                draftCandidateFile = df;
            } else {
                draftInvalidFlag = true;
            }
        }
        File mtpCandidateFile = null;
        boolean mtpInvalidFlag = false;
        if (rawSpecMtpModelPath != null && !rawSpecMtpModelPath.trim().isEmpty()) {
            String resolvedMtpPath = rawSpecMtpModelPath.trim();
            if (resolvedMtpPath.startsWith("content://")) {
                Uri mtpUri = Uri.parse(resolvedMtpPath);
                String directMtp = resolveRealPathFromUri(getContext(), mtpUri, queryDisplayName(getContext(), mtpUri));
                if (directMtp != null) {
                    resolvedMtpPath = directMtp;
                }
            }
            File mf = new File(resolvedMtpPath);
            String lowerMfName = mf.getName().toLowerCase(Locale.ROOT);
            boolean sameAsMain = false;
            try {
                sameAsMain = mf.getCanonicalPath().equals(modelFile.getCanonicalPath());
            } catch (Exception ignored) {
                sameAsMain = mf.getAbsolutePath().equals(modelFile.getAbsolutePath());
            }
            if (mf.exists() && mf.canRead()
                    && lowerMfName.endsWith(".gguf")
                    && !isMmprojFileName(lowerMfName)
                    && !isImageDiffusionGgufName(lowerMfName)
                    && !sameAsMain) {
                mtpCandidateFile = mf;
            } else {
                mtpInvalidFlag = true;
            }
        }
        final File llamaBin = getNativeBinary("libllama_server.so");
        final boolean hasLlamaBinReady = llamaBin != null && llamaBin.exists() && llamaBin.canExecute();
        if (!hasLlamaBinReady) {
            call.reject("내장 llama.cpp 바이너리(libllama_server.so)가 APK에 포함되어 있지 않습니다.");
            return;
        }

        final File resolvedMmproj = mmprojFile;
        final File resolvedDraftFile = draftCandidateFile;
        final boolean draftPathInvalid = draftInvalidFlag;
        final File resolvedMtpFile = mtpCandidateFile;
        final boolean mtpPathInvalid = mtpInvalidFlag;
        final List<String> skippedProtectedFlags = new ArrayList<>();
        final List<String> sanitizedExtraArgs = sanitizeLlamaExtraArgs(
            tokenizeExtraArgs(rawExtraArgs),
            skippedProtectedFlags
        );

        final long myLoadGen = llamaLoadGeneration.incrementAndGet();
        if (llamaLoadInFlight.get()) {
            forceKillProcessNow(llamaProcess);
        }

        IO_EXECUTOR.execute(() -> {
            synchronized (engineSwitchLock) {
                if (isLlamaLoadCancelled(myLoadGen)) {
                    call.reject("모델 로딩이 취소되었습니다.");
                    return;
                }
                activeLlamaLoadGen = myLoadGen;
                llamaLoadInFlight.set(true);
                try {
                    // Strictly unload ALL competing local engines (LiteRT-LM, previous llama.cpp)
                    // and confirm native memory release BEFORE loading a new GGUF model.
                    ensureAllLocalEnginesUnloadedInternal("startLlamaServer");
                    if (isLlamaLoadCancelled(myLoadGen)) {
                        call.reject("모델 로딩이 취소되었습니다.");
                        return;
                    }

                    List<String> fallbackNotes = new ArrayList<>();

                    probeLlamaCapabilities(llamaBin);

                    // Resolve MTP / Draft / N-gram priority before weight & OOM pressure calculations
                    boolean activeSpecMtp = specMtpEnabled;
                    File activeMtpModelFile = activeSpecMtp ? resolvedMtpFile : null;
                    if (specMtpEnabled && mtpPathInvalid) {
                        fallbackNotes.add("외부 MTP 모델 파일이 유효하지 않아 제외됨");
                    }
                    if (activeSpecMtp && !llamaSupportsMtpSpec) {
                        activeSpecMtp = false;
                        activeMtpModelFile = null;
                        fallbackNotes.add("현재 llama-server 바이너리가 MTP 추측 디코딩을 미지원하여 비활성화됨");
                    } else if (activeSpecMtp && activeMtpModelFile != null && llamaBestDraftModelFlag.isEmpty()) {
                        activeMtpModelFile = null;
                        fallbackNotes.add("현재 llama-server 바이너리가 외부 MTP 모델 경로 옵션을 미지원하여 내장 MTP로 전환됨");
                    }

                    File activeDraftFile = activeSpecMtp ? null : resolvedDraftFile;
                    if (activeSpecMtp && resolvedDraftFile != null) {
                        fallbackNotes.add("MTP 추측 디코딩 우선 적용 (일반 드래프트 모델 생략)");
                    } else if (!activeSpecMtp && draftPathInvalid) {
                        fallbackNotes.add("드래프트 모델 파일이 유효하지 않아 제외됨");
                    }
                    if (activeDraftFile != null && !llamaSupportsDraftModelFlag) {
                        activeDraftFile = null;
                        fallbackNotes.add("현재 llama-server 바이너리가 드래프트(-md)를 미지원하여 비활성화됨");
                    }

                    boolean activeSpecNgram = !activeSpecMtp && specNgramEnabled && activeDraftFile == null;
                    if (activeSpecMtp && specNgramEnabled) {
                        fallbackNotes.add("MTP 추측 디코딩 우선 적용 (N-gram 생략)");
                    } else if (!activeSpecMtp && specNgramEnabled && activeDraftFile != null) {
                        fallbackNotes.add("드래프트 모델(-md) 우선 적용 (N-gram 생략)");
                    } else if (activeSpecNgram && llamaBestNgramSpecType.isEmpty()) {
                        activeSpecNgram = false;
                        fallbackNotes.add("현재 llama-server 바이너리가 N-gram 추측 디코딩을 미지원하여 비활성화됨");
                    }

                    long extraSpecWeightBytes = (activeSpecMtp && activeMtpModelFile != null)
                        ? activeMtpModelFile.length()
                        : (activeDraftFile != null ? activeDraftFile.length() : 0L);
                    long totalWeightBytes = modelFile.length()
                        + (resolvedMmproj != null ? resolvedMmproj.length() : 0L)
                        + extraSpecWeightBytes;
                    if (maxMemoryMode && totalWeightBytes > 2L * 1024L * 1024L * 1024L) {
                        if (Build.VERSION.SDK_INT < 34 || hasSuBinary()) {
                            sweepNonEssentialBackgroundApps();
                        }
                        System.gc();
                    }

                    long availRamBytes = readRealMemoryStats().availBytes;

                    int effCtx = Math.max(512, contextSize);
                    llamaRequestedContextSize = effCtx;
                    int effBatch = Math.max(64, batchSize);
                    int effUbatch = Math.max(32, Math.min(effBatch, ubatchSize));
                    // Always enforce use_mmap=true & use_mlock=false in maxMemoryMode so OS demand-pages weights safely
                    boolean effMmap = maxMemoryMode ? true : useMmap;
                    boolean effMlock = maxMemoryMode ? false : useMlock;
                    String safeK = (kvCacheTypeK != null && VALID_KV_TYPES.contains(kvCacheTypeK.toLowerCase(Locale.ROOT)))
                        ? kvCacheTypeK.toLowerCase(Locale.ROOT)
                        : "f16";
                    String safeV = (kvCacheTypeV != null && VALID_KV_TYPES.contains(kvCacheTypeV.toLowerCase(Locale.ROOT)))
                        ? kvCacheTypeV.toLowerCase(Locale.ROOT)
                        : "f16";
                    String faMode = "off";
                    if ("on".equalsIgnoreCase(flashAttn)) faMode = "on";
                    else if ("auto".equalsIgnoreCase(flashAttn)) faMode = "auto";
                    else if ("off".equalsIgnoreCase(flashAttn)) faMode = "off";
                    // Quantized V cache requires Flash Attention in llama.cpp
                    if (!"f16".equals(safeV) && !"bf16".equals(safeV) && !"f32".equals(safeV) && "off".equals(faMode)) {
                        faMode = "on";
                    }

                    String effAcc = accelerator != null ? accelerator : "auto";
                    String nglArg;
                    if ("cpu".equalsIgnoreCase(effAcc)) {
                        nglArg = "0";
                    } else if (("hexagon".equalsIgnoreCase(effAcc) || "opencl".equalsIgnoreCase(effAcc)) && nGpuLayers < 0) {
                        nglArg = "99";
                    } else if (nGpuLayers < 0) {
                        nglArg = "auto";
                    } else {
                        nglArg = String.valueOf(nGpuLayers);
                    }

                    boolean noMmprojOffload = false;
                    boolean appliedAutoTightFit = false;
                    boolean autoCpuMmapFallback = false;
                    boolean autoCpuMmapNoRepack = false;
                    double weightRamPressure = availRamBytes > 0L
                        ? ((double) totalWeightBytes / (double) availRamBytes)
                        : 0.0;
                    String memoryPressureWarningText = "";

                    // Mobile RAM-aware sizing: keep 1024/512 prompt throughput under headroom and throttle on long ctx or RAM pressure.
                    // Never force q4_0 KV or FA=on silently (causes multilingual token corruption on mobile GGUF).
                    effBatch = Math.min(effBatch, 1024);
                    effUbatch = Math.min(effUbatch, 512);
                    if (effCtx >= 32768) {
                        effBatch = Math.min(effBatch, 512);
                        effUbatch = Math.min(effUbatch, 256);
                    }
                    if (availRamBytes > 0L) {
                        double pressure = weightRamPressure;
                        if (maxMemoryMode && pressure > 0.65) {
                            appliedAutoTightFit = true;
                            effBatch = Math.min(effBatch, 512);
                            effUbatch = Math.min(effUbatch, 256);
                            if (resolvedMmproj != null) {
                                noMmprojOffload = true;
                            }
                        }
                        boolean isGpuOrNpuAcc = "auto".equalsIgnoreCase(effAcc)
                            || "hexagon".equalsIgnoreCase(effAcc)
                            || "vulkan".equalsIgnoreCase(effAcc)
                            || "opencl".equalsIgnoreCase(effAcc);
                        boolean userForcedNgl = nGpuLayers >= 0
                            || hasCliFlag(sanitizedExtraArgs, "-ngl", "--gpu-layers", "--n-gpu-layers");
                        double cpuFallbackThreshold = (vulkanSafeMode
                            && ("auto".equalsIgnoreCase(effAcc)
                                || "vulkan".equalsIgnoreCase(effAcc)
                                || "hexagon".equalsIgnoreCase(effAcc)))
                            ? 0.76
                            : 0.78;
                        if (pressure > cpuFallbackThreshold && isGpuOrNpuAcc && !userForcedNgl) {
                            // Offloading >76-78% of available unified RAM to Hexagon/Vulkan/OpenCL duplicates weights into
                            // non-evictable DMA/ION RAM and triggers Android LMK/OOM kill. Fall back to CPU mmap (-ngl 0)
                            // and inject --no-repack when supported to avoid ARM64 CPU weight repack OOM.
                            String prevAccLabel = effAcc;
                            nglArg = "0";
                            effAcc = "cpu";
                            effMmap = true;
                            effMlock = false;
                            appliedAutoTightFit = true;
                            autoCpuMmapFallback = true;
                            autoCpuMmapNoRepack = llamaSupportsNoRepackFlag;
                            fallbackNotes.add(String.format(
                                Locale.US,
                                "가용 RAM 압박(%.0f%%)으로 %s → CPU mmap(-ngl 0%s) 자동 전환",
                                pressure * 100.0,
                                prevAccLabel,
                                autoCpuMmapNoRepack ? " --no-repack" : ""
                            ));
                        }
                        if (pressure > 0.95) {
                            appliedAutoTightFit = true;
                            effCtx = Math.min(effCtx, 4096);
                            effBatch = Math.min(effBatch, 256);
                            effUbatch = Math.min(effUbatch, 128);
                            double weightGiB = totalWeightBytes / (1024.0 * 1024.0 * 1024.0);
                            double availGiB = availRamBytes / (1024.0 * 1024.0 * 1024.0);
                            memoryPressureWarningText = String.format(
                                Locale.US,
                                "메모리 부족 위험: 모델 가중치(%.1fGB)가 가용 RAM(%.1fGB)에 근접/초과하여 컨텍스트≤4096 · 배치≤256/128로 자동 축소됨",
                                weightGiB,
                                availGiB
                            );
                            fallbackNotes.add(memoryPressureWarningText);
                        } else if (maxMemoryMode && pressure > 0.85) {
                            effCtx = Math.min(effCtx, 4096);
                            effBatch = Math.min(effBatch, 256);
                            effUbatch = Math.min(effUbatch, 128);
                        } else if (maxMemoryMode && pressure > 0.75 && effCtx > 16384) {
                            effCtx = 16384;
                        }
                    }

                    llamaActiveReasoningBudget = enableThinking ? -1 : 0;

                    MemoryStats moeMemStats = readRealMemoryStats();
                    double moeTotalRamGB = moeMemStats.totalBytes > 0L ? (moeMemStats.totalBytes / (1024.0 * 1024.0 * 1024.0)) : 0.0;
                    double moeAvailRamGB = moeMemStats.availBytes > 0L ? (moeMemStats.availBytes / (1024.0 * 1024.0 * 1024.0)) : 0.0;
                    boolean hasHexagonForMoe = hasHexagonSupport(getContext().getApplicationInfo().nativeLibraryDir);
                    MoeRecommendation dynamicMoeRec = resolveDynamicMoeRecommendation(
                        moeTotalRamGB, moeAvailRamGB, availCores, hasHexagonForMoe, effAcc, totalWeightBytes
                    );
                    String normalizedMoeMode = rawMoeMode != null ? rawMoeMode.trim().toLowerCase(Locale.ROOT) : "auto";
                    if ("all_cpu".equals(normalizedMoeMode)) {
                        llamaActiveMoeMode = "all_cpu";
                        llamaActiveNCpuMoe = 0;
                    } else if ("partial_cpu".equals(normalizedMoeMode)) {
                        llamaActiveMoeMode = "partial_cpu";
                        llamaActiveNCpuMoe = rawNCpuMoe > 0 ? rawNCpuMoe : Math.max(4, dynamicMoeRec.nCpuMoe);
                    } else if ("off".equals(normalizedMoeMode)) {
                        llamaActiveMoeMode = "off";
                        llamaActiveNCpuMoe = 0;
                    } else {
                        llamaActiveMoeMode = dynamicMoeRec.mode;
                        llamaActiveNCpuMoe = dynamicMoeRec.nCpuMoe;
                    }

                    List<String> activeExtraArgs = sanitizedExtraArgs;
                    boolean extraArgsFallbackUsed = false;
                    boolean draftFallbackUsed = false;
                    boolean mtpFallbackUsed = false;
                    if (!skippedProtectedFlags.isEmpty()) {
                        fallbackNotes.add("보호된 내부 인자 무시됨: " + String.join(", ", skippedProtectedFlags));
                    }

                    long bootTimeoutMs = totalWeightBytes > 5L * 1024L * 1024L * 1024L ? 180_000L : 90_000L;
                    // Conservative HTP session count: 1 session by default (2 only when >2.5x free RAM headroom)
                    int initialHtpDevices = 1;
                    if (("hexagon".equalsIgnoreCase(effAcc) || "auto".equalsIgnoreCase(effAcc))
                            && availRamBytes > 0L
                            && totalWeightBytes > 0L
                            && availRamBytes > totalWeightBytes * 2.5) {
                        initialHtpDevices = 2;
                    }

                    // Skip heavy 55-token smoke check on large CPU mmap fallback (pressure > 0.76) so /health 200 becomes ready immediately.
                    String stage1K = safeK;
                    String stage1V = safeV;
                    String stage1Fa = faMode;
                    boolean hasHexagonBackend = hasHexagonSupport(getContext().getApplicationInfo().nativeLibraryDir);
                    boolean startedOnCpuSafePath = "cpu".equalsIgnoreCase(effAcc) || "0".equals(nglArg);
                    boolean isLargeCpuMmapPath = startedOnCpuSafePath && (autoCpuMmapFallback || weightRamPressure > 0.76);
                    boolean stage1RunsCheck = !isLargeCpuMmapPath;
                    boolean usedVulkanFp32Fallback = false;
                    String winningAcc = effAcc;

                    // Stage 1: Requested accelerator (auto -> isolated Hexagon if present, else Vulkan)
                    String firstErr = launchLlamaAttempt(
                        llamaBin, modelFile, resolvedMmproj, activeDraftFile, port, effCtx, effThreads, effThreadsBatch,
                        effBatch, effUbatch, nglArg, stage1K, stage1V, stage1Fa, effMmap, effMlock,
                        contextShift, useJinja, chatTemplateMode, customChatTemplate,
                        ropeFreqBase, ropeFreqScale, effAcc, maxMemoryMode, noMmprojOffload,
                        bootTimeoutMs, initialHtpDevices, parallelSlots, reasoningFormat, stage1RunsCheck, false,
                        activeSpecNgram, activeSpecMtp, activeMtpModelFile, specMtpDraftMax, activeExtraArgs,
                        autoCpuMmapNoRepack
                    );

                    if (isLlamaLoadCancelled(myLoadGen)) {
                        stopLlamaInternal();
                        call.reject("모델 로딩이 취소되었습니다.");
                        return;
                    }

                    // Once already on safe CPU mmap fallback (effAcc="cpu"), NEVER cascade into extra 180s retries
                    // (Vulkan/OpenCL/ExtraArgs removal/Stage 3 rescue). Fail fast with a clear, actionable reason.
                    if (firstErr != null && startedOnCpuSafePath) {
                        stopLlamaInternal();
                        String clearCpuErr = autoCpuMmapFallback
                            ? String.format(
                                Locale.US,
                                "가용 RAM 압박(%.0f%%) CPU mmap 폴백 로딩 실패(연쇄 재시도 중단): %s — 대형 모델은 PC 서버 연동을 사용해 주세요.",
                                weightRamPressure * 100.0,
                                firstErr
                            )
                            : ("CPU 모드 로딩 실패(연쇄 재시도 중단): " + firstErr);
                        call.reject(clearCpuErr);
                        return;
                    }

                    // If multi-session HTP fails, retry cleanly with 1 HTP session
                    if (firstErr != null && !isLlamaLoadCancelled(myLoadGen) && initialHtpDevices > 1 && !looksLikeLlamaOomError(firstErr)) {
                        stopLlamaInternal();
                        firstErr = launchLlamaAttempt(
                            llamaBin, modelFile, resolvedMmproj, activeDraftFile, port, effCtx, effThreads, effThreadsBatch,
                            effBatch, effUbatch, nglArg, stage1K, stage1V, stage1Fa, effMmap, effMlock,
                            contextShift, useJinja, chatTemplateMode, customChatTemplate,
                            ropeFreqBase, ropeFreqScale, effAcc, maxMemoryMode, noMmprojOffload,
                            bootTimeoutMs, 1, parallelSlots, reasoningFormat, stage1RunsCheck, false,
                            activeSpecNgram, activeSpecMtp, activeMtpModelFile, specMtpDraftMax, activeExtraArgs,
                            autoCpuMmapNoRepack
                        );
                    }

                    // Extra Args safety fallback: retry once without custom extraArgs before backend fallback
                    if (firstErr != null && !isLlamaLoadCancelled(myLoadGen) && !activeExtraArgs.isEmpty()) {
                        stopLlamaInternal();
                        activeExtraArgs = Collections.emptyList();
                        extraArgsFallbackUsed = true;
                        String extraRetryErr = launchLlamaAttempt(
                            llamaBin, modelFile, resolvedMmproj, activeDraftFile, port, effCtx, effThreads, effThreadsBatch,
                            effBatch, effUbatch, nglArg, stage1K, stage1V, stage1Fa, effMmap, effMlock,
                            contextShift, useJinja, chatTemplateMode, customChatTemplate,
                            ropeFreqBase, ropeFreqScale, effAcc, maxMemoryMode, noMmprojOffload,
                            bootTimeoutMs, 1, parallelSlots, reasoningFormat, stage1RunsCheck, false,
                            activeSpecNgram, activeSpecMtp, activeMtpModelFile, specMtpDraftMax, activeExtraArgs,
                            autoCpuMmapNoRepack
                        );
                        if (extraRetryErr == null) {
                            firstErr = null;
                            fallbackNotes.add("커스텀 인자 오류로 안전 모드 폴백됨");
                        } else {
                            firstErr = extraRetryErr;
                        }
                    }

                    // MTP speculative safety fallback: disable MTP (and external MTP model) and retry once standalone
                    if (firstErr != null && !isLlamaLoadCancelled(myLoadGen) && activeSpecMtp) {
                        stopLlamaInternal();
                        System.gc();
                        boolean hadExternalMtp = activeMtpModelFile != null;
                        activeSpecMtp = false;
                        activeMtpModelFile = null;
                        activeDraftFile = null;
                        activeSpecNgram = false;
                        mtpFallbackUsed = true;
                        String mtpRetryErr = launchLlamaAttempt(
                            llamaBin, modelFile, resolvedMmproj, null, port, effCtx, effThreads, effThreadsBatch,
                            effBatch, effUbatch, nglArg, stage1K, stage1V, stage1Fa, effMmap, effMlock,
                            contextShift, useJinja, chatTemplateMode, customChatTemplate,
                            ropeFreqBase, ropeFreqScale, effAcc, maxMemoryMode, noMmprojOffload,
                            bootTimeoutMs, 1, parallelSlots, reasoningFormat, stage1RunsCheck, false,
                            false, false, null, specMtpDraftMax, activeExtraArgs,
                            autoCpuMmapNoRepack
                        );
                        if (mtpRetryErr == null) {
                            firstErr = null;
                            fallbackNotes.add(hadExternalMtp
                                ? "외부 MTP 어시스턴트 모델 불일치/메모리 오류로 메인 모델 단독 실행 폴백됨"
                                : "MTP 헤드 미지원/메모리 오류로 메인 모델 단독 실행 폴백됨");
                        } else {
                            firstErr = mtpRetryErr;
                        }
                    }

                    // Draft model (-md) safety fallback: drop draft model and retry with main model only
                    if (firstErr != null && !isLlamaLoadCancelled(myLoadGen) && activeDraftFile != null) {
                        stopLlamaInternal();
                        System.gc();
                        activeDraftFile = null;
                        draftFallbackUsed = true;
                        activeSpecNgram = specNgramEnabled && !llamaBestNgramSpecType.isEmpty();
                        String draftRetryErr = launchLlamaAttempt(
                            llamaBin, modelFile, resolvedMmproj, null, port, effCtx, effThreads, effThreadsBatch,
                            effBatch, effUbatch, nglArg, stage1K, stage1V, stage1Fa, effMmap, effMlock,
                            contextShift, useJinja, chatTemplateMode, customChatTemplate,
                            ropeFreqBase, ropeFreqScale, effAcc, maxMemoryMode, noMmprojOffload,
                            bootTimeoutMs, 1, parallelSlots, reasoningFormat, stage1RunsCheck, false,
                            activeSpecNgram, false, null, specMtpDraftMax, activeExtraArgs,
                            autoCpuMmapNoRepack
                        );
                        if (draftRetryErr == null) {
                            firstErr = null;
                            fallbackNotes.add("드래프트 모델(-md) 오류로 메인 모델 단독 실행 폴백됨");
                        } else {
                            firstErr = draftRetryErr;
                        }
                    }

                    // N-gram speculative safety fallback if binary advertised --spec-type but failed at runtime
                    if (firstErr != null && !isLlamaLoadCancelled(myLoadGen) && activeSpecNgram) {
                        stopLlamaInternal();
                        activeSpecNgram = false;
                        String ngramRetryErr = launchLlamaAttempt(
                            llamaBin, modelFile, resolvedMmproj, null, port, effCtx, effThreads, effThreadsBatch,
                            effBatch, effUbatch, nglArg, stage1K, stage1V, stage1Fa, effMmap, effMlock,
                            contextShift, useJinja, chatTemplateMode, customChatTemplate,
                            ropeFreqBase, ropeFreqScale, effAcc, maxMemoryMode, noMmprojOffload,
                            bootTimeoutMs, 1, parallelSlots, reasoningFormat, stage1RunsCheck, false,
                            false, false, null, specMtpDraftMax, activeExtraArgs,
                            autoCpuMmapNoRepack
                        );
                        if (ngramRetryErr == null) {
                            firstErr = null;
                            fallbackNotes.add("N-gram 추측 디코딩 오류로 기본 디코딩 폴백됨");
                        } else {
                            firstErr = ngramRetryErr;
                        }
                    }

                    // Stage 2A: If Hexagon backend exists and auto/hexagon failed boot or coherence,
                    // isolate pure Vulkan GPU with Hexagon disabled (using safe F16/FA-off directly if vulkanSafeMode is on).
                    boolean triedSafeVulkanTuple =
                        ("vulkan".equalsIgnoreCase(effAcc) || ("auto".equalsIgnoreCase(effAcc) && !hasHexagonBackend))
                            && "f16".equals(stage1K) && "f16".equals(stage1V) && "off".equals(stage1Fa);
                    if (firstErr != null
                            && !isLlamaLoadCancelled(myLoadGen)
                            && !"0".equals(nglArg)
                            && hasHexagonBackend
                            && ("auto".equalsIgnoreCase(effAcc) || "hexagon".equalsIgnoreCase(effAcc))) {
                        stopLlamaInternal();
                        System.gc();
                        String vkNgl = nGpuLayers < 0 ? "auto" : String.valueOf(nGpuLayers);
                        String vk2K = vulkanSafeMode ? "f16" : stage1K;
                        String vk2V = vulkanSafeMode ? "f16" : stage1V;
                        String vk2Fa = vulkanSafeMode ? "off" : stage1Fa;
                        String vkErr = launchLlamaAttempt(
                            llamaBin, modelFile, resolvedMmproj, activeDraftFile, port, effCtx, effThreads, effThreadsBatch,
                            effBatch, effUbatch, vkNgl, vk2K, vk2V, vk2Fa, effMmap, effMlock,
                            contextShift, useJinja, chatTemplateMode, customChatTemplate,
                            ropeFreqBase, ropeFreqScale, "vulkan", maxMemoryMode, noMmprojOffload,
                            bootTimeoutMs, 1, parallelSlots, reasoningFormat, true, false,
                            activeSpecNgram, activeSpecMtp, activeMtpModelFile, specMtpDraftMax, activeExtraArgs
                        );
                        if (vkErr == null) {
                            firstErr = null;
                            effAcc = "vulkan";
                            winningAcc = "vulkan";
                            fallbackNotes.add("Hexagon NPU 폴백 → Vulkan");
                        } else {
                            firstErr = vkErr;
                            triedSafeVulkanTuple = vulkanSafeMode;
                        }
                    }

                    // Stage 2B: Vulkan safe-tuple retry (F16 KV + FA off) before trying FP32 Vulkan or CPU rescue
                    if (firstErr != null
                            && !isLlamaLoadCancelled(myLoadGen)
                            && vulkanSafeMode
                            && !"0".equals(nglArg)
                            && !"cpu".equalsIgnoreCase(effAcc)
                            && !"opencl".equalsIgnoreCase(effAcc)
                            && !triedSafeVulkanTuple) {
                        stopLlamaInternal();
                        String vkSafeNgl = nGpuLayers < 0 ? "auto" : String.valueOf(nGpuLayers);
                        String vkRetryErr = launchLlamaAttempt(
                            llamaBin, modelFile, resolvedMmproj, activeDraftFile, port, effCtx, effThreads, effThreadsBatch,
                            effBatch, effUbatch, vkSafeNgl, "f16", "f16", "off", effMmap, effMlock,
                            contextShift, useJinja, chatTemplateMode, customChatTemplate,
                            ropeFreqBase, ropeFreqScale, "vulkan", maxMemoryMode, noMmprojOffload,
                            bootTimeoutMs, 1, parallelSlots, reasoningFormat, true, false,
                            activeSpecNgram, activeSpecMtp, activeMtpModelFile, specMtpDraftMax, activeExtraArgs
                        );
                        if (vkRetryErr == null) {
                            firstErr = null;
                            effAcc = "vulkan";
                            winningAcc = "vulkan";
                            fallbackNotes.add("Vulkan F16 KV · FA OFF 안전모드");
                        } else {
                            firstErr = vkRetryErr;
                        }
                    }

                    // Stage 2C: Vulkan FP32 Safe Mode (GGML_VK_DISABLE_F16=1 + F16 KV + FA off)
                    // Guards against Adreno / Mali mobile Vulkan half-precision shader math corruption across GGUF models.
                    if (firstErr != null
                            && !isLlamaLoadCancelled(myLoadGen)
                            && vulkanSafeMode
                            && !"0".equals(nglArg)
                            && !"cpu".equalsIgnoreCase(effAcc)
                            && !"opencl".equalsIgnoreCase(effAcc)
                            && !looksLikeLlamaOomError(firstErr)) {
                        stopLlamaInternal();
                        String vkFp32Ngl = nGpuLayers < 0 ? "auto" : String.valueOf(nGpuLayers);
                        String vkFp32Err = launchLlamaAttempt(
                            llamaBin, modelFile, resolvedMmproj, activeDraftFile, port, effCtx, effThreads, effThreadsBatch,
                            effBatch, effUbatch, vkFp32Ngl, "f16", "f16", "off", effMmap, effMlock,
                            contextShift, useJinja, chatTemplateMode, customChatTemplate,
                            ropeFreqBase, ropeFreqScale, "vulkan", maxMemoryMode, noMmprojOffload,
                            bootTimeoutMs, 1, parallelSlots, reasoningFormat, true, true,
                            activeSpecNgram, activeSpecMtp, activeMtpModelFile, specMtpDraftMax, activeExtraArgs
                        );
                        if (vkFp32Err == null) {
                            firstErr = null;
                            effAcc = "vulkan";
                            winningAcc = "vulkan";
                            usedVulkanFp32Fallback = true;
                            fallbackNotes.add("Vulkan FP16 오류 → FP32 셰이더 폴백");
                        } else {
                            firstErr = vkFp32Err;
                        }
                    }

                    // Stage 2D: Adreno OpenCL isolated fallback (when compiled with GGML_OPENCL and vendor libOpenCL exists)
                    if (firstErr != null
                            && !isLlamaLoadCancelled(myLoadGen)
                            && !"0".equals(nglArg)
                            && !"cpu".equalsIgnoreCase(effAcc)
                            && !"opencl".equalsIgnoreCase(effAcc)
                            && !looksLikeLlamaOomError(firstErr)
                            && hasVendorOpenClLibrary()) {
                        stopLlamaInternal();
                        String oclNgl = nGpuLayers < 0 ? "99" : String.valueOf(nGpuLayers);
                        String oclErr = launchLlamaAttempt(
                            llamaBin, modelFile, resolvedMmproj, activeDraftFile, port, effCtx, effThreads, effThreadsBatch,
                            effBatch, effUbatch, oclNgl, "f16", "f16", "off", effMmap, effMlock,
                            contextShift, useJinja, chatTemplateMode, customChatTemplate,
                            ropeFreqBase, ropeFreqScale, "opencl", maxMemoryMode, noMmprojOffload,
                            bootTimeoutMs, 1, parallelSlots, reasoningFormat, true, false,
                            activeSpecNgram, activeSpecMtp, activeMtpModelFile, specMtpDraftMax, activeExtraArgs
                        );
                        if (oclErr == null) {
                            firstErr = null;
                            effAcc = "opencl";
                            winningAcc = "opencl";
                            fallbackNotes.add("Vulkan 폴백 → Adreno OpenCL");
                        } else {
                            firstErr = oclErr;
                        }
                    }

                    // If user explicitly chose OpenCL and it failed, fall back cleanly to Vulkan safe tuple before CPU rescue
                    if (firstErr != null
                            && !isLlamaLoadCancelled(myLoadGen)
                            && !"0".equals(nglArg)
                            && "opencl".equalsIgnoreCase(effAcc)) {
                        stopLlamaInternal();
                        String vkOclNgl = nGpuLayers < 0 ? "auto" : String.valueOf(nGpuLayers);
                        String vkOclErr = launchLlamaAttempt(
                            llamaBin, modelFile, resolvedMmproj, activeDraftFile, port, effCtx, effThreads, effThreadsBatch,
                            effBatch, effUbatch, vkOclNgl, "f16", "f16", "off", effMmap, effMlock,
                            contextShift, useJinja, chatTemplateMode, customChatTemplate,
                            ropeFreqBase, ropeFreqScale, "vulkan", maxMemoryMode, noMmprojOffload,
                            bootTimeoutMs, 1, parallelSlots, reasoningFormat, true, false,
                            activeSpecNgram, activeSpecMtp, activeMtpModelFile, specMtpDraftMax, activeExtraArgs
                        );
                        if (vkOclErr == null) {
                            firstErr = null;
                            effAcc = "vulkan";
                            winningAcc = "vulkan";
                            fallbackNotes.add("OpenCL 폴백 → Vulkan");
                        } else {
                            firstErr = vkOclErr;
                        }
                    }

                    boolean memoryRescueUsed = appliedAutoTightFit && "0".equals(nglArg);

                    // Stage 3: Safe pure-CPU mmap rescue (--device none -ngl 0).
                    // Always uses exact F16 KV + FA off so quantized-KV / FA / 64K attention glitches are eliminated cleanly.
                    boolean stageUsedGpuOrNpu = !"0".equals(nglArg) && !"cpu".equalsIgnoreCase(effAcc);
                    if (firstErr != null && !isLlamaLoadCancelled(myLoadGen) && !startedOnCpuSafePath && (stageUsedGpuOrNpu || !"f16".equals(stage1K) || !"f16".equals(stage1V) || !"off".equals(stage1Fa) || effCtx > 4096)) {
                        String stageFailReason = firstErr;
                        stopLlamaInternal();
                        System.gc();
                        int rescueCtx = looksLikeLlamaOomError(stageFailReason)
                            ? Math.min(effCtx, 4096)
                            : Math.min(effCtx, 8192);
                        int rescueBatch = 512;
                        int rescueUbatch = 256;
                        String rescueErr = launchLlamaAttempt(
                            llamaBin, modelFile, resolvedMmproj, null, port, rescueCtx, effThreads, effThreadsBatch,
                            rescueBatch, rescueUbatch, "0", "f16", "f16", "off", true, false,
                            contextShift, useJinja, chatTemplateMode, customChatTemplate,
                            ropeFreqBase, ropeFreqScale, "cpu", true, resolvedMmproj != null,
                            Math.max(bootTimeoutMs, 150_000L), 1, parallelSlots, reasoningFormat, false, false,
                            false, false, null, specMtpDraftMax, Collections.emptyList(),
                            llamaSupportsNoRepackFlag
                        );
                        if (rescueErr == null) {
                            firstErr = null;
                            winningAcc = "cpu";
                            memoryRescueUsed = true;
                            if (activeDraftFile != null) {
                                draftFallbackUsed = true;
                                activeDraftFile = null;
                            }
                            if (activeSpecMtp) {
                                mtpFallbackUsed = true;
                                activeSpecMtp = false;
                                activeMtpModelFile = null;
                            }
                            if (stageUsedGpuOrNpu) {
                                fallbackNotes.add("가속기 검증/로딩 실패 → CPU 안전모드(F16 KV)");
                            } else {
                                fallbackNotes.add("고용량 컨텍스트/KV 오류 → CPU F16·" + rescueCtx + "ctx 안전 복구");
                            }
                        } else {
                            firstErr = rescueErr;
                        }
                    }

                    if (isLlamaLoadCancelled(myLoadGen)) {
                        stopLlamaInternal();
                        call.reject("모델 로딩이 취소되었습니다.");
                        return;
                    }

                    if (firstErr != null) {
                        call.reject(firstErr);
                        return;
                    }

                    if (extraArgsFallbackUsed && !fallbackNotes.contains("커스텀 인자 오류로 안전 모드 폴백됨")) {
                        fallbackNotes.add("커스텀 인자 오류로 안전 모드 폴백됨");
                    }
                    if (draftFallbackUsed && !fallbackNotes.contains("드래프트 모델(-md) 오류로 메인 모델 단독 실행 폴백됨")) {
                        fallbackNotes.add("드래프트 모델(-md) 오류로 메인 모델 단독 실행 폴백됨");
                    }
                    if (mtpFallbackUsed) {
                        boolean hasMtpNote = false;
                        for (String n : fallbackNotes) {
                            if (n.contains("MTP")) {
                                hasMtpNote = true;
                                break;
                            }
                        }
                        if (!hasMtpNote) {
                            fallbackNotes.add("MTP 추측 디코딩 오류로 메인 모델 단독 실행 폴백됨");
                        }
                    }

                    String detected = llamaActiveBackend;
                    if (detected.isEmpty()) {
                        if ("cpu".equalsIgnoreCase(winningAcc) || "0".equals(nglArg)) {
                            detected = "CPU";
                        } else if ("opencl".equalsIgnoreCase(winningAcc)) {
                            detected = "OpenCL GPU";
                        } else if ("vulkan".equalsIgnoreCase(winningAcc)) {
                            detected = "Vulkan GPU";
                        } else if ("hexagon".equalsIgnoreCase(winningAcc) || ("auto".equalsIgnoreCase(winningAcc) && hasHexagonBackend)) {
                            detected = "Hexagon NPU";
                        } else {
                            detected = "CPU";
                        }
                    }
                    String detectedLower = detected.toLowerCase(Locale.ROOT);
                    String backendKind = "cpu";
                    if (detectedLower.contains("hexagon") || detectedLower.contains("htp") || detectedLower.contains("npu")) {
                        backendKind = "hexagon";
                    } else if (detectedLower.contains("opencl")) {
                        backendKind = "opencl";
                    } else if (detectedLower.contains("vulkan")) {
                        backendKind = "vulkan";
                    } else if ("0".equals(nglArg) || "cpu".equalsIgnoreCase(winningAcc)) {
                        backendKind = "cpu";
                    }
                    if (usedVulkanFp32Fallback && !detected.contains("FP32 안전모드")) {
                        detected = detected + " (FP32 안전모드)";
                    }
                    if (memoryRescueUsed && !detected.contains("메모리 최적화")) {
                        detected = detected + " (대용량 메모리 최적화)";
                    }
                    if (llamaLoadedContextSize > 0 && llamaRequestedContextSize > llamaLoadedContextSize) {
                        boolean hasCtxNote = false;
                        for (String n : fallbackNotes) {
                            if (n.contains("ctx") || n.contains("컨텍스트")) {
                                hasCtxNote = true;
                                break;
                            }
                        }
                        if (!hasCtxNote) {
                            fallbackNotes.add("컨텍스트 " + llamaRequestedContextSize + "→" + llamaLoadedContextSize + " 자동 조정");
                        }
                    }
                    String fallbackReasonJoined = String.join(" · ", fallbackNotes);
                    llamaActiveBackend = detected;
                    llamaBackendKind = backendKind;
                    llamaFallbackReason = fallbackReasonJoined;
                    llamaExtraArgsFallback = extraArgsFallbackUsed;
                    llamaDraftFallback = draftFallbackUsed;
                    llamaMtpFallback = mtpFallbackUsed;
                    llamaMemoryPressureWarning = memoryPressureWarningText;

                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("baseUrl", "http://127.0.0.1:" + port + "/v1");
                    ret.put("modelName", modelFile.getName());
                    ret.put("modelPath", modelFile.getAbsolutePath());
                    ret.put("mmprojPath", resolvedMmproj != null ? resolvedMmproj.getAbsolutePath() : "");
                    ret.put("hasVision", resolvedMmproj != null);
                    ret.put("draftModelPath", llamaLoadedDraftPath);
                    ret.put("specNgramActive", llamaSpecNgramActive);
                    ret.put("specNgramType", llamaSpecNgramActive ? llamaActiveSpecNgramType : llamaBestNgramSpecType);
                    ret.put("specNgramSupported", llamaCapsProbed && !llamaBestNgramSpecType.isEmpty());
                    ret.put("specMtpActive", llamaSpecMtpActive);
                    ret.put("specMtpType", llamaSpecMtpActive ? llamaActiveSpecMtpType : llamaBestMtpSpecType);
                    ret.put("specMtpSupported", llamaCapsProbed && llamaSupportsMtpSpec);
                    ret.put("specMtpModelPath", llamaLoadedMtpModelPath);
                    ret.put("specMtpDraftMax", llamaActiveSpecMtpDraftMax);
                    ret.put("extraArgsFallback", extraArgsFallbackUsed);
                    ret.put("draftFallback", draftFallbackUsed);
                    ret.put("mtpFallback", mtpFallbackUsed);
                    ret.put("memoryPressureWarning", memoryPressureWarningText);
                    ret.put("port", port);
                    ret.put("localApiToken", getOrCreateLocalLlmApiToken());
                    ret.put("backend", detected);
                    ret.put("backendKind", backendKind);
                    ret.put("engineKind", "llama");
                    ret.put("noRepackInjected", autoCpuMmapNoRepack);
                    ret.put("fallbackReason", fallbackReasonJoined);
                    ret.put("memoryRescueMode", memoryRescueUsed);
                    ret.put("contextSize", llamaLoadedContextSize);
                    ret.put("requestedContextSize", llamaRequestedContextSize);
                    ret.put("threads", llamaEffectiveThreads);
                    ret.put("threadsBatch", llamaEffectiveThreadsBatch);
                    ret.put("batchSize", llamaEffectiveBatchSize);
                    ret.put("ubatchSize", llamaEffectiveUbatchSize);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.reject("내장 llama.cpp 실행 실패: " + e.getMessage());
                } finally {
                    llamaLoadInFlight.set(false);
                }
            }
        });
    }

    private synchronized void probeLlamaCapabilities(File llamaBin) {
        if (llamaCapsProbed) return;
        try {
            List<String> helpCmd = new ArrayList<>();
            helpCmd.add(llamaBin.getAbsolutePath());
            helpCmd.add("--help");
            String helpOut = runQuickProbeCommand(helpCmd, "cpu", 5L);
            if (!helpOut.isEmpty()) {
                llamaSupportsLoadModeFlag = helpOut.contains("--load-mode");
                llamaSupportsDeviceFlag = helpOut.contains("--device");
                llamaSupportsContextShiftFlag = helpOut.contains("--context-shift");
                llamaSupportsNoJinjaFlag = helpOut.contains("--no-jinja");
                llamaSupportsNoWebuiFlag = helpOut.contains("--no-webui");
                llamaSupportsNoWarmupFlag = helpOut.contains("--no-warmup");
                llamaSupportsCorsOriginsFlag = helpOut.contains("--cors-origins");
                llamaSupportsReasoningFormatFlag = helpOut.contains("--reasoning-format");
                llamaSupportsReasoningBudgetFlag = helpOut.contains("--reasoning-budget");
                llamaSupportsCacheReuseFlag = helpOut.contains("--cache-reuse");
                llamaSupportsApiKeyFlag = helpOut.contains("--api-key");
                llamaSupportsSpecTypeFlag = helpOut.contains("--spec-type");
                if (llamaSupportsSpecTypeFlag) {
                    if (helpOut.contains("ngram-mod")) {
                        llamaBestNgramSpecType = "ngram-mod";
                    } else if (helpOut.contains("ngram-simple")) {
                        llamaBestNgramSpecType = "ngram-simple";
                    } else if (helpOut.contains("ngram-cache")) {
                        llamaBestNgramSpecType = "ngram-cache";
                    } else {
                        llamaBestNgramSpecType = "";
                    }
                    if (helpOut.contains("draft-mtp")) {
                        llamaBestMtpSpecType = "draft-mtp";
                    } else if (Pattern.compile("(?<![A-Za-z0-9_-])mtp(?![A-Za-z0-9_-])").matcher(helpOut).find()) {
                        llamaBestMtpSpecType = "mtp";
                    } else {
                        llamaBestMtpSpecType = "";
                    }
                } else {
                    llamaBestNgramSpecType = "";
                    llamaBestMtpSpecType = "";
                }
                llamaSupportsMtpSpec = !llamaBestMtpSpecType.isEmpty();
                llamaSupportsSpecNgramSizeNFlag = helpOut.contains("--spec-ngram-size-n");
                llamaSupportsSpecDraftNMaxFlag = helpOut.contains("--spec-draft-n-max");
                llamaSupportsDraftMaxFlag = helpOut.contains("--draft-max");
                if (llamaSupportsSpecDraftNMaxFlag) {
                    llamaBestDraftMaxFlag = "--spec-draft-n-max";
                } else if (llamaSupportsDraftMaxFlag) {
                    llamaBestDraftMaxFlag = "--draft-max";
                } else {
                    llamaBestDraftMaxFlag = "";
                }
                llamaSupportsDraftMinFlag = helpOut.contains("--draft-min");
                llamaSupportsSpecDraftModelFlag = helpOut.contains("--spec-draft-model");
                boolean hasModelDraft = helpOut.contains("--model-draft");
                boolean hasShortMd = helpOut.contains("-md ") || helpOut.contains("-md,");
                llamaSupportsDraftModelFlag = llamaSupportsSpecDraftModelFlag || hasModelDraft || hasShortMd;
                if (llamaSupportsSpecDraftModelFlag) {
                    llamaBestDraftModelFlag = "--spec-draft-model";
                } else if (hasModelDraft) {
                    llamaBestDraftModelFlag = "--model-draft";
                } else if (hasShortMd) {
                    llamaBestDraftModelFlag = "-md";
                } else {
                    llamaBestDraftModelFlag = "";
                }
                llamaSupportsSlotSavePathFlag = helpOut.contains("--slot-save-path");
                llamaSupportsCpuMoeFlag = helpOut.contains("--cpu-moe") || helpOut.contains("-cmoe");
                llamaSupportsNCpuMoeFlag = helpOut.contains("--n-cpu-moe") || helpOut.contains("-ncmoe");
                llamaSupportsNoRepackFlag = helpOut.contains("--no-repack");
                llamaCapsProbed = true;
            }
        } catch (Exception ignored) {
            llamaSupportsLoadModeFlag = false;
            llamaSupportsDeviceFlag = false;
        }
    }

    private static final class MoeRecommendation {
        final String mode;
        final int nCpuMoe;
        final String reason;

        MoeRecommendation(String mode, int nCpuMoe, String reason) {
            this.mode = mode;
            this.nCpuMoe = nCpuMoe;
            this.reason = reason;
        }
    }

    /**
     * Runtime hardware-based MoE offload recommendation without hardcoding device model names.
     * Uses live available/total memory, CPU core count, NPU presence, and model size.
     */
    private MoeRecommendation resolveDynamicMoeRecommendation(
        double totalRamGB,
        double availRamGB,
        int cpuCores,
        boolean hasHexagon,
        String requestedAcc,
        long modelBytes
    ) {
        if ("cpu".equalsIgnoreCase(requestedAcc)) {
            return new MoeRecommendation("off", 0, "CPU 전용 모드");
        }
        double modelGB = modelBytes > 0L ? (modelBytes / (1024.0 * 1024.0 * 1024.0)) : 0.0;
        double pressure = (modelGB > 0.0 && availRamGB > 0.0) ? (modelGB / availRamGB) : 0.0;

        if ((availRamGB > 0.0 && availRamGB < 4.5) || (totalRamGB > 0.0 && totalRamGB <= 8.5) || pressure > 0.62) {
            return new MoeRecommendation(
                "all_cpu",
                0,
                "가용 메모리 여유가 적어 MoE 전문가를 CPU에 배치"
            );
        }
        if ((availRamGB > 0.0 && availRamGB < 8.5) || (totalRamGB > 0.0 && totalRamGB <= 13.5) || pressure > 0.42) {
            int baseLayers = (availRamGB >= 6.5) ? 8 : 12;
            if (cpuCores < 6) {
                baseLayers = Math.max(4, baseLayers - 2);
            } else if (hasHexagon && availRamGB >= 7.0) {
                baseLayers = Math.max(6, baseLayers - 2);
            }
            return new MoeRecommendation(
                "partial_cpu",
                baseLayers,
                "가용 메모리와 CPU 코어 수 기준 일부 MoE 계층을 CPU에 분산"
            );
        }
        return new MoeRecommendation(
            "off",
            0,
            "메모리 여유가 충분해 가속기 우선 배치"
        );
    }

    private boolean looksLikeLlamaOomError(String errText) {
        if (errText == null) return false;
        String lower = errText.toLowerCase(Locale.ROOT);
        return lower.contains("exit 137") ||
            lower.contains("exit 134") ||
            lower.contains("exit 139") ||
            lower.contains("exit 9") ||
            lower.contains("sigkill") ||
            lower.contains("signal 9") ||
            lower.contains("killed") ||
            lower.contains("enomem") ||
            lower.contains("out of memory") ||
            lower.contains("out_of_device_memory") ||
            lower.contains("out_of_host_memory") ||
            lower.contains("vk_error_out_of_device_memory") ||
            lower.contains("vk_error_out_of_host_memory") ||
            lower.contains("failed to allocate") ||
            lower.contains("cannot allocate") ||
            lower.contains("memory allocation failed") ||
            lower.contains("bad_alloc") ||
            lower.contains("not enough memory") ||
            lower.contains("insufficient memory") ||
            lower.contains("rpcmem_alloc failed") ||
            lower.contains("htp_alloc");
    }

    private String launchLlamaAttempt(
        File llamaBin,
        File modelFile,
        File mmprojFile,
        File draftFile,
        int port,
        int contextSize,
        int threads,
        int threadsBatch,
        int batchSize,
        int ubatchSize,
        String nglArg,
        String safeK,
        String safeV,
        String faMode,
        boolean useMmap,
        boolean useMlock,
        boolean contextShift,
        boolean useJinja,
        String chatTemplateMode,
        String customChatTemplate,
        double ropeFreqBase,
        double ropeFreqScale,
        String accelerator,
        boolean maxMemoryMode,
        boolean noMmprojOffload,
        long timeoutMs,
        int hexagonDevices,
        int parallelSlots,
        String reasoningFormat,
        boolean runInferenceSmokeTest,
        boolean vulkanDisableF16,
        boolean specNgramActive,
        boolean specMtpActive,
        File mtpModelFile,
        int specMtpDraftMax,
        List<String> extraArgs
    ) throws Exception {
        return launchLlamaAttempt(
            llamaBin, modelFile, mmprojFile, draftFile, port, contextSize, threads, threadsBatch,
            batchSize, ubatchSize, nglArg, safeK, safeV, faMode, useMmap, useMlock,
            contextShift, useJinja, chatTemplateMode, customChatTemplate,
            ropeFreqBase, ropeFreqScale, accelerator, maxMemoryMode, noMmprojOffload,
            timeoutMs, hexagonDevices, parallelSlots, reasoningFormat, runInferenceSmokeTest,
            vulkanDisableF16, specNgramActive, specMtpActive, mtpModelFile, specMtpDraftMax,
            extraArgs, false
        );
    }

    private String launchLlamaAttempt(
        File llamaBin,
        File modelFile,
        File mmprojFile,
        File draftFile,
        int port,
        int contextSize,
        int threads,
        int threadsBatch,
        int batchSize,
        int ubatchSize,
        String nglArg,
        String safeK,
        String safeV,
        String faMode,
        boolean useMmap,
        boolean useMlock,
        boolean contextShift,
        boolean useJinja,
        String chatTemplateMode,
        String customChatTemplate,
        double ropeFreqBase,
        double ropeFreqScale,
        String accelerator,
        boolean maxMemoryMode,
        boolean noMmprojOffload,
        long timeoutMs,
        int hexagonDevices,
        int parallelSlots,
        String reasoningFormat,
        boolean runInferenceSmokeTest,
        boolean vulkanDisableF16,
        boolean specNgramActive,
        boolean specMtpActive,
        File mtpModelFile,
        int specMtpDraftMax,
        List<String> extraArgs,
        boolean injectNoRepack
    ) throws Exception {
        int effContextSize = Math.max(512, contextSize);
        int effThreadsVal = Math.max(1, threads);
        int effThreadsBatchVal = Math.max(1, threadsBatch);
        int effBatchVal = Math.max(64, batchSize);
        int effUbatchVal = Math.max(32, Math.min(effBatchVal, ubatchSize));
        llamaPort = port;
        llamaLoadedModel = modelFile.getName();
        llamaLoadedPath = modelFile.getAbsolutePath();
        llamaLoadedMmprojPath = mmprojFile != null ? mmprojFile.getAbsolutePath() : "";
        llamaSpecMtpActive = specMtpActive && llamaSupportsMtpSpec && !llamaBestMtpSpecType.isEmpty();
        llamaActiveSpecMtpType = llamaSpecMtpActive ? llamaBestMtpSpecType : "";
        llamaLoadedMtpModelPath = (llamaSpecMtpActive && mtpModelFile != null && !llamaBestDraftModelFlag.isEmpty())
            ? mtpModelFile.getAbsolutePath()
            : "";
        llamaActiveSpecMtpDraftMax = llamaSpecMtpActive ? Math.max(1, Math.min(4, specMtpDraftMax)) : 0;
        llamaLoadedDraftPath = (!llamaSpecMtpActive && draftFile != null) ? draftFile.getAbsolutePath() : "";
        llamaSpecNgramActive = !llamaSpecMtpActive && specNgramActive && draftFile == null && !llamaBestNgramSpecType.isEmpty();
        llamaActiveSpecNgramType = llamaSpecNgramActive ? llamaBestNgramSpecType : "";
        llamaExtraArgsFallback = false;
        llamaDraftFallback = false;
        llamaMtpFallback = false;
        llamaMemoryPressureWarning = "";
        llamaActiveBackend = "";
        llamaBackendKind = "";
        llamaFallbackReason = "";
        llamaLoadedContextSize = effContextSize;
        llamaEffectiveThreads = effThreadsVal;
        llamaEffectiveThreadsBatch = effThreadsBatchVal;
        llamaEffectiveBatchSize = effBatchVal;
        llamaEffectiveUbatchSize = effUbatchVal;
        synchronized (llamaLogRing) {
            llamaLogRing.clear();
        }

        List<String> cmd = new ArrayList<>();
        cmd.add(llamaBin.getAbsolutePath());
        cmd.add("-m");
        cmd.add(modelFile.getAbsolutePath());
        if (mmprojFile != null) {
            cmd.add("--mmproj");
            cmd.add(mmprojFile.getAbsolutePath());
            if (noMmprojOffload) {
                cmd.add("--no-mmproj-offload");
            }
        }
        cmd.add("--host");
        cmd.add("127.0.0.1");
        cmd.add("--port");
        cmd.add(String.valueOf(port));
        cmd.add("-c");
        cmd.add(String.valueOf(Math.max(512, contextSize)));
        cmd.add("-t");
        cmd.add(String.valueOf(Math.max(1, threads)));
        cmd.add("-tb");
        cmd.add(String.valueOf(Math.max(1, threadsBatch)));
        if (!hasCliFlag(extraArgs, "-b", "--batch-size")) {
            cmd.add("-b");
            cmd.add(String.valueOf(Math.max(64, batchSize)));
        }
        if (!hasCliFlag(extraArgs, "-ub", "--ubatch-size")) {
            cmd.add("-ub");
            cmd.add(String.valueOf(Math.max(32, Math.min(batchSize, ubatchSize))));
        }
        cmd.add("--parallel");
        cmd.add(String.valueOf(Math.max(1, Math.min(4, parallelSlots))));

        // Always skip dummy warmup allocation and bundled web UI on mobile to save RAM
        if (llamaSupportsNoWarmupFlag) {
            cmd.add("--no-warmup");
        }
        if (llamaSupportsNoWebuiFlag) {
            cmd.add("--no-webui");
        }
        if (llamaSupportsCorsOriginsFlag) {
            cmd.add("--cors-origins");
            cmd.add("https://localhost,http://localhost,http://127.0.0.1,https://127.0.0.1,capacitor://localhost");
        }
        if (llamaSupportsApiKeyFlag) {
            cmd.add("--api-key");
            cmd.add(getOrCreateLocalLlmApiToken());
        }
        if (llamaSupportsSlotSavePathFlag && !hasCliFlag(extraArgs, "--slot-save-path")) {
            File slotSaveDir = getLlamaSlotSnapshotDir();
            if (slotSaveDir != null) {
                cmd.add("--slot-save-path");
                cmd.add(slotSaveDir.getAbsolutePath());
            }
        }
        if (llamaSupportsReasoningFormatFlag && ("deepseek".equalsIgnoreCase(reasoningFormat) || "none".equalsIgnoreCase(reasoningFormat))) {
            cmd.add("--reasoning-format");
            cmd.add(reasoningFormat.toLowerCase(Locale.ROOT));
        }
        if (llamaSupportsReasoningBudgetFlag && llamaActiveReasoningBudget == 0) {
            cmd.add("--reasoning-budget");
            cmd.add("0");
        }

        cmd.add("-ngl");
        cmd.add(nglArg);
        if (llamaSupportsDeviceFlag && ("cpu".equalsIgnoreCase(accelerator) || "0".equals(nglArg))) {
            cmd.add("--device");
            cmd.add("none");
        }
        if (injectNoRepack && llamaSupportsNoRepackFlag && !hasCliFlag(extraArgs, "--no-repack")) {
            cmd.add("--no-repack");
        }
        if (!"cpu".equalsIgnoreCase(accelerator)
                && !"0".equals(nglArg)
                && !hasCliFlag(extraArgs, "--cpu-moe", "-cmoe", "--n-cpu-moe", "-ncmoe")) {
            if ("all_cpu".equals(llamaActiveMoeMode) && llamaSupportsCpuMoeFlag) {
                cmd.add("--cpu-moe");
            } else if ("partial_cpu".equals(llamaActiveMoeMode)
                    && llamaActiveNCpuMoe > 0
                    && llamaSupportsNCpuMoeFlag) {
                cmd.add("--n-cpu-moe");
                cmd.add(String.valueOf(llamaActiveNCpuMoe));
            }
        }

        cmd.add("-ctk");
        cmd.add(safeK);
        cmd.add("-ctv");
        cmd.add(safeV);

        cmd.add("--flash-attn");
        cmd.add(faMode);

        if (llamaSupportsLoadModeFlag) {
            if (useMmap && !useMlock) {
                cmd.add("--load-mode");
                cmd.add("mmap");
            } else if (!useMmap && !useMlock) {
                cmd.add("--load-mode");
                cmd.add("none");
            } else if (!useMmap && useMlock) {
                cmd.add("--load-mode");
                cmd.add("mlock");
            } else if (useMmap && useMlock) {
                cmd.add("--load-mode");
                cmd.add("mmap+mlock");
            }
        } else {
            if (!useMmap) {
                cmd.add("--no-mmap");
            }
            if (useMlock) {
                cmd.add("--mlock");
            }
        }

        if (llamaSupportsContextShiftFlag) {
            cmd.add(contextShift ? "--context-shift" : "--no-context-shift");
        }
        // Standard exact-prefix KV reuse uses cache_prompt:true; skip --cache-reuse SWA/RoPE KV shifting
        // and disk slot save/restore which can corrupt attention/logits or first-turn slots.

        String trimmedCustomTpl = customChatTemplate != null ? customChatTemplate.trim() : "";
        boolean hasCustomJinjaTpl = "custom".equalsIgnoreCase(chatTemplateMode)
            && !trimmedCustomTpl.isEmpty()
            && (trimmedCustomTpl.contains("{{") || trimmedCustomTpl.contains("{%"));
        if (hasCustomJinjaTpl) {
            cmd.add("--jinja");
            File tplFile = new File(getContext().getCacheDir(), "kora_custom_template.jinja");
            try (FileOutputStream fos = new FileOutputStream(tplFile, false)) {
                fos.write(trimmedCustomTpl.getBytes(StandardCharsets.UTF_8));
                fos.flush();
            }
            cmd.add("--chat-template-file");
            cmd.add(tplFile.getAbsolutePath());
        } else if (useJinja) {
            // CRITICAL: When --jinja is active, llama-server treats --chat-template <arg> as a raw Jinja template body
            // if passed alongside --jinja (passing "gemma" makes Minja emit literal "gemma" and drop all messages!).
            // Always use the GGUF model's embedded tokenizer.chat_template when Jinja is enabled.
            cmd.add("--jinja");
        } else {
            if (llamaSupportsNoJinjaFlag) {
                cmd.add("--no-jinja");
            }
            if (chatTemplateMode != null && VALID_BUILTIN_TEMPLATES.contains(chatTemplateMode.toLowerCase(Locale.ROOT))) {
                cmd.add("--chat-template");
                cmd.add(chatTemplateMode.toLowerCase(Locale.ROOT));
            }
        }

        if (ropeFreqBase > 0.0) {
            cmd.add("--rope-freq-base");
            cmd.add(String.valueOf(ropeFreqBase));
        }
        if (ropeFreqScale > 0.0) {
            cmd.add("--rope-freq-scale");
            cmd.add(String.valueOf(ropeFreqScale));
        }

        if (llamaSpecMtpActive) {
            if (!hasCliFlag(extraArgs, "--spec-type")) {
                cmd.add("--spec-type");
                cmd.add(llamaBestMtpSpecType);
            }
            if (mtpModelFile != null
                    && !llamaBestDraftModelFlag.isEmpty()
                    && !hasCliFlag(extraArgs, "--spec-draft-model", "--model-draft", "-md")) {
                cmd.add(llamaBestDraftModelFlag);
                cmd.add(mtpModelFile.getAbsolutePath());
            }
            if (!llamaBestDraftMaxFlag.isEmpty()
                    && !hasCliFlag(extraArgs, "--spec-draft-n-max", "--draft-max", "--draft", "--draft-n")) {
                cmd.add(llamaBestDraftMaxFlag);
                cmd.add(String.valueOf(llamaActiveSpecMtpDraftMax));
            }
        } else if (draftFile != null) {
            if (!hasCliFlag(extraArgs, "--spec-draft-model", "--model-draft", "-md")) {
                cmd.add(!llamaBestDraftModelFlag.isEmpty() ? llamaBestDraftModelFlag : "-md");
                cmd.add(draftFile.getAbsolutePath());
            }
            if (!llamaBestDraftMaxFlag.isEmpty()
                    && !hasCliFlag(extraArgs, "--spec-draft-n-max", "--draft-max", "--draft", "--draft-n")) {
                cmd.add(llamaBestDraftMaxFlag);
                cmd.add("6");
            }
        } else if (llamaSpecNgramActive) {
            if (!hasCliFlag(extraArgs, "--spec-type")) {
                cmd.add("--spec-type");
                cmd.add(llamaBestNgramSpecType);
            }
            if (!llamaBestDraftMaxFlag.isEmpty()
                    && !hasCliFlag(extraArgs, "--spec-draft-n-max", "--draft-max", "--draft", "--draft-n")) {
                cmd.add(llamaBestDraftMaxFlag);
                cmd.add("6");
            }
            if (llamaSupportsDraftMinFlag && !hasCliFlag(extraArgs, "--draft-min")) {
                cmd.add("--draft-min");
                cmd.add("1");
            }
            if (llamaSupportsSpecNgramSizeNFlag && !hasCliFlag(extraArgs, "--spec-ngram-size-n")) {
                cmd.add("--spec-ngram-size-n");
                cmd.add("4");
            }
        }

        if (extraArgs != null && !extraArgs.isEmpty()) {
            cmd.addAll(extraArgs);
        }

        ProcessBuilder pb = new ProcessBuilder(cmd);
        configureNativeAcceleratorEnv(pb, accelerator, hexagonDevices, vulkanDisableF16);
        pb.redirectErrorStream(true);
        pb.directory(getContext().getCacheDir());
        Process proc = pb.start();
        llamaProcess = proc;

        final CountDownLatch logDoneLatch = new CountDownLatch(1);
        IO_EXECUTOR.execute(() -> {
            try (BufferedReader br = new BufferedReader(new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) {
                    if (!line.isEmpty()) {
                        pushLlamaLog(line);
                    }
                }
            } catch (Exception ignored) {
                // stream closed on shutdown
            } finally {
                logDoneLatch.countDown();
            }
        });

        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            if (isLlamaLoadCancelled(activeLlamaLoadGen)) {
                forceKillProcessNow(proc);
                stopLlamaInternal();
                return "모델 로딩이 취소되었습니다.";
            }
            if (!proc.isAlive()) {
                try {
                    logDoneLatch.await(1500L, TimeUnit.MILLISECONDS);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
                String tail = getLlamaLogTail();
                llamaLoadedModel = "";
                llamaLoadedPath = "";
                llamaLoadedMmprojPath = "";
                llamaLoadedDraftPath = "";
                llamaSpecNgramActive = false;
                llamaActiveSpecNgramType = "";
                llamaSpecMtpActive = false;
                llamaActiveSpecMtpType = "";
                llamaLoadedMtpModelPath = "";
                llamaActiveSpecMtpDraftMax = 0;
                llamaExtraArgsFallback = false;
                llamaDraftFallback = false;
                llamaMtpFallback = false;
                llamaMemoryPressureWarning = "";
                llamaActiveBackend = "";
                llamaBackendKind = "";
                llamaFallbackReason = "";
                llamaLoadedContextSize = 0;
                llamaEffectiveThreads = 0;
                llamaEffectiveThreadsBatch = 0;
                llamaEffectiveBatchSize = 0;
                llamaEffectiveUbatchSize = 0;
                String exitMsg = tail.isEmpty()
                    ? ("(출력 로그 없음 — 가속기: " + accelerator + ", ngl=" + nglArg + ", kv=" + safeK + ")")
                    : tail;
                return "내장 llama.cpp 서버가 종료되었습니다 (exit " + proc.exitValue() + "): " + exitMsg;
            }
            if (checkLocalHttpOk("http://127.0.0.1:" + port + "/health")) {
                if (isLlamaLoadCancelled(activeLlamaLoadGen)) {
                    forceKillProcessNow(proc);
                    stopLlamaInternal();
                    return "모델 로딩이 취소되었습니다.";
                }
                if (runInferenceSmokeTest) {
                    String smokeErr = probeLlamaInferenceReady(port, proc, 30_000L, parallelSlots);
                    if (smokeErr != null) {
                        String tail = getLlamaLogTail();
                        stopLlamaInternal();
                        return "추론 무결성 검증 실패 (" + smokeErr + "): " + tail;
                    }
                }
                return null;
            }
            Thread.sleep(60);
        }

        forceKillProcessNow(proc);
        stopLlamaInternal();
        return "내장 llama.cpp 모델 로딩 시간 초과 (" + (timeoutMs / 1000L) + "초). 로그: " + getLlamaLogTail();
    }

    private static void deleteTreeQuietly(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteTreeQuietly(child);
                }
            }
        }
        try {
            //noinspection ResultOfMethodCallIgnored
            target.delete();
        } catch (Throwable ignored) {}
    }

    private static boolean hasIdenticalFileInTree(File dir, String fileName, long expectedLen, int depth) {
        if (dir == null || !dir.isDirectory() || depth < 0) return false;
        File direct = new File(dir, fileName);
        if (direct.isFile() && direct.length() == expectedLen) return true;
        if (depth == 0) return false;
        File[] entries = dir.listFiles();
        if (entries == null) return false;
        for (File ent : entries) {
            if (ent.isDirectory() && !ent.getName().startsWith(".")) {
                if (hasIdenticalFileInTree(ent, fileName, expectedLen, depth - 1)) return true;
            }
        }
        return false;
    }

    /**
     * Safely recovers or deduplicates any legacy model files left in internal filesDir/models_fast/
     * so they do not occupy 13GB+ of invisible orphan storage after mobile MoE streaming removal.
     */
    private void reconcileLegacyFastModelsInternal(Context ctx) {
        if (ctx == null) return;
        synchronized (legacyFastModelsLock) {
            File filesDir = ctx.getFilesDir();
            if (filesDir == null) return;
            File legacyBmoeData = new File(filesDir, "bmoe_data");
            if (legacyBmoeData.exists()) {
                deleteTreeQuietly(legacyBmoeData);
            }
            File fastDir = new File(filesDir, "models_fast");
            if (!fastDir.exists() || !fastDir.isDirectory()) return;
            File[] entries = fastDir.listFiles();
            if (entries == null || entries.length == 0) {
                //noinspection ResultOfMethodCallIgnored
                fastDir.delete();
                return;
            }

            List<File> externalRoots = new ArrayList<>();
            File vaultLlmDir = getKoraVaultLlmModelsDir(ctx);
            if (vaultLlmDir != null) externalRoots.add(vaultLlmDir);
            File legacyVaultLlmDir = getLegacyKoraVaultLlmModelsDir(ctx);
            if (legacyVaultLlmDir != null) externalRoots.add(legacyVaultLlmDir);
            File appExt = ctx.getExternalFilesDir(null);
            if (appExt != null) {
                externalRoots.add(new File(appExt, "KoraModels"));
                externalRoots.add(new File(appExt, "imported_models"));
            }
            File extRoot = Environment.getExternalStorageDirectory();
            if (extRoot != null && extRoot.exists()) {
                externalRoots.add(new File(extRoot, "Download/KoraModels"));
                externalRoots.add(new File(extRoot, "Download/RonaAI"));
                externalRoots.add(new File(extRoot, "Download"));
                externalRoots.add(new File(extRoot, "Documents"));
                externalRoots.add(new File(extRoot, "RonaAI"));
                externalRoots.add(new File(extRoot, "KoraStudio"));
                externalRoots.add(new File(extRoot, "Models"));
                externalRoots.add(new File(extRoot, "models"));
            }

            File recoveryDir = null;
            if (vaultLlmDir != null && (vaultLlmDir.isDirectory() || vaultLlmDir.mkdirs()) && vaultLlmDir.canWrite()) {
                recoveryDir = vaultLlmDir;
            } else if (appExt != null) {
                File fallbackExt = new File(appExt, "KoraModels");
                if ((fallbackExt.isDirectory() || fallbackExt.mkdirs()) && fallbackExt.canWrite()) {
                    recoveryDir = fallbackExt;
                }
            }

            for (File f : entries) {
                if (f == null || !f.exists()) continue;
                if (f.isDirectory()) {
                    File[] sub = f.listFiles();
                    if (sub == null || sub.length == 0) {
                        //noinspection ResultOfMethodCallIgnored
                        f.delete();
                    }
                    continue;
                }
                String name = f.getName();
                String lower = name.toLowerCase(Locale.ROOT);
                if (lower.endsWith(".part") || lower.endsWith(".tmp")) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                    continue;
                }
                long fileLen = f.length();
                if (fileLen <= 0L) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                    continue;
                }

                boolean alreadyExternal = false;
                for (File root : externalRoots) {
                    if (root != null && root.isDirectory() && hasIdenticalFileInTree(root, name, fileLen, 2)) {
                        alreadyExternal = true;
                        break;
                    }
                }
                if (alreadyExternal) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                    continue;
                }

                if (recoveryDir == null) continue;
                try {
                    StatFs sf = new StatFs(recoveryDir.getAbsolutePath());
                    long required = fileLen + (512L * 1024L * 1024L);
                    if (sf.getAvailableBytes() < required) continue;
                } catch (Throwable ignored) {
                    continue;
                }

                File destFile = new File(recoveryDir, name);
                if (destFile.exists() && destFile.length() != fileLen) {
                    int dot = name.lastIndexOf('.');
                    String stem = dot > 0 ? name.substring(0, dot) : name;
                    String ext = dot > 0 ? name.substring(dot) : "";
                    destFile = new File(recoveryDir, stem + "-recovered" + ext);
                }
                File partFile = new File(recoveryDir, destFile.getName() + ".recover.part");
                if (partFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    partFile.delete();
                }
                boolean copiedOk = false;
                try (FileInputStream fis = new FileInputStream(f);
                     FileOutputStream fos = new FileOutputStream(partFile)) {
                    byte[] buf = new byte[4 * 1024 * 1024];
                    int n;
                    while ((n = fis.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                    }
                    fos.flush();
                    try { fos.getFD().sync(); } catch (Throwable ignored) {}
                    copiedOk = partFile.length() == fileLen;
                } catch (Throwable ignored) {
                    copiedOk = false;
                }
                if (copiedOk && partFile.renameTo(destFile) && destFile.isFile() && destFile.length() == fileLen) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                } else if (partFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    partFile.delete();
                }
            }

            File[] remain = fastDir.listFiles();
            if (remain == null || remain.length == 0) {
                //noinspection ResultOfMethodCallIgnored
                fastDir.delete();
            }
        }
    }

    private boolean isLlamaLoadCancelled(long expectedGeneration) {
        return llamaLoadGeneration.get() != expectedGeneration;
    }

    private void forceKillProcessNow(Process p) {
        if (p == null) return;
        try { p.getOutputStream().close(); } catch (Throwable ignored) {}
        try { p.getInputStream().close(); } catch (Throwable ignored) {}
        try { p.getErrorStream().close(); } catch (Throwable ignored) {}
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                p.destroyForcibly();
            } else {
                p.destroy();
            }
        } catch (Throwable ignored) {
            // ignore
        }
    }

    private void cancelActiveLlamaLoadingImmediately() {
        llamaLoadGeneration.incrementAndGet();
        Process p = llamaProcess;
        if (p != null && (llamaLoadInFlight.get() || p.isAlive())) {
            forceKillProcessNow(p);
        }
    }

    @PluginMethod
    public void cancelLlamaLoad(PluginCall call) {
        cancelActiveLlamaLoadingImmediately();
        IO_EXECUTOR.execute(() -> {
            synchronized (engineSwitchLock) {
                stopLlamaInternal();
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void stopLlamaServer(PluginCall call) {
        cancelActiveLlamaLoadingImmediately();
        IO_EXECUTOR.execute(() -> {
            synchronized (engineSwitchLock) {
                stopLlamaInternal();
                System.gc();
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void unloadAllLocalEngines(PluginCall call) {
        cancelActiveLlamaLoadingImmediately();
        final boolean excludeAiCore = safeBool(call, "excludeAiCore", false);
        final boolean excludeSd = safeBool(call, "excludeSd", false);
        final boolean forceMemoryReclaim = safeBool(call, "forceMemoryReclaim", false);
        ENGINE_LIFECYCLE_EXECUTOR.execute(() -> {
            List<String> unloaded = ensureAllLocalEnginesUnloadedInternal(
                "plugin.unloadAllLocalEngines",
                excludeAiCore,
                excludeSd,
                null,
                forceMemoryReclaim
            );
            MemoryStats after = readRealMemoryStats();
            JSArray arr = new JSArray();
            for (String s : unloaded) arr.put(s);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("unloadedEngines", arr);
            ret.put("llamaRunning", llamaProcess != null && llamaProcess.isAlive());
            ret.put("liteRtLoaded", liteRtRuntime.isLoaded());
            ret.put("aiCoreLoaded", aiCoreBridge.isLoaded());
            populateHardwareMetrics(ret, after);
            call.resolve(ret);
        });
    }

    private List<String> ensureAllLocalEnginesUnloadedInternal(String reason) {
        return ensureAllLocalEnginesUnloadedInternal(reason, false, false, null, false);
    }

    private List<String> ensureAllLocalEnginesUnloadedInternal(String reason, Context ctxOverride) {
        return ensureAllLocalEnginesUnloadedInternal(reason, false, false, ctxOverride, false);
    }

    private List<String> ensureAllLocalEnginesUnloadedInternal(
        String reason,
        boolean excludeAiCore,
        Context ctxOverride
    ) {
        return ensureAllLocalEnginesUnloadedInternal(reason, excludeAiCore, false, ctxOverride, false);
    }

    private List<String> ensureAllLocalEnginesUnloadedInternal(
        String reason,
        boolean excludeAiCore,
        boolean excludeSd,
        Context ctxOverride
    ) {
        return ensureAllLocalEnginesUnloadedInternal(reason, excludeAiCore, excludeSd, ctxOverride, false);
    }

    private List<String> ensureAllLocalEnginesUnloadedInternal(
        String reason,
        boolean excludeAiCore,
        boolean excludeSd,
        Context ctxOverride,
        boolean forceMemoryReclaim
    ) {
        return ensureAllLocalEnginesUnloadedInternal(
            reason,
            excludeAiCore,
            excludeSd,
            false,
            false,
            false,
            ctxOverride,
            forceMemoryReclaim
        );
    }

    private List<String> ensureAllLocalEnginesUnloadedInternal(
        String reason,
        boolean excludeAiCore,
        boolean excludeSd,
        boolean excludeLlama,
        boolean excludeLiteRt,
        boolean excludeEmbedding,
        Context ctxOverride,
        boolean forceMemoryReclaim
    ) {
        List<String> unloaded = new ArrayList<>();
        synchronized (engineSwitchLock) {
            final boolean hasLlama = !excludeLlama && llamaProcess != null && llamaProcess.isAlive();
            final boolean hasSd = !excludeSd && sdProcess != null && sdProcess.isAlive();
            final boolean hasLiteRt = !excludeLiteRt && liteRtRuntime.isLoaded();
            final boolean hasEmbedding = !excludeEmbedding && !isEmbeddingGemmaBusy() && embeddingGemmaEngine.isLoaded();
            final boolean hasAiCore = !excludeAiCore && aiCoreBridge.isLoaded();
            final boolean hasMlKit = !excludeAiCore && mlKitBridge != null;
            if (!hasLlama && !hasSd && !hasLiteRt && !hasEmbedding && !hasAiCore && !hasMlKit) {
                // Fast-path: no active local engine requires unloading or memory sleep
                return unloaded;
            }

            final long preAvailBytes = readRealMemoryStats().availBytes;
            String prevLlamaName = llamaLoadedModel;
            if (!excludeLlama && stopLlamaInternal()) {
                unloaded.add(prevLlamaName.isEmpty() ? "llama.cpp" : prevLlamaName);
            }
            String prevSdName = sdLoadedModel;
            if (!excludeSd && stopSdInternal()) {
                unloaded.add(prevSdName.isEmpty() ? "stable-diffusion.cpp" : prevSdName);
            }
            String prevLiteRtName = liteRtRuntime.getLoadedModel();
            if (!excludeLiteRt && unloadLiteRtInternal()) {
                unloaded.add(prevLiteRtName.isEmpty() ? "LiteRT-LM" : prevLiteRtName);
            }
            if (!excludeEmbedding && !isEmbeddingGemmaBusy() && embeddingGemmaEngine.unload()) {
                unloaded.add("EmbeddingGemma 2");
            }
            if (!excludeAiCore && aiCoreBridge.unload()) {
                unloaded.add("AICore (" + aiCoreBridge.getCachedModelName() + ")");
            }
            if (!excludeAiCore && mlKitBridge != null) {
                List<String> relMlKit = mlKitBridge.releaseFeature("all");
                for (String rf : relMlKit) {
                    if (!"prompt".equals(rf)) {
                        unloaded.add("MLKit:" + rf);
                    }
                }
            }

            if (unloaded.isEmpty() && !forceMemoryReclaim) {
                return unloaded;
            }

            if (!unloaded.isEmpty() || forceMemoryReclaim) {
                try {
                    if (getActivity() instanceof MainActivity) {
                        ((MainActivity) getActivity()).clearRuntimeCaches();
                    }
                    if (getActivity() != null && getBridge() != null && getBridge().getWebView() != null) {
                        getActivity().runOnUiThread(() -> {
                            try {
                                getBridge().getWebView().clearCache(false);
                            } catch (Throwable ignored) {
                                // Best-effort WebView decode cache trim
                            }
                        });
                    }
                } catch (Throwable ignored) {
                    // Ignore bridge cache trim errors
                }

                if (forceMemoryReclaim) {
                    sweepNonEssentialBackgroundApps();
                }

                // Trigger native finalizers + GC and adaptively poll MemAvailable in 50ms slices
                System.runFinalization();
                Runtime.getRuntime().gc();
                System.gc();
                long procDeadline = System.currentTimeMillis() + 500L;
                while (System.currentTimeMillis() < procDeadline) {
                    Process p = llamaProcess;
                    Process sdp = sdProcess;
                    boolean llamaGone = excludeLlama || (p == null || !p.isAlive());
                    boolean sdGone = excludeSd || (sdp == null || !sdp.isAlive());
                    boolean liteRtGone = excludeLiteRt || !liteRtRuntime.isLoaded();
                    boolean aiCoreGone = excludeAiCore || !aiCoreBridge.isLoaded();
                    if (llamaGone && sdGone && liteRtGone && aiCoreGone) {
                        break;
                    }
                    try {
                        Thread.sleep(50L);
                    } catch (InterruptedException ignored) {
                        Thread.currentThread().interrupt();
                        break;
                    }
                }
                if (!unloaded.isEmpty()) {
                    long reclaimDeadline = System.currentTimeMillis() + 350L;
                    long prevSampleAvail = preAvailBytes;
                    int stableSamples = 0;
                    while (System.currentTimeMillis() < reclaimDeadline) {
                        long curAvail = readRealMemoryStats().availBytes;
                        if (preAvailBytes > 0L && (curAvail - preAvailBytes) >= (32L * 1024L * 1024L)) {
                            break;
                        }
                        if (curAvail <= prevSampleAvail + (4L * 1024L * 1024L)) {
                            stableSamples += 1;
                            if (stableSamples >= 2) {
                                break;
                            }
                        } else {
                            stableSamples = 0;
                        }
                        prevSampleAvail = curAvail;
                        try {
                            Thread.sleep(50L);
                        } catch (InterruptedException ignored) {
                            Thread.currentThread().interrupt();
                            break;
                        }
                    }
                }
            }
        }
        return unloaded;
    }

    private static String safeTrimStr(String s) {
        return s != null ? s.trim() : "";
    }

    private static String normalizeSdGgmlWeightType(String raw) {
        String trimmed = safeTrimStr(raw);
        if (trimmed.isEmpty() || "default".equalsIgnoreCase(trimmed)) {
            return "";
        }
        String lower = trimmed.toLowerCase(Locale.ROOT);
        switch (lower) {
            case "f32":
            case "fp32":
                return "f32";
            case "f16":
            case "fp16":
                return "f16";
            case "bf16":
                return "bf16";
            case "q8_0":
            case "q8":
                return "q8_0";
            case "q6_k":
                return "q6_K";
            case "q5_k":
                return "q5_K";
            case "q5_1":
                return "q5_1";
            case "q5_0":
                return "q5_0";
            case "q4_k":
                return "q4_K";
            case "q4_1":
                return "q4_1";
            case "q4_0":
            case "q4":
                return "q4_0";
            case "q3_k":
                return "q3_K";
            case "q2_k":
                return "q2_K";
            case "iq4_xs":
                return "iq4_xs";
            case "iq4_nl":
                return "iq4_nl";
            case "fp8_e4m3":
                return "fp8_e4m3";
            case "fp8_e5m2":
                return "fp8_e5m2";
            default:
                return trimmed;
        }
    }

    private static boolean isQuantizedGgufWeightType(String normalizedWeightType) {
        if (normalizedWeightType == null || normalizedWeightType.isEmpty()) return false;
        switch (normalizedWeightType) {
            case "q4_0":
            case "q4_1":
            case "q5_0":
            case "q5_1":
            case "q8_0":
            case "q2_K":
            case "q3_K":
            case "q4_K":
            case "q5_K":
            case "q6_K":
            case "iq4_xs":
            case "iq4_nl":
                return true;
            default:
                return false;
        }
    }

    private static boolean isSupportedSdConvertWeightType(String normalizedWeightType) {
        if (isQuantizedGgufWeightType(normalizedWeightType)) return true;
        return "f16".equals(normalizedWeightType)
            || "bf16".equals(normalizedWeightType)
            || "f32".equals(normalizedWeightType);
    }

    private static boolean isConvertibleSourceModelPath(String path) {
        String lower = safeTrimStr(path).toLowerCase(Locale.ROOT);
        if (lower.isEmpty() || lower.endsWith(".gguf")) return false;
        return lower.endsWith(".safetensors")
            || lower.endsWith(".sft")
            || lower.endsWith(".ckpt")
            || lower.endsWith(".pt")
            || lower.endsWith(".pth")
            || lower.endsWith(".bin");
    }

    private static String canonicalPathOrAbs(File file) {
        if (file == null) return "";
        try {
            return file.getCanonicalPath();
        } catch (IOException e) {
            return file.getAbsolutePath();
        }
    }

    private static void copyFileWithTempAtomic(File src, File dst) throws IOException {
        File parent = dst.getParentFile();
        if (parent != null && !parent.exists()) {
            //noinspection ResultOfMethodCallIgnored
            parent.mkdirs();
        }
        File tmp = new File(parent, "." + dst.getName() + ".part");
        if (tmp.exists()) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
        byte[] buf = new byte[256 * 1024];
        try (InputStream in = new BufferedInputStream(new FileInputStream(src), buf.length);
             OutputStream out = new BufferedOutputStream(new FileOutputStream(tmp), buf.length)) {
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            out.flush();
        } catch (IOException ex) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw ex;
        }
        if (dst.exists() && !dst.delete()) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw new IOException("기존 대상 파일 덮어쓰기 실패: " + dst.getAbsolutePath());
        }
        if (!tmp.renameTo(dst)) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw new IOException("임시 파일 이름 변경 실패: " + dst.getAbsolutePath());
        }
    }

    private File buildConvertedGgufTargetFile(File srcFile, String normalizedWeightType, File sdVaultRoot) {
        String name = srcFile.getName();
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String suffix = "-" + normalizedWeightType + ".gguf";
        String outName = sanitizeVaultModelFileName(stem + suffix, "model" + suffix);

        if (sdVaultRoot != null) {
            ensureNoMediaFile(getKoraVaultRoot(getContext()), false);
            ensureNoMediaFile(sdVaultRoot, false);
            File ckptDir = new File(sdVaultRoot, "checkpoints");
            if (!ckptDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                ckptDir.mkdirs();
            }
            ensureNoMediaFile(ckptDir, false);
            return new File(ckptDir, outName);
        }
        File parent = srcFile.getParentFile();
        if (parent != null && parent.isDirectory() && parent.canWrite()) {
            return new File(parent, outName);
        }
        return new File(parent != null ? parent : srcFile, outName);
    }

    private File findExistingConvertedGgufFile(
        File srcFile,
        String normalizedWeightType,
        File sdVaultRoot,
        File legacySdVaultRoot,
        long minBytes
    ) {
        if (srcFile == null || normalizedWeightType == null || normalizedWeightType.isEmpty()) {
            return null;
        }
        String name = srcFile.getName();
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String suffix = "-" + normalizedWeightType + ".gguf";
        String outName = sanitizeVaultModelFileName(stem + suffix, "model" + suffix);

        File[] candidates = new File[] {
            buildConvertedGgufTargetFile(srcFile, normalizedWeightType, sdVaultRoot),
            legacySdVaultRoot != null ? new File(new File(legacySdVaultRoot, "checkpoints"), outName) : null,
            srcFile.getParentFile() != null ? new File(srcFile.getParentFile(), outName) : null
        };
        for (File cand : candidates) {
            if (validateConvertedGgufFile(cand, minBytes)) {
                return cand;
            }
        }
        return null;
    }

    private long deleteConvertedSourceIfInVault(Context ctx, File inputFile, File outputFile, long minValidBytes) {
        if (ctx == null || inputFile == null || outputFile == null) return 0L;
        if (!inputFile.isFile() || !outputFile.isFile()) return 0L;
        if (canonicalPathOrAbs(inputFile).equals(canonicalPathOrAbs(outputFile))) return 0L;
        if (!isConvertibleSourceModelPath(inputFile.getName())) return 0L;
        if (!validateConvertedGgufFile(outputFile, minValidBytes)) return 0L;

        File sdVaultRoot = getKoraVaultSdModelsDir(ctx);
        File legacySdVaultRoot = getLegacyKoraVaultSdModelsDir(ctx);
        boolean inVault = (sdVaultRoot != null && isWithinDirectory(inputFile, sdVaultRoot))
            || (legacySdVaultRoot != null && isWithinDirectory(inputFile, legacySdVaultRoot));
        if (!inVault) return 0L;

        long len = inputFile.length();
        if (inputFile.delete()) {
            return Math.max(0L, len);
        }
        return 0L;
    }

    private List<String> stageSdLoraFilesIntoDir(JSArray loraPaths, File sdVaultRoot, String effLoraDir) {
        List<String> staged = new ArrayList<>();
        if (loraPaths == null || loraPaths.length() == 0 || effLoraDir == null || effLoraDir.isEmpty()) {
            return staged;
        }
        File loraDirFile = new File(effLoraDir);
        if (!loraDirFile.exists()) {
            //noinspection ResultOfMethodCallIgnored
            loraDirFile.mkdirs();
        }
        ensureNoMediaFile(loraDirFile, false);
        String canonicalLoraRoot = canonicalPathOrAbs(loraDirFile);

        for (int i = 0; i < loraPaths.length(); i++) {
            String raw = "";
            try {
                raw = safeTrimStr(loraPaths.getString(i));
            } catch (Exception ignored) {
                continue;
            }
            if (raw.isEmpty()) continue;

            String resolved = resolveSdInputPath(raw, sdVaultRoot, "loras", effLoraDir);
            if (resolved == null || resolved.isEmpty()) continue;
            File srcFile = new File(resolved);
            if (!srcFile.isFile() || !srcFile.canRead()) continue;

            String canonicalSrc = canonicalPathOrAbs(srcFile);
            if (canonicalSrc.equals(canonicalLoraRoot) || canonicalSrc.startsWith(canonicalLoraRoot + File.separator)) {
                staged.add(canonicalSrc);
                continue;
            }

            String safeName = sanitizeVaultModelFileName(srcFile.getName(), "lora_" + i + ".safetensors");
            File destFile = new File(loraDirFile, safeName);
            try {
                if (!destFile.isFile() || destFile.length() != srcFile.length()) {
                    copyFileWithTempAtomic(srcFile, destFile);
                }
                staged.add(canonicalPathOrAbs(destFile));
            } catch (Exception ignored) {
                // keep going so other LoRAs or already-staged vault files still work
            }
        }
        return staged;
    }

    private static final class SdConvertOutcome {
        final File outputFile;
        final boolean skipped;
        final String logTail;
        final boolean sourceDeleted;
        final long freedSourceBytes;

        SdConvertOutcome(File outputFile, boolean skipped, String logTail, boolean sourceDeleted, long freedSourceBytes) {
            this.outputFile = outputFile;
            this.skipped = skipped;
            this.logTail = logTail;
            this.sourceDeleted = sourceDeleted;
            this.freedSourceBytes = freedSourceBytes;
        }
    }

    private static boolean validateConvertedGgufFile(File ggufFile, long minBytes) {
        if (ggufFile == null || !ggufFile.isFile() || !ggufFile.canRead()) return false;
        long floor = Math.max(1024L * 1024L, minBytes);
        if (ggufFile.length() < floor || ggufFile.length() < 24L) return false;
        byte[] hdr = new byte[24];
        try (RandomAccessFile raf = new RandomAccessFile(ggufFile, "r")) {
            raf.readFully(hdr);
        } catch (Exception e) {
            return false;
        }
        // GGUF magic: 'G' 'G' 'U' 'F'
        if (hdr[0] != 0x47 || hdr[1] != 0x47 || hdr[2] != 0x55 || hdr[3] != 0x46) {
            return false;
        }
        int version = (hdr[4] & 0xFF)
            | ((hdr[5] & 0xFF) << 8)
            | ((hdr[6] & 0xFF) << 16)
            | ((hdr[7] & 0xFF) << 24);
        if (version < 2 || version > 3) {
            return false;
        }
        long tensorCount = 0L;
        long kvCount = 0L;
        for (int i = 0; i < 8; i++) {
            tensorCount |= ((long) (hdr[8 + i] & 0xFF)) << (i * 8);
            kvCount |= ((long) (hdr[16 + i] & 0xFF)) << (i * 8);
        }
        return tensorCount > 0L && tensorCount < 1_000_000L && kvCount >= 0L && kvCount < 1_000_000L;
    }

    private static String buildDefaultSdConvertTensorRules(String normalizedWeightType) {
        if (!isQuantizedGgufWeightType(normalizedWeightType)) {
            return "";
        }
        // Preserve sensitive latent input/output patch embedders, timestep embeddings, and DiT modulation/adapter layers
        // in F32/F16 (MOSS-Image 128-ch video_embedder/final_linear_video, FLUX.2 prelude/modulation, Anima llm_adapter/final_layer)
        return "(^|\\.)time_embedding\\.=f32,"
            + "(^|\\.)video_embedder\\.=f16,"
            + "(^|\\.)final_linear_video\\.=f16,"
            + "(^|\\.)shared_block_modulation\\.=f16,"
            + "(^|\\.)video_head_modulation\\.=f16,"
            + "(^|\\.)text_embedder\\.proj\\.=f16,"
            + "(^|\\.)emb_in\\.=f16,"
            + "(^|\\.)ref_time_in\\.=f16,"
            + "(^|\\.)stream_modulation\\.=f16,"
            + "(^|\\.)adaLN_modulation\\.=f16,"
            + "(^|\\.)llm_adapter\\.=f16,"
            + "(^|\\.)t_embedder\\.=f16,"
            + "(^|\\.)final_layer\\.=f16";
    }

    private static int parseSdConvertPercent(String line) {
        if (line == null || line.isEmpty()) return -1;
        Matcher pctMatcher = Pattern.compile("(\\d{1,3})(?:\\.\\d+)?\\s*%").matcher(line);
        if (pctMatcher.find()) {
            try {
                int v = Integer.parseInt(pctMatcher.group(1));
                if (v >= 0 && v <= 100) return v;
            } catch (Exception ignored) {}
        }
        Matcher fracMatcher = Pattern.compile("\\b(\\d{1,5})\\s*/\\s*(\\d{1,5})\\b").matcher(line);
        if (fracMatcher.find()) {
            try {
                int cur = Integer.parseInt(fracMatcher.group(1));
                int total = Integer.parseInt(fracMatcher.group(2));
                if (total > 0 && cur >= 0 && cur <= total) {
                    return Math.min(100, Math.max(0, (int) Math.round((cur * 100.0) / total)));
                }
            } catch (Exception ignored) {}
        }
        return -1;
    }

    private void emitSdConvertProgress(
        String stage,
        String weightType,
        String inputPath,
        String outputPath,
        String line,
        int percent,
        String error
    ) {
        try {
            JSObject evt = new JSObject();
            evt.put("stage", stage != null ? stage : "progress");
            evt.put("weightType", weightType != null ? weightType : "");
            evt.put("inputPath", inputPath != null ? inputPath : "");
            if (outputPath != null && !outputPath.isEmpty()) {
                evt.put("outputPath", outputPath);
            }
            if (line != null && !line.isEmpty()) {
                evt.put("line", line);
            }
            if (percent >= 0) {
                evt.put("percent", percent);
            }
            if (error != null && !error.isEmpty()) {
                evt.put("error", error);
            }
            notifyListeners("sdModelConvertProgress", evt);
        } catch (Exception ignored) {}
    }

    private static long getAvailableDiskBytesForDir(File dir) {
        File target = dir;
        while (target != null && !target.exists()) {
            target = target.getParentFile();
        }
        if (target == null) return -1L;
        try {
            StatFs sf = new StatFs(target.getAbsolutePath());
            long avail = sf.getAvailableBytes();
            if (avail >= 0L) return avail;
        } catch (Throwable ignored) {}
        try {
            long usable = target.getUsableSpace();
            if (usable >= 0L) return usable;
        } catch (Throwable ignored) {}
        return -1L;
    }

    private SdConvertOutcome convertSdModelInternal(
        File sdCliBin,
        File inputFile,
        File outputFile,
        String normalizedWeightType,
        String tensorTypeRules,
        int threads,
        boolean overwrite
    ) throws Exception {
        final String inputAbsPath = canonicalPathOrAbs(inputFile);
        if (!isSupportedSdConvertWeightType(normalizedWeightType)) {
            String errMsg = "GGUF 변환에 지원되지 않는 양자화 포맷입니다: " + normalizedWeightType;
            emitSdConvertProgress("error", normalizedWeightType, inputAbsPath, "", "", -1, errMsg);
            throw new IllegalArgumentException(errMsg);
        }
        final long minValidBytes = Math.max(1024L * 1024L, Math.min(16L * 1024L * 1024L, inputFile.length() / 16L));
        if (!overwrite && outputFile.isFile()) {
            if (validateConvertedGgufFile(outputFile, minValidBytes)) {
                long freedExisting = deleteConvertedSourceIfInVault(getContext(), inputFile, outputFile, minValidBytes);
                String reusePath = canonicalPathOrAbs(outputFile);
                emitSdConvertProgress("completed", normalizedWeightType, inputAbsPath, reusePath,
                    "기존 변환 GGUF 파일 재사용: " + outputFile.getName(), 100, "");
                return new SdConvertOutcome(
                    outputFile,
                    true,
                    "기존 변환 GGUF 파일 재사용: " + outputFile.getAbsolutePath(),
                    freedExisting > 0L,
                    freedExisting
                );
            }
            //noinspection ResultOfMethodCallIgnored
            outputFile.delete();
        }
        if (sdCliBin == null || !sdCliBin.exists() || !sdCliBin.canExecute()) {
            String errMsg = "내장 GGUF 변환 바이너리(libsd_cli.so)가 현재 APK에 포함되어 있지 않습니다.";
            emitSdConvertProgress("error", normalizedWeightType, inputAbsPath, "", "", -1, errMsg);
            throw new IllegalStateException(errMsg);
        }
        File outParent = outputFile.getParentFile();
        if (outParent != null && !outParent.exists()) {
            //noinspection ResultOfMethodCallIgnored
            outParent.mkdirs();
        }
        if (outParent != null) {
            ensureNoMediaFile(outParent, false);
        }

        final File workDir = outParent != null ? outParent : getContext().getCacheDir();
        final long startTs = System.currentTimeMillis();
        final String tmpName = ".kora_convert_" + startTs + "_" + outputFile.getName();
        final File tmpOut = new File(workDir,
            tmpName.toLowerCase(Locale.ROOT).endsWith(".gguf") ? tmpName : (tmpName + ".gguf"));
        if (tmpOut.exists()) {
            //noinspection ResultOfMethodCallIgnored
            tmpOut.delete();
        }

        // Fast header-only inspection for .safetensors / .sft inputs:
        // zero overhead when no I8 tensors exist; strict format validation + streaming BF16 dequant when I8 is present.
        SafetensorsInt8Dequantizer.InspectionResult int8Inspection = null;
        if (SafetensorsInt8Dequantizer.isSafetensorsPath(inputAbsPath)) {
            try {
                int8Inspection = SafetensorsInt8Dequantizer.inspect(inputFile);
            } catch (Exception ex) {
                String inspectErr = ex.getMessage() != null && !ex.getMessage().isEmpty()
                    ? ex.getMessage()
                    : ("INT8 Safetensors 헤더 검사 실패: " + ex.toString());
                emitSdConvertProgress("error", normalizedWeightType, inputAbsPath, "", "", -1, inspectErr);
                throw ex;
            }
        }
        final boolean needsInt8Preprocess = int8Inspection != null && int8Inspection.hasInt8Tensors;
        final File dequantTmpFile = needsInt8Preprocess
            ? new File(
                workDir,
                "." + sanitizeVaultModelFileName(inputFile.getName(), "model") + "_" + startTs + ".dequant_bf16.tmp.safetensors"
            )
            : null;
        final String effectiveModelInputPath = dequantTmpFile != null
            ? dequantTmpFile.getAbsolutePath()
            : inputAbsPath;

        final int convThreads = Math.max(1, Math.min(4, threads));
        final String effTensorRules = (tensorTypeRules != null && !tensorTypeRules.trim().isEmpty())
            ? tensorTypeRules.trim()
            : buildDefaultSdConvertTensorRules(normalizedWeightType);

        KoraKeepAliveService.acquireTask(getContext(), "sd_convert");
        emitSdConvertProgress(
            "started",
            normalizedWeightType,
            inputAbsPath,
            outputFile.getAbsolutePath(),
            needsInt8Preprocess
                ? ("INT8 모델 감지 — BF16 역양자화 전처리 후 GGUF(" + normalizedWeightType + ") 변환 시작: " + inputFile.getName())
                : ("GGUF(" + normalizedWeightType + ") 양자화 변환 시작: " + inputFile.getName()),
            0,
            ""
        );
        try {
            if (needsInt8Preprocess && dequantTmpFile != null) {
                final long availBytes = getAvailableDiskBytesForDir(workDir);
                final AtomicInteger lastPrePct = new AtomicInteger(-1);
                final String preWeightType = normalizedWeightType;
                final String preInputPath = inputAbsPath;
                try {
                    SafetensorsInt8Dequantizer.DequantizeSummary preSummary = SafetensorsInt8Dequantizer.dequantizeToBf16(
                        inputFile,
                        dequantTmpFile,
                        int8Inspection,
                        availBytes,
                        (pct, doneTensors, totalTensors, writtenBytes, totalBytes, status) -> {
                            int overallPct = Math.min(50, Math.max(0, (int) Math.round(pct * 0.50)));
                            if (overallPct != lastPrePct.getAndSet(overallPct)) {
                                emitSdConvertProgress("progress", preWeightType, preInputPath, "", status, overallPct, "");
                            }
                        }
                    );
                    emitSdConvertProgress(
                        "progress",
                        normalizedWeightType,
                        inputAbsPath,
                        "",
                        "INT8 → BF16 역양자화 완료 (" + preSummary.int8TensorCount + "개 텐서, "
                            + String.join(", ", preSummary.detectedFormats) + ") — GGUF(" + normalizedWeightType + ") 변환 시작",
                        50,
                        ""
                    );
                } catch (Exception preEx) {
                    String preErr = preEx.getMessage() != null && !preEx.getMessage().isEmpty()
                        ? preEx.getMessage()
                        : ("INT8 → BF16 역양자화 전처리 실패: " + preEx.toString());
                    emitSdConvertProgress("error", normalizedWeightType, inputAbsPath, "", "", -1, preErr);
                    throw preEx;
                }
            }

            List<String> cmd = new ArrayList<>();
            cmd.add(sdCliBin.getAbsolutePath());
            cmd.add("-M");
            cmd.add("convert");
            cmd.add("-m");
            cmd.add(effectiveModelInputPath);
            cmd.add("--type");
            cmd.add(normalizedWeightType);
            cmd.add("-o");
            cmd.add(tmpOut.getAbsolutePath());
            cmd.add("-t");
            cmd.add(String.valueOf(convThreads));
            if (!effTensorRules.isEmpty()) {
                cmd.add("--tensor-type-rules");
                cmd.add(effTensorRules);
            }

            ProcessBuilder pb = new ProcessBuilder(cmd);
            configureNativeAcceleratorEnv(pb, "cpu", 1, false);
            // Disable direct Android OpenCL dlopen wrapper during CPU GGUF quantization to prevent ~300MB RAM spike / driver abort
            pb.environment().put("KORA_OPENCL_DISABLE", "1");
            pb.redirectErrorStream(true);
            pb.directory(getContext().getCacheDir());

            final Process proc = pb.start();
            final List<String> logs = Collections.synchronizedList(new ArrayList<>());
            final CountDownLatch logDone = new CountDownLatch(1);
            final String evtWeightType = normalizedWeightType;
            final String evtInputPath = inputAbsPath;
            final boolean usedInt8Preprocess = needsInt8Preprocess;
            IO_EXECUTOR.execute(() -> {
                try (BufferedReader br = new BufferedReader(new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) {
                        if (!line.isEmpty()) {
                            synchronized (logs) {
                                if (logs.size() >= 120) {
                                    logs.remove(0);
                                }
                                logs.add(line);
                            }
                            String lowerLine = line.toLowerCase(Locale.ROOT);
                            int rawPct = parseSdConvertPercent(line);
                            int mappedPct = rawPct >= 0
                                ? (usedInt8Preprocess ? Math.min(99, 50 + (int) Math.round(rawPct * 0.50)) : rawPct)
                                : -1;
                            if (mappedPct >= 0
                                    || lowerLine.contains("convert")
                                    || lowerLine.contains("tensor")
                                    || lowerLine.contains("quant")
                                    || lowerLine.contains("saving")
                                    || lowerLine.contains("error")
                                    || lowerLine.contains("warn")) {
                                emitSdConvertProgress("progress", evtWeightType, evtInputPath, "", line, mappedPct, "");
                            }
                        }
                    }
                } catch (Exception ignored) {
                    // closed on exit
                } finally {
                    logDone.countDown();
                }
            });

            boolean finished;
            try {
                finished = proc.waitFor(1_200_000L, TimeUnit.MILLISECONDS);
            } catch (InterruptedException ie) {
                try { proc.destroyForcibly(); } catch (Throwable ignored) {}
                Thread.currentThread().interrupt();
                String cancelErr = "GGUF 양자화 변환이 중단되었습니다.";
                emitSdConvertProgress("error", normalizedWeightType, inputAbsPath, "", "", -1, cancelErr);
                throw new IllegalStateException(cancelErr, ie);
            }
            if (!finished) {
                try { proc.destroyForcibly(); } catch (Throwable ignored) {}
                //noinspection ResultOfMethodCallIgnored
                tmpOut.delete();
                String timeoutErr = "GGUF 양자화 변환 시간이 20분을 초과하여 중단되었습니다.";
                emitSdConvertProgress("error", normalizedWeightType, inputAbsPath, "", "", -1, timeoutErr);
                throw new IllegalStateException(timeoutErr);
            }
            try {
                logDone.await(2000L, TimeUnit.MILLISECONDS);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
            StringBuilder tailSb = new StringBuilder();
            synchronized (logs) {
                int start = Math.max(0, logs.size() - 25);
                for (int i = start; i < logs.size(); i++) {
                    if (tailSb.length() > 0) tailSb.append('\n');
                    tailSb.append(logs.get(i));
                }
            }
            String logTail = tailSb.toString();

            int exit = proc.exitValue();
            if (exit != 0 || !validateConvertedGgufFile(tmpOut, minValidBytes)) {
                //noinspection ResultOfMethodCallIgnored
                tmpOut.delete();
                String failErr = "sd-cli GGUF 변환 실패 또는 손상된 출력 감지 (exit " + exit + "): " + (logTail.isEmpty() ? "(출력 없음)" : logTail);
                emitSdConvertProgress("error", normalizedWeightType, inputAbsPath, "", "", -1, failErr);
                throw new IllegalStateException(failErr);
            }

            if (outputFile.exists() && !outputFile.delete()) {
                //noinspection ResultOfMethodCallIgnored
                tmpOut.delete();
                String delErr = "기존 출력 GGUF 파일을 삭제할 수 없습니다: " + outputFile.getAbsolutePath();
                emitSdConvertProgress("error", normalizedWeightType, inputAbsPath, "", "", -1, delErr);
                throw new IOException(delErr);
            }
            if (!tmpOut.renameTo(outputFile)) {
                try {
                    copyFileWithTempAtomic(tmpOut, outputFile);
                    //noinspection ResultOfMethodCallIgnored
                    tmpOut.delete();
                } catch (IOException ex) {
                    //noinspection ResultOfMethodCallIgnored
                    tmpOut.delete();
                    emitSdConvertProgress("error", normalizedWeightType, inputAbsPath, "", "", -1,
                        ex.getMessage() != null ? ex.getMessage() : "GGUF 출력 이동 실패");
                    throw ex;
                }
            }
            long freedSourceBytes = deleteConvertedSourceIfInVault(getContext(), inputFile, outputFile, minValidBytes);
            emitSdConvertProgress(
                "completed",
                normalizedWeightType,
                inputAbsPath,
                canonicalPathOrAbs(outputFile),
                "GGUF(" + normalizedWeightType + ") 변환 완료: " + outputFile.getName(),
                100,
                ""
            );
            return new SdConvertOutcome(outputFile, false, logTail, freedSourceBytes > 0L, freedSourceBytes);
        } finally {
            if (dequantTmpFile != null && dequantTmpFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                dequantTmpFile.delete();
            }
            if (tmpOut.exists()) {
                //noinspection ResultOfMethodCallIgnored
                tmpOut.delete();
            }
            KoraKeepAliveService.releaseTask("sd_convert");
        }
    }

    @PluginMethod
    public void convertSdModel(PluginCall call) {
        final String rawModelPath = safeTrimStr(call.getString("modelPath", ""));
        if (rawModelPath.isEmpty()) {
            call.reject("변환할 모델 파일 경로(modelPath)가 비어 있습니다.");
            return;
        }
        final String rawWeightType = safeTrimStr(call.getString("weightType", "q4_0"));
        final String rawOutputPath = safeTrimStr(call.getString("outputPath", ""));
        final String tensorTypeRules = safeTrimStr(call.getString("tensorTypeRules", ""));
        final int requestedThreads = safeInt(call, "cpuThreads", 0);
        final boolean overwrite = safeBool(call, "overwrite", false);

        IO_EXECUTOR.execute(() -> {
            synchronized (engineSwitchLock) {
                try {
                    Context ctx = getContext();
                    File sdVaultRoot = getKoraVaultSdModelsDir(ctx);
                    String effModelDir = sdVaultRoot != null ? canonicalPathOrAbs(sdVaultRoot) : "";
                    String resolvedInput = resolveSdInputPath(rawModelPath, sdVaultRoot, "checkpoints", effModelDir);
                    if (resolvedInput == null || resolvedInput.isEmpty()) {
                        call.reject("변환할 모델 파일을 찾을 수 없습니다: " + rawModelPath);
                        return;
                    }
                    File inputFile = new File(resolvedInput);
                    if (!inputFile.isFile() || !inputFile.canRead()) {
                        call.reject("변환할 모델 파일을 읽을 수 없습니다: " + resolvedInput);
                        return;
                    }
                    String normType = normalizeSdGgmlWeightType(rawWeightType.isEmpty() ? "q4_0" : rawWeightType);
                    if (normType.isEmpty()) {
                        normType = "q4_0";
                    }
                    if (!isSupportedSdConvertWeightType(normType)) {
                        call.reject("GGUF 변환에 지원되지 않는 weightType입니다: " + normType);
                        return;
                    }

                    File outFile = !rawOutputPath.isEmpty()
                        ? new File(rawOutputPath)
                        : buildConvertedGgufTargetFile(inputFile, normType, sdVaultRoot);

                    if (inputFile.getName().toLowerCase(Locale.ROOT).endsWith(".gguf") && !overwrite) {
                        JSObject sameRet = new JSObject();
                        sameRet.put("ok", true);
                        sameRet.put("converted", false);
                        sameRet.put("skipped", true);
                        sameRet.put("inputPath", canonicalPathOrAbs(inputFile));
                        sameRet.put("outputPath", canonicalPathOrAbs(inputFile));
                        sameRet.put("weightType", normType);
                        sameRet.put("sizeBytes", inputFile.length());
                        sameRet.put("logTail", "이미 GGUF 포맷 모델입니다.");
                        call.resolve(sameRet);
                        return;
                    }

                    ensureAllLocalEnginesUnloadedInternal("convertSdModel", false, false, null);

                    int availCores = Math.max(2, Runtime.getRuntime().availableProcessors());
                    int effThreads = requestedThreads > 0
                        ? Math.max(1, Math.min(availCores, requestedThreads))
                        : detectPerformanceCoreCount();
                    final int sdBatchCpuThreads = requestedThreads > 0
                        ? effThreads
                        : detectSdBatchCpuThreadCount(availCores, effThreads);

                    File sdCliBin = getNativeBinary("libsd_cli.so");
                    SdConvertOutcome outcome = convertSdModelInternal(
                        sdCliBin,
                        inputFile,
                        outFile,
                        normType,
                        tensorTypeRules,
                        effThreads,
                        overwrite
                    );
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("converted", !outcome.skipped);
                    ret.put("skipped", outcome.skipped);
                    ret.put("inputPath", canonicalPathOrAbs(inputFile));
                    ret.put("outputPath", canonicalPathOrAbs(outcome.outputFile));
                    ret.put("weightType", normType);
                    ret.put("sizeBytes", outcome.outputFile.length());
                    ret.put("sourceDeleted", outcome.sourceDeleted);
                    ret.put("freedSourceBytes", outcome.freedSourceBytes);
                    ret.put("logTail", outcome.logTail);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.reject("SD 모델 GGUF 변환 실패: " + (e.getMessage() != null ? e.getMessage() : e.toString()));
                }
            }
        });
    }

    private String resolveSdFileInRoot(File rootDir, String trimmed, String preferredSubDir) {
        if (rootDir == null || !rootDir.isDirectory()) return null;
        String[] subDirs = new String[] {
            preferredSubDir,
            "encoders",
            "text_encoders",
            "tokenizers",
            "vae",
            "checkpoints",
            "diffusion_models"
        };
        for (String sub : subDirs) {
            if (sub == null || sub.isEmpty()) continue;
            File inSub = new File(new File(rootDir, sub), trimmed);
            if (inSub.isFile() && inSub.canRead()) {
                return inSub.getAbsolutePath();
            }
        }
        File inRoot = new File(rootDir, trimmed);
        if (inRoot.isFile() && inRoot.canRead()) {
            return inRoot.getAbsolutePath();
        }
        return null;
    }

    private String resolveSdInputPath(String rawPath, File sdVaultRoot, String subDir, String modelDir) {
        String trimmed = safeTrimStr(rawPath);
        if (trimmed.isEmpty()) return "";
        if (trimmed.startsWith("content://")) {
            Uri uri = Uri.parse(trimmed);
            String direct = resolveRealPathFromUri(getContext(), uri, queryDisplayName(getContext(), uri));
            if (direct != null && !direct.trim().isEmpty()) {
                trimmed = direct.trim();
            }
        }
        File directFile = new File(trimmed);
        if (directFile.isFile() && directFile.canRead()) {
            return directFile.getAbsolutePath();
        }
        if (trimmed.startsWith("/")) {
            String altVaultPath = null;
            if (trimmed.contains("/kora_vault/")) {
                altVaultPath = trimmed.replace("/kora_vault/", "/rona_vault/");
            } else if (trimmed.contains("/rona_vault/")) {
                altVaultPath = trimmed.replace("/rona_vault/", "/kora_vault/");
            }
            if (altVaultPath != null) {
                File altFile = new File(altVaultPath);
                if (altFile.isFile() && altFile.canRead()) {
                    return altFile.getAbsolutePath();
                }
            }
            return null;
        }
        String fromVault = resolveSdFileInRoot(sdVaultRoot, trimmed, subDir);
        if (fromVault != null) {
            return fromVault;
        }
        File legacySdVaultRoot = getLegacyKoraVaultSdModelsDir(getContext());
        if (legacySdVaultRoot != null) {
            String fromLegacyVault = resolveSdFileInRoot(legacySdVaultRoot, trimmed, subDir);
            if (fromLegacyVault != null) {
                return fromLegacyVault;
            }
        }
        if (modelDir != null && !modelDir.isEmpty()) {
            String fromModelDir = resolveSdFileInRoot(new File(modelDir), trimmed, subDir);
            if (fromModelDir != null) {
                return fromModelDir;
            }
        }
        return null;
    }

    private static final Set<String> SDCPP_VALID_PREDICTIONS = new HashSet<>(Arrays.asList(
        "eps", "v", "edm_v", "flow", "flux_flow", "sefi_flow",
        "minit2i_flow", "sensenova_u1_flow", "flux3_flow", "h3_av_flow", "ming_image_flow"
    ));

    private static final Set<String> SDCPP_VALID_VAE_FORMATS = new HashSet<>(Arrays.asList(
        "auto", "flux", "sd3", "flux2", "wan"
    ));

    private static final Set<String> SDCPP_VALID_RNG_TYPES = new HashSet<>(Arrays.asList(
        "std_default", "cuda", "cpu"
    ));

    private static String normalizeSdPredictionArg(String raw) {
        String clean = safeTrimStr(raw).toLowerCase(Locale.ROOT);
        if (clean.isEmpty() || "default".equals(clean)) return "";
        if ("sd3_flow".equals(clean) || "flux2_flow".equals(clean)) return "flow";
        return SDCPP_VALID_PREDICTIONS.contains(clean) ? clean : "";
    }

    private static String normalizeSdVaeFormatArg(String raw) {
        String clean = safeTrimStr(raw).toLowerCase(Locale.ROOT);
        if (clean.isEmpty() || "default".equals(clean) || "auto".equals(clean)) return "";
        return SDCPP_VALID_VAE_FORMATS.contains(clean) ? clean : "";
    }

    private static String normalizeSdRngArg(String raw) {
        String clean = safeTrimStr(raw).toLowerCase(Locale.ROOT);
        if (clean.isEmpty() || "default".equals(clean)) return "";
        return SDCPP_VALID_RNG_TYPES.contains(clean) ? clean : "";
    }

    private static String normalizeSdLoraApplyModeArg(String raw) {
        String clean = safeTrimStr(raw).toLowerCase(Locale.ROOT);
        if (clean.isEmpty() || "default".equals(clean) || "auto".equals(clean)) return "auto";
        if ("immediately".equals(clean) || "merge".equals(clean)) return "immediately";
        if ("at_runtime".equals(clean) || "forward".equals(clean)) return "at_runtime";
        return "auto";
    }

    private String formatSdRawExitCode(int exitCode, boolean wasAlive) {
        if (wasAlive) {
            return "alive(HTTP검증실패)";
        }
        if (exitCode == Integer.MIN_VALUE) {
            return "unknown";
        }
        if (exitCode == 139 || exitCode == -11) {
            return exitCode + "(SIGSEGV)";
        }
        if (exitCode == 134 || exitCode == -6) {
            return exitCode + "(SIGABRT)";
        }
        if (exitCode == 135 || exitCode == -7) {
            return exitCode + "(SIGBUS)";
        }
        if (exitCode == 132 || exitCode == -4) {
            return exitCode + "(SIGILL)";
        }
        if (exitCode == 137 || exitCode == -9) {
            return exitCode + "(SIGKILL/OOM)";
        }
        if (exitCode > 128 && exitCode <= 192) {
            return exitCode + "(signal " + (exitCode - 128) + ")";
        }
        if (exitCode < 0) {
            return exitCode + "(signal/status " + exitCode + ")";
        }
        return String.valueOf(exitCode);
    }

    private List<String> getRawSdStderrSnapshot(int maxLines) {
        return getRawSdStderrSnapshot(maxLines, null);
    }

    private static boolean isHexagonFailureLine(String lower) {
        return lower.contains("ggml-hex")
            || lower.contains("libcdsprpc")
            || lower.contains("not accessible for the namespace")
            || lower.contains("backend 'htp")
            || lower.contains("htp_status_")
            || lower.contains("htp_iface_")
            || lower.contains("failed to open session")
            || lower.contains("physical cdsp core")
            || lower.contains("remote_handle_control");
    }

    private List<String> getRawSdStderrSnapshot(int maxLines, String candidateMode) {
        final boolean hexMode = "hexagon".equals(candidateMode);
        List<String> allRaw = new ArrayList<>();
        synchronized (sdProcessRawLines) {
            for (String s : sdProcessRawLines) {
                if (s != null && !s.trim().isEmpty()) {
                    allRaw.add(s.trim());
                }
            }
        }
        List<String> picked = new ArrayList<>();
        if (allRaw.isEmpty()) {
            picked.add("(sd-server stderr 출력 없음)");
            return picked;
        }
        // If sd-server printed a CLI/validation error followed by an 80-line "Usage:" help dump,
        // cut off the Usage dump so the real pre-Usage stderr lines are never pushed out.
        int effectiveEnd = allRaw.size();
        for (int i = 0; i < allRaw.size(); i++) {
            String line = allRaw.get(i);
            if (line.startsWith("Usage:") || line.equals("Svr Options:") || line.equals("Context Options:")) {
                effectiveEnd = Math.max(1, i);
                break;
            }
        }
        int cap = Math.max(3, Math.min(5, maxLines));
        int tailStart = Math.max(0, effectiveEnd - cap);
        // Preserve up to 2 high-priority native/OpenCL/linker error lines that occurred before tailStart
        for (int i = 0; i < tailStart && picked.size() < (hexMode ? 3 : 2); i++) {
            String cand = allRaw.get(i);
            String lower = cand.toLowerCase(Locale.ROOT);
            if (hexMode) {
                if (isHexagonFailureLine(lower) || lower.contains("cannot link") || lower.contains("dlopen")
                        || lower.contains("[kora-crash]") || lower.contains("[error]")) {
                    picked.add(cand);
                }
                continue;
            }
            if (lower.contains("cannot link") || lower.contains("dlopen") || lower.contains("[kora-opencl]")
                    || lower.contains("[kora-crash]") || lower.contains("[error]") || lower.contains("error:")
                    || lower.contains("ggml_opencl") || lower.contains("failed")) {
                picked.add(cand);
            }
        }
        int remainingSlots = Math.max(1, cap - picked.size());
        int finalStart = Math.max(0, effectiveEnd - remainingSlots);
        for (int i = finalStart; i < effectiveEnd; i++) {
            String cand = allRaw.get(i);
            if (!picked.contains(cand)) {
                picked.add(cand);
            }
        }
        return picked;
    }

    private String extractOpenClFailureReason(List<String> rawLines, String logTail, int exitCode, boolean wasAlive) {
        return extractSdBackendFailureReason(rawLines, logTail, exitCode, wasAlive, "opencl");
    }

    private String extractSdBackendFailureReason(
        List<String> rawLines, String logTail, int exitCode, boolean wasAlive, String candidateMode
    ) {
        if ("hexagon".equals(candidateMode)) {
            String exitDescHex = formatSdRawExitCode(exitCode, wasAlive);
            List<String> all = new ArrayList<>();
            synchronized (sdProcessRawLines) {
                for (String s : sdProcessRawLines) {
                    if (s != null && !s.trim().isEmpty()) all.add(s.trim());
                }
            }
            if (rawLines != null) {
                for (String s : rawLines) {
                    if (s != null && !s.trim().isEmpty() && !s.startsWith("(sd-server stderr") && !all.contains(s.trim())) {
                        all.add(s.trim());
                    }
                }
            }
            String linkerLine = null;
            String hexFailLine = null;
            String otherHexLine = null;
            String dlLine = null;
            String errLine = null;
            for (String line : all) {
                String lower = line.toLowerCase(Locale.ROOT);
                boolean oclNoise = lower.contains("opencl") || lower.contains("platform ids not available");
                if (hexFailLine == null && lower.contains("ggml-hex: failed")) hexFailLine = line;
                else if (linkerLine == null && lower.contains("libcdsprpc") && (lower.contains("not accessible for the namespace") || lower.contains("dlopen failed"))) linkerLine = line;
                else if (otherHexLine == null && isHexagonFailureLine(lower) && !oclNoise) otherHexLine = line;
                else if (dlLine == null && !oclNoise && (lower.contains("cannot link executable") || lower.contains("dlopen"))) dlLine = line;
                else if (errLine == null && !oclNoise && (lower.contains("[kora-crash]") || lower.contains("[error]") || lower.contains("error:"))) errLine = line;
            }
            String chosen = hexFailLine != null ? hexFailLine
                : (linkerLine != null ? linkerLine
                : (otherHexLine != null ? otherHexLine
                : (dlLine != null ? dlLine : errLine)));
            if (chosen != null) {
                String shortLine = chosen.length() > 140 ? chosen.substring(0, 140) : chosen;
                return "exit=" + exitDescHex + " · " + shortLine;
            }
            return "exit=" + exitDescHex + " · " + diagnoseSdCrashFromExitAndLogs(exitCode, logTail);
        }
        String exitDesc = formatSdRawExitCode(exitCode, wasAlive);
        if (rawLines != null) {
            for (String rawLine : rawLines) {
                String line = rawLine != null ? rawLine.trim() : "";
                if (line.isEmpty() || line.startsWith("(sd-server stderr")) continue;
                String lower = line.toLowerCase(Locale.ROOT);
                if (lower.contains("cannot link executable") || lower.contains("dlopen")) {
                    String shortLine = line.length() > 140 ? line.substring(0, 140) : line;
                    return "exit=" + exitDesc + " · " + shortLine;
                }
                if (lower.contains("[kora-opencl]") && (lower.contains("failed") || lower.contains("no usable") || lower.contains("err="))) {
                    String shortLine = line.replace("[KORA-OPENCL]", "").trim();
                    if (shortLine.length() > 140) shortLine = shortLine.substring(0, 140);
                    return "exit=" + exitDesc + " · " + shortLine;
                }
                if (lower.contains("unsupported gpu") || lower.contains("cl_invalid_work_group_size")
                        || lower.contains("cl_out_of_resources") || lower.contains("cl_mem_object_allocation_failure")
                        || lower.contains("cl_build_program_failure") || lower.contains("clbuildprogram")
                        || lower.contains("kernel compile error") || lower.contains("opencl error creating program")
                        || lower.contains("[kora-ocl-err]")
                        || lower.contains("platform ids not available") || lower.contains("could find any opencl devices")
                        || lower.contains("backend 'gpuopencl' was not found") || lower.contains("[kora-crash]")
                        || lower.contains("[error]") || lower.contains("error:")) {
                    String shortLine = line.length() > 140 ? line.substring(0, 140) : line;
                    return "exit=" + exitDesc + " · " + shortLine;
                }
            }
        }
        String baseDiag = diagnoseSdCrashFromExitAndLogs(exitCode, logTail);
        return "exit=" + exitDesc + " · " + baseDiag;
    }

    private String diagnoseSdCrashFromExitAndLogs(int exitCode, String logTail) {
        String lower = logTail != null ? logTail.toLowerCase(Locale.ROOT) : "";
        if (lower.contains("cannot link executable")) {
            return "Android linker64 동적 링크 실패 (CANNOT LINK EXECUTABLE)";
        }
        if (lower.contains("htp_status_") || lower.contains("htp_iface_stop failed") || lower.contains("ggml-hex: failed")
                || lower.contains("failed to open session") || lower.contains("htp_alloc")
                || lower.contains("backend 'htp") || lower.contains("failed to initialize backend 'htp")
                || lower.contains("physical cdsp core") || lower.contains("remote_handle_control is not supported")) {
            return "Hexagon NPU(HTP) 실행/세션 오류";
        }
        if (lower.contains("[kora-ocl-err]") || lower.contains("kernel compile error") || lower.contains("cl_build_program_failure") || lower.contains("clbuildprogram") || lower.contains("opencl error creating program") || lower.contains("cl_out_of_resources") || lower.contains("cl_mem_object_allocation_failure") || lower.contains("cl_invalid_work_group_size") || lower.contains("ggml_opencl: error") || lower.contains("opencl error")) {
            return "OpenCL GPU 실행 오류(메모리 부족 또는 커널 비호환)";
        }
        if (lower.contains("backend 'gpuopencl' was not found") || lower.contains("unknown backend 'gpuopencl'")) {
            return "OpenCL GPU 백엔드를 사용할 수 없음";
        }
        if (lower.contains("errordevicelost") || lower.contains("vk_error_device_lost") || lower.contains("devicelosterror") || lower.contains("device lost on vulkan")) {
            return "Vulkan GPU 장치 손실(ErrorDeviceLost / 드라이버 타임아웃)";
        }
        if (lower.contains("outofdevicememory") || lower.contains("out of device memory") || lower.contains("failed to allocate")) {
            return "GPU 메모리 부족(OutOfDeviceMemory)";
        }
        if (exitCode == 137 || exitCode == -9) {
            return "프로세스 강제 종료 (exit " + exitCode + " · Android OOM Kill 또는 SIGKILL)";
        }
        if (exitCode == 139 || exitCode == -11) {
            return "네이티브 메모리 접근 오류 (exit " + exitCode + " · SIGSEGV)";
        }
        if (exitCode == 134 || exitCode == -6) {
            return "네이티브 비정상 종료 (exit " + exitCode + " · SIGABRT)";
        }
        if (exitCode == 135 || exitCode == -7) {
            return "네이티브 버스 오류 (exit " + exitCode + " · SIGBUS)";
        }
        if (exitCode == 0) {
            return "sd-server 프로세스 정상 종료 (exit 0)";
        }
        if (exitCode != Integer.MIN_VALUE) {
            return "sd-server 프로세스 비정상 종료 (exit " + exitCode + ")";
        }
        return "sd-server 프로세스 종료 (exit 미수집)";
    }

    private List<String> resolveSdExecutionModes(String requestedBackend) {
        String req = safeTrimStr(requestedBackend).toLowerCase(Locale.ROOT);
        String nativeDir = getContext().getApplicationInfo().nativeLibraryDir;
        boolean hasHexagon = hasSdHexagonSupport(nativeDir);
        List<String> modes = new ArrayList<>();
        if ("cpu".equals(req)) {
            modes.add("cpu");
            return modes;
        }
        if ("vulkan".equals(req)) {
            modes.add("vulkan");
            return modes;
        }
        if ("opencl".equals(req)) {
            if (hasVendorOpenClLibrary()) {
                modes.add("opencl");
            }
            modes.add("vulkan");
            modes.add("cpu");
            return modes;
        }
        if ("hexagon".equals(req) || "npu".equals(req)) {
            if (hasHexagon) {
                modes.add("hexagon");
            }
            if (hasVendorOpenClLibrary()) {
                modes.add("opencl");
            }
            modes.add("vulkan");
            modes.add("cpu");
            return modes;
        }
        // Default / auto / sdcpp: prefer Hexagon NPU (HTP) when skels + FastRPC are present,
        // then fall back transparently to Adreno OpenCL -> Vulkan -> CPU
        if (hasHexagon) {
            modes.add("hexagon");
        }
        if (isAdrenoOpenClPreferred()) {
            modes.add("opencl");
        }
        modes.add("vulkan");
        modes.add("cpu");
        return modes;
    }

    @PluginMethod
    public void readLastSdRunLog(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            JSObject ret = new JSObject();
            File f = getSdLastRunLogFile();
            ret.put("ok", true);
            ret.put("path", f.getAbsolutePath());
            if (!f.isFile()) {
                ret.put("exists", false);
                ret.put("content", "");
                call.resolve(ret);
                return;
            }
            try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
                long len = raf.length();
                int cap = (int) Math.min(len, 64L * 1024L);
                byte[] data = new byte[cap];
                raf.seek(len - cap);
                raf.readFully(data);
                ret.put("exists", true);
                ret.put("sizeBytes", len);
                ret.put("updatedAtMs", f.lastModified());
                ret.put("content", new String(data, StandardCharsets.UTF_8));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("SD 로그 파일을 읽지 못했습니다: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void getSdServerStatus(PluginCall call) {
        Process p = sdProcess;
        boolean alive = p != null && p.isAlive();
        int exitCode = alive ? -1 : sdLastExitCode;
        String crashReason = sdLastCrashReason;
        if (!alive && p != null && exitCode < 0) {
            try {
                exitCode = p.exitValue();
                sdLastExitCode = exitCode;
                if (crashReason.isEmpty()) {
                    crashReason = diagnoseSdCrashFromExitAndLogs(exitCode, getSdLogTail());
                    sdLastCrashReason = crashReason;
                }
            } catch (IllegalThreadStateException ignored) {
                alive = true;
            }
        }
        final NeodragonJobState neoJob = activeNeodragonJob;
        final boolean neoDiagMode = !alive && sdLastRunWasNeodragon && neoJob != null;
        final boolean effAlive = neoDiagMode ? "running".equals(neoJob.status) : alive;
        final int effExitCode = neoDiagMode
            ? ("failed".equals(neoJob.status) ? 1 : 0)
            : exitCode;
        final String effStage;
        if (neoDiagMode) {
            if ("running".equals(neoJob.status)) {
                effStage = neoJob.stage != null ? neoJob.stage : "generating";
            } else if ("completed".equals(neoJob.status)) {
                effStage = "done";
            } else if ("cancelled".equals(neoJob.status)) {
                effStage = "cancelled";
            } else {
                effStage = "error";
            }
        } else {
            effStage = alive ? sdCurrentStage : (crashReason != null && !crashReason.isEmpty() ? "error" : "idle");
        }
        JSObject ret = new JSObject();
        ret.put("running", effAlive);
        ret.put("exitCode", effExitCode);
        ret.put("crashReason", crashReason != null ? crashReason : "");
        ret.put("port", sdPort);
        ret.put("baseUrl", "http://127.0.0.1:" + sdPort);
        ret.put("backend", sdActiveBackend != null ? sdActiveBackend : "");
        ret.put("fallbackReason", sdFallbackReason != null ? sdFallbackReason : "");
        ret.put("diagSummary", sdDiagnosticSummary != null ? sdDiagnosticSummary : "");
        ret.put("modelName", sdLoadedModel != null ? sdLoadedModel : "");
        ret.put("loadedComponents", sdLoadedComponentsSummary != null ? sdLoadedComponentsSummary : "");
        ret.put("stage", effStage);
        ret.put("timingSummary", sdLastTimingSummary != null ? sdLastTimingSummary : "");
        ret.put("stageTeMs", sdStageTeMs);
        ret.put("stageDitMs", sdStageDitMs);
        ret.put("stageDitSteps", sdStageDitSteps);
        ret.put("stageHiresMs", sdStageHiresMs);
        ret.put("hiresMs", sdStageHiresMs);
        ret.put("stageVaeMs", sdStageVaeMs);
        ret.put("stageUpscaleMs", sdStageUpscaleMs);
        ret.put("upscaleMs", sdStageUpscaleMs);
        ret.put("timingCycleDone", sdTimingCycleDone);
        ret.put("timingCycleId", sdTimingCycleId);
        ret.put("availRamMb", sdAvailRamMb);
        ret.put("totalRamMb", sdTotalRamMb);
        ret.put("lastLog", sdLastLogLine != null ? sdLastLogLine : "");
        final boolean includeLogs = safeBool(call, "includeLogs", false);
        final boolean lightStatus = safeBool(call, "light", false);
        final int maxLogLines = Math.max(10, Math.min(SD_LOG_RING_MAX, safeInt(call, "maxLogLines", 120)));
        final long nowMs = System.currentTimeMillis();
        ret.put("alive", effAlive);
        ret.put("backendKind", normalizeSdBackendKindLabel(sdBackendKind, sdActiveBackend));
        ret.put("cliArgsSummary", sdLastCliArgsSummary);
        ret.put("stageStartedAtMs", sdStageStartedAtMs);
        ret.put("stageElapsedMs", effAlive && SdPipelineStageMachine.isActiveRunningStage(effStage) && sdStageStartedAtMs > 0L ? Math.max(0L, nowMs - sdStageStartedAtMs) : 0L);
        ret.put("teStartedAtMs", sdTeStartedAtMs);
        ret.put("ditStartedAtMs", sdDitStartedAtMs);
        ret.put("hiresStartedAtMs", sdHiresStartedAtMs);
        ret.put("vaeStartedAtMs", sdVaeStartedAtMs);
        ret.put("upscaleStartedAtMs", sdUpscaleStartedAtMs);
        ret.put("lastLogAtMs", sdLastLogAtMs);
        ret.put("lastLogAgeMs", sdLastLogAtMs > 0L ? Math.max(0L, nowMs - sdLastLogAtMs) : -1L);
        ret.put("lastPollHttpStatus", sdLastPollHttpStatus);
        ret.put("lastPollError", sdLastPollError);
        ret.put("logFilePath", getSdLastRunLogFile().getAbsolutePath());
        if (includeLogs) {
            ret.put("fullLogs", getSdFullLogs(maxLogLines));
            ret.put("recentLogs", getSdRecentLogs(12));
            ret.put("logTail", getSdLogTail());
        } else if (!lightStatus || !effAlive || "error".equals(effStage)) {
            ret.put("fullLogs", "");
            ret.put("recentLogs", getSdRecentLogs(6));
            ret.put("logTail", getSdLogTail());
        } else {
            ret.put("fullLogs", "");
            ret.put("recentLogs", "");
            ret.put("logTail", "");
        }
        List<String> effectiveHtp = getEffectiveSdHtpDevices();
        ret.put("hasHexagon", hasSdHexagonSupport(getContext().getApplicationInfo().nativeLibraryDir));
        ret.put("detectedHtpDevices", new JSONArray(effectiveHtp));
        ret.put("effectiveHtpDevices", new JSONArray(effectiveHtp));
        ret.put("hexagonArch", sdDetectedHexagonArch);
        ret.put("detectedCDSPCount", sdDetectedPhysicalCdspCount);
        ret.put("physicalCdspCount", sdDetectedPhysicalCdspCount);
        ret.put("liveStep", neoDiagMode ? (effAlive ? neoJob.step : 0) : (alive ? sdLiveStep : 0));
        ret.put("liveTotalSteps", neoDiagMode ? (effAlive ? neoJob.totalSteps : 0) : (alive ? sdLiveTotalSteps : 0));
        call.resolve(ret);
    }

    @PluginMethod
    public void pollSdJob(PluginCall call) {
        final String pollUrl = safeTrimStr(call.getString("url", ""));
        final String token = safeTrimStr(call.getString("token", ""));
        final int timeoutMs = Math.max(2000, Math.min(60000, safeInt(call, "timeoutMs", 15000)));
        final boolean saveCompletedToDisk = safeBool(call, "saveCompletedToDisk", true);
        final String lastPreviewKey = safeTrimStr(call.getString("lastPreviewKey", ""));
        final boolean pollIncludeLogs = safeBool(call, "includeLogs", false);
        final int expectedFps = Math.max(1, Math.min(60, safeInt(call, "expectedFps", 16)));

        if (!pollUrl.startsWith("http://127.0.0.1:") && !pollUrl.startsWith("http://localhost:")) {
            call.reject("Invalid local SD poll URL");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL u = new URL(pollUrl);
                conn = (HttpURLConnection) u.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(Math.min(timeoutMs, 5000));
                conn.setReadTimeout(timeoutMs);
                conn.setUseCaches(false);
                conn.setRequestProperty("Accept", "application/json");
                conn.setRequestProperty("Cache-Control", "no-store");
                if (!token.isEmpty()) {
                    conn.setRequestProperty("Authorization", "Bearer " + token);
                }

                int code = conn.getResponseCode();
                sdLastPollHttpStatus = code;
                byte[] responseBytes;
                try (InputStream is = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream()) {
                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    if (is != null) {
                        byte[] buf = new byte[16384];
                        int read;
                        while ((read = is.read(buf)) != -1) {
                            baos.write(buf, 0, read);
                        }
                    }
                    responseBytes = baos.toByteArray();
                }
                String body = new String(responseBytes, StandardCharsets.UTF_8);
                responseBytes = null;
                if (code < 200 || code >= 300) {
                    sdLastPollError = "HTTP " + code;
                    final String snippet = body.length() > 260 ? body.substring(0, 260) : body;
                    call.reject("HTTP " + code + (snippet.isEmpty() ? "" : (": " + snippet)));
                    return;
                }
                sdLastPollError = "";

                JSONObject root = body.isEmpty() ? new JSONObject() : new JSONObject(body);
                body = null;
                final String status = root.optString("status", "");
                if ("completed".equals(status) && saveCompletedToDisk) {
                    JSONObject resultObj = root.optJSONObject("result");
                    JSONArray imagesArr = resultObj != null ? resultObj.optJSONArray("images") : null;
                    JSONObject firstImg = (imagesArr != null && imagesArr.length() > 0) ? imagesArr.optJSONObject(0) : null;
                    String rawB64 = firstImg != null ? firstImg.optString("b64_json", "") : "";
                    if (!rawB64.isEmpty()) {
                        int commaIdx = rawB64.indexOf(',');
                        if (rawB64.startsWith("data:") && commaIdx >= 0) {
                            rawB64 = rawB64.substring(commaIdx + 1);
                        }
                        Object genInfoRaw = firstImg != null ? firstImg.opt("generation_info") : null;
                        final String genInfoStr = genInfoRaw instanceof JSONObject
                            ? genInfoRaw.toString()
                            : (genInfoRaw != null && genInfoRaw != JSONObject.NULL ? String.valueOf(genInfoRaw) : "");
                        // Drop the large JSON tree / Base64 copies before decoding to cut Java heap peak
                        root = null;
                        resultObj = null;
                        imagesArr = null;
                        firstImg = null;
                        byte[] imgBytes = Base64.decode(rawB64, Base64.DEFAULT);
                        rawB64 = null;
                        String mime = "image/png";
                        String ext = ".png";
                        if (imgBytes.length >= 3 && (imgBytes[0] & 0xFF) == 0xFF && (imgBytes[1] & 0xFF) == 0xD8) {
                            mime = "image/jpeg";
                            ext = ".jpg";
                        } else if (imgBytes.length >= 12
                            && imgBytes[0] == 'R' && imgBytes[1] == 'I' && imgBytes[2] == 'F' && imgBytes[3] == 'F'
                            && imgBytes[8] == 'W' && imgBytes[9] == 'E' && imgBytes[10] == 'B' && imgBytes[11] == 'P') {
                            mime = "image/webp";
                            ext = ".webp";
                        }

                        File outDir = new File(getContext().getFilesDir(), "rona_generated_images");
                        if (!outDir.exists()) {
                            //noinspection ResultOfMethodCallIgnored
                            outDir.mkdirs();
                        }
                        ensureNoMediaFile(outDir, false);
                        File outFile = new File(outDir, "sd_" + System.currentTimeMillis() + "_" + (int) (Math.random() * 100000) + ext);
                        try (FileOutputStream fos = new FileOutputStream(outFile)) {
                            fos.write(imgBytes);
                            fos.flush();
                        }

                        BitmapFactory.Options boundsOpts = new BitmapFactory.Options();
                        boundsOpts.inJustDecodeBounds = true;
                        BitmapFactory.decodeByteArray(imgBytes, 0, imgBytes.length, boundsOpts);
                        int imgW = Math.max(0, boundsOpts.outWidth);
                        int imgH = Math.max(0, boundsOpts.outHeight);

                        String thumbDataUrl = "";
                        Bitmap decoded = null;
                        Bitmap thumbBmp = null;
                        try {
                            int maxSrcDim = Math.max(imgW, imgH);
                            int sampleSize = 1;
                            while (maxSrcDim / (sampleSize * 2) >= 320) {
                                sampleSize *= 2;
                            }
                            BitmapFactory.Options thumbOpts = new BitmapFactory.Options();
                            thumbOpts.inSampleSize = sampleSize;
                            decoded = BitmapFactory.decodeByteArray(imgBytes, 0, imgBytes.length, thumbOpts);
                            if (decoded != null) {
                                thumbBmp = decoded;
                                int dw = decoded.getWidth();
                                int dh = decoded.getHeight();
                                if (dw > 320 || dh > 320) {
                                    float scale = 320f / (float) Math.max(dw, dh);
                                    int tw = Math.max(1, Math.round(dw * scale));
                                    int th = Math.max(1, Math.round(dh * scale));
                                    thumbBmp = Bitmap.createScaledBitmap(decoded, tw, th, true);
                                }
                                ByteArrayOutputStream thumbOut = new ByteArrayOutputStream();
                                thumbBmp.compress(Bitmap.CompressFormat.JPEG, 82, thumbOut);
                                thumbDataUrl = "data:image/jpeg;base64," + Base64.encodeToString(thumbOut.toByteArray(), Base64.NO_WRAP);
                            }
                        } catch (Throwable ignoredThumb) {
                            thumbDataUrl = "";
                        } finally {
                            if (thumbBmp != null && thumbBmp != decoded && !thumbBmp.isRecycled()) {
                                thumbBmp.recycle();
                            }
                            if (decoded != null && !decoded.isRecycled()) {
                                decoded.recycle();
                            }
                        }

                        JSObject completedRet = new JSObject();
                        completedRet.put("status", "completed");
                        completedRet.put("savedToDisk", true);
                        completedRet.put("filePath", outFile.getAbsolutePath());
                        completedRet.put("mimeType", mime);
                        completedRet.put("width", imgW);
                        completedRet.put("height", imgH);
                        completedRet.put("fileSize", imgBytes.length);
                        completedRet.put("thumbnailDataUrl", thumbDataUrl);
                        completedRet.put("generationInfo", genInfoStr);
                        completedRet.put("httpStatus", code);
                        completedRet.put("nativeDiag", buildSdPollDiagObject(pollIncludeLogs));
                        call.resolve(completedRet);
                        return;
                    }

                    // Video generation completion (kind == "vid_gen", result.b64_json)
                    final String rawVideoB64Init = resultObj != null ? resultObj.optString("b64_json", "") : "";
                    if (!rawVideoB64Init.isEmpty()) {
                        String rawVideoB64 = rawVideoB64Init;
                        int commaIdx = rawVideoB64.indexOf(',');
                        if (rawVideoB64.startsWith("data:") && commaIdx >= 0) {
                            rawVideoB64 = rawVideoB64.substring(commaIdx + 1);
                        }
                        final int reportedFps = resultObj != null ? Math.max(1, resultObj.optInt("fps", expectedFps)) : expectedFps;
                        final int reportedFrames = resultObj != null ? Math.max(0, resultObj.optInt("frame_count", 0)) : 0;
                        final String reportedFormat = resultObj != null ? safeTrimStr(resultObj.optString("output_format", "")) : "";
                        final String reportedMime = resultObj != null ? safeTrimStr(resultObj.optString("mime_type", "")) : "";
                        final Object genInfoRaw = resultObj != null ? resultObj.opt("generation_info") : null;
                        final String genInfoStr = genInfoRaw instanceof JSONObject
                            ? genInfoRaw.toString()
                            : (genInfoRaw != null && genInfoRaw != JSONObject.NULL ? String.valueOf(genInfoRaw) : "");
                        // Release JSON objects before base64 decoding to minimize Java heap peak
                        root = null;
                        resultObj = null;
                        imagesArr = null;
                        firstImg = null;
                        byte[] mediaBytes = Base64.decode(rawVideoB64, Base64.DEFAULT);
                        rawVideoB64 = null;

                        File outDir = new File(getContext().getFilesDir(), "rona_generated_videos");
                        if (!outDir.exists()) {
                            //noinspection ResultOfMethodCallIgnored
                            outDir.mkdirs();
                        }
                        ensureNoMediaFile(outDir, false);
                        final String baseName = "sd_vid_" + System.currentTimeMillis() + "_" + (int) (Math.random() * 100000);
                        File outFile;
                        String finalMime;
                        RonaVideoTranscoder.VideoInfo videoInfo;

                        if (RonaVideoTranscoder.isWebmBytes(mediaBytes)) {
                            outFile = new File(outDir, baseName + ".webm");
                            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                                fos.write(mediaBytes);
                                fos.flush();
                            }
                            finalMime = "video/webm";
                            mediaBytes = null;
                            videoInfo = RonaVideoTranscoder.inspectVideoFile(outFile, reportedFps, reportedFrames);
                        } else if (RonaVideoTranscoder.isMp4Bytes(mediaBytes)) {
                            outFile = new File(outDir, baseName + ".mp4");
                            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                                fos.write(mediaBytes);
                                fos.flush();
                            }
                            finalMime = "video/mp4";
                            mediaBytes = null;
                            videoInfo = RonaVideoTranscoder.inspectVideoFile(outFile, reportedFps, reportedFrames);
                        } else if (RonaVideoTranscoder.isAviBytes(mediaBytes)) {
                            outFile = new File(outDir, baseName + ".mp4");
                            videoInfo = RonaVideoTranscoder.transcodeMjpgAviToMp4(mediaBytes, outFile, reportedFps);
                            finalMime = "video/mp4";
                            mediaBytes = null;
                        } else if (RonaVideoTranscoder.isWebpBytes(mediaBytes)) {
                            outFile = new File(outDir, baseName + ".webp");
                            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                                fos.write(mediaBytes);
                                fos.flush();
                            }
                            finalMime = "image/webp";
                            mediaBytes = null;
                            videoInfo = new RonaVideoTranscoder.VideoInfo(0, 0, reportedFps, reportedFrames,
                                reportedFrames > 0 ? ((double) reportedFrames / (double) reportedFps) : 0.0, "");
                        } else {
                            String fallbackExt = "webm".equalsIgnoreCase(reportedFormat) ? ".webm" : ".mp4";
                            outFile = new File(outDir, baseName + fallbackExt);
                            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                                fos.write(mediaBytes);
                                fos.flush();
                            }
                            finalMime = !reportedMime.isEmpty() ? reportedMime : ("webm".equalsIgnoreCase(reportedFormat) ? "video/webm" : "video/mp4");
                            mediaBytes = null;
                            videoInfo = RonaVideoTranscoder.inspectVideoFile(outFile, reportedFps, reportedFrames);
                        }

                        JSObject completedRet = new JSObject();
                        completedRet.put("status", "completed");
                        completedRet.put("savedToDisk", true);
                        completedRet.put("mediaType", "video");
                        completedRet.put("filePath", outFile.getAbsolutePath());
                        completedRet.put("mimeType", finalMime);
                        completedRet.put("width", videoInfo.width);
                        completedRet.put("height", videoInfo.height);
                        completedRet.put("fps", videoInfo.fps);
                        completedRet.put("frameCount", videoInfo.frameCount);
                        completedRet.put("durationSec", videoInfo.durationSec);
                        completedRet.put("fileSize", outFile.length());
                        completedRet.put("thumbnailDataUrl", videoInfo.thumbnailDataUrl);
                        completedRet.put("generationInfo", genInfoStr);
                        completedRet.put("httpStatus", code);
                        completedRet.put("nativeDiag", buildSdPollDiagObject(pollIncludeLogs));
                        call.resolve(completedRet);
                        return;
                    }
                }

                // Strip unchanged preview payload so identical Base64 frames are not re-serialized over IPC every tick
                JSONObject previewObj = root.optJSONObject("preview");
                if (previewObj != null && !lastPreviewKey.isEmpty() && previewObj.has("b64_json")) {
                    String curPrevKey = previewObj.optInt("pass", 0) + ":" + previewObj.optInt("step", -1);
                    if (lastPreviewKey.equals(curPrevKey)) {
                        previewObj.remove("b64_json");
                        previewObj.put("unchanged", true);
                    }
                }
                JSObject pollRet = JSObject.fromJSONObject(root);
                pollRet.put("httpStatus", code);
                pollRet.put("nativeDiag", buildSdPollDiagObject(pollIncludeLogs));
                call.resolve(pollRet);
            } catch (Exception e) {
                sdLastPollError = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                call.reject("SD job poll failed: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void startSdServer(PluginCall call) {
        final File sdBin = getNativeBinary("libsd_server.so");
        if (!sdBin.exists() || !sdBin.canExecute()) {
            call.reject("내장 SD 엔진 바이너리(libsd_server.so)가 현재 APK에 포함되어 있지 않습니다. 경로: " + sdBin.getAbsolutePath());
            return;
        }

        final int port = Math.max(1024, Math.min(65535, safeInt(call, "port", 8081)));
        final String modelName = safeTrimStr(call.getString("modelName", ""));
        final String checkpointPath = safeTrimStr(call.getString("checkpointPath", ""));
        final String diffusionModelPath = safeTrimStr(call.getString("diffusionModelPath", ""));
        final String highNoiseDiffusionModelPath = safeTrimStr(call.getString("highNoiseDiffusionModelPath", ""));
        final String uncondDiffusionModelPath = safeTrimStr(call.getString("uncondDiffusionModelPath", ""));
        final String vaePath = safeTrimStr(call.getString("vaePath", ""));
        final String audioVaePath = safeTrimStr(call.getString("audioVaePath", ""));
        final String taePath = safeTrimStr(call.getString("taePath", ""));
        final String clipLPath = safeTrimStr(call.getString("clipLPath", ""));
        final String clipGPath = safeTrimStr(call.getString("clipGPath", ""));
        final String t5xxlPath = safeTrimStr(call.getString("t5xxlPath", ""));
        final String llmPath = safeTrimStr(call.getString("llmPath", ""));
        final String llmVisionPath = safeTrimStr(call.getString("llmVisionPath", ""));
        final String embeddingsConnectorsPath = safeTrimStr(call.getString("embeddingsConnectorsPath", ""));
        final String clipVisionPath = safeTrimStr(call.getString("clipVisionPath", ""));
        final String tokenizerPath = safeTrimStr(call.getString("tokenizerPath", ""));
        final String controlNetPath = safeTrimStr(call.getString("controlNetPath", ""));
        final String weightType = safeTrimStr(call.getString("weightType", ""));
        final String prediction = safeTrimStr(call.getString("prediction", ""));
        final String vaeFormat = safeTrimStr(call.getString("vaeFormat", ""));
        final String rngType = safeTrimStr(call.getString("rngType", ""));
        final String tensorTypeRules = safeTrimStr(call.getString("tensorTypeRules", ""));
        final String loraApplyMode = safeTrimStr(call.getString("loraApplyMode", ""));
        final String requestedBackend = safeTrimStr(call.getString("backend", ""));
        final String hexagonDevicesSpec = safeTrimStr(call.getString("hexagonDevices", ""));
        final int vramBudgetMb = safeInt(call, "vramBudgetMb", 0);
        final String autoFit = safeTrimStr(call.getString("autoFit", "default"));
        final String customModelDir = safeTrimStr(call.getString("modelDir", ""));
        final String customLoraDir = safeTrimStr(call.getString("loraModelDir", ""));
        final String extraArgs = safeTrimStr(call.getString("extraArgs", ""));
        final JSArray loraPathsRaw = call.getArray("loraPaths");
        final int requestedThreads = safeInt(call, "cpuThreads", 0);
        final String flashAttn = safeTrimStr(call.getString("flashAttn", "default"));
        final String mmapMode = safeTrimStr(call.getString("mmap", "default"));
        final String offloadParamsToCpu = safeTrimStr(call.getString("offloadParamsToCpu", "default"));
        final String keepClipOnCpu = safeTrimStr(call.getString("keepClipOnCpu", "default"));
        final String keepControlNetOnCpu = safeTrimStr(call.getString("keepControlNetOnCpu", "default"));
        final String keepVaeOnCpu = safeTrimStr(call.getString("keepVaeOnCpu", "default"));
        final String diffusionFlashAttn = safeTrimStr(call.getString("diffusionFlashAttn", "default"));
        final String vaeTiling = safeTrimStr(call.getString("vaeTiling", "default"));
        final boolean forceVaeOnCpu = safeBool(call, "forceVaeOnCpu", false);
        final boolean vulkanSafeMode = safeBool(call, "vulkanSafeMode", false);
        final int vulkanCompatLevel = Math.max(0, Math.min(2, safeInt(call, "vulkanCompatLevel", vulkanSafeMode ? 1 : 0)));

        IO_EXECUTOR.execute(() -> {
            synchronized (engineSwitchLock) {
                try {
                    Context ctx = getContext();
                    File sdVaultRoot = getKoraVaultSdModelsDir(ctx);
                    File legacySdVaultRoot = getLegacyKoraVaultSdModelsDir(ctx);
                    if (sdVaultRoot != null) {
                        ensureNoMediaFile(sdVaultRoot, false);
                        File lorasSub = new File(sdVaultRoot, "loras");
                        if (!lorasSub.exists()) {
                            //noinspection ResultOfMethodCallIgnored
                            lorasSub.mkdirs();
                        }
                        ensureNoMediaFile(lorasSub, false);
                        File upscalersSub = new File(sdVaultRoot, "upscalers");
                        if (!upscalersSub.exists()) {
                            //noinspection ResultOfMethodCallIgnored
                            upscalersSub.mkdirs();
                        }
                        ensureNoMediaFile(upscalersSub, false);
                    }

                    String rawEffModelDir = !customModelDir.isEmpty()
                        ? customModelDir
                        : (sdVaultRoot != null ? sdVaultRoot.getAbsolutePath() : "");
                    String effModelDir = rawEffModelDir.isEmpty()
                        ? ""
                        : canonicalPathOrAbs(new File(rawEffModelDir));
                    String rawEffLoraDir = !customLoraDir.isEmpty()
                        ? customLoraDir
                        : (sdVaultRoot != null ? new File(sdVaultRoot, "loras").getAbsolutePath() : "");
                    String effLoraDir = rawEffLoraDir.isEmpty()
                        ? ""
                        : canonicalPathOrAbs(new File(rawEffLoraDir));

                    stageSdLoraFilesIntoDir(loraPathsRaw, sdVaultRoot, effLoraDir);

                    String resCkpt = resolveSdInputPath(checkpointPath, sdVaultRoot, "checkpoints", effModelDir);
                    if (resCkpt == null) {
                        call.reject("선택한 Checkpoint 파일을 찾을 수 없습니다: " + checkpointPath);
                        return;
                    }
                    String resDiff = resolveSdInputPath(diffusionModelPath, sdVaultRoot, "checkpoints", effModelDir);
                    if (resDiff == null) {
                        call.reject("선택한 Diffusion(DiT) 모델 파일을 찾을 수 없습니다: " + diffusionModelPath);
                        return;
                    }
                    String resHighNoise = resolveSdInputPath(highNoiseDiffusionModelPath, sdVaultRoot, "checkpoints", effModelDir);
                    if (resHighNoise == null) {
                        call.reject("High-noise Diffusion 모델 파일을 찾을 수 없습니다: " + highNoiseDiffusionModelPath);
                        return;
                    }
                    String resUncond = resolveSdInputPath(uncondDiffusionModelPath, sdVaultRoot, "checkpoints", effModelDir);
                    if (resUncond == null) {
                        call.reject("Unconditional Diffusion 모델 파일을 찾을 수 없습니다: " + uncondDiffusionModelPath);
                        return;
                    }
                    String resVae = resolveSdInputPath(vaePath, sdVaultRoot, "vae", effModelDir);
                    if (resVae == null) {
                        call.reject("선택한 VAE 파일을 찾을 수 없습니다: " + vaePath);
                        return;
                    }
                    String resAudioVae = resolveSdInputPath(audioVaePath, sdVaultRoot, "vae", effModelDir);
                    if (resAudioVae == null) {
                        call.reject("선택한 오디오 VAE 파일을 찾을 수 없습니다: " + audioVaePath);
                        return;
                    }
                    String resTae = resolveSdInputPath(taePath, sdVaultRoot, "vae", effModelDir);
                    if (resTae == null) {
                        call.reject("선택한 TAE 파일을 찾을 수 없습니다: " + taePath);
                        return;
                    }
                    String resClipL = resolveSdInputPath(clipLPath, sdVaultRoot, "encoders", effModelDir);
                    if (resClipL == null) {
                        call.reject("CLIP-L 인코더 파일을 찾을 수 없습니다: " + clipLPath);
                        return;
                    }
                    String resClipG = resolveSdInputPath(clipGPath, sdVaultRoot, "encoders", effModelDir);
                    if (resClipG == null) {
                        call.reject("CLIP-G 인코더 파일을 찾을 수 없습니다: " + clipGPath);
                        return;
                    }
                    String resT5 = resolveSdInputPath(t5xxlPath, sdVaultRoot, "encoders", effModelDir);
                    if (resT5 == null) {
                        call.reject("T5-XXL 인코더 파일을 찾을 수 없습니다: " + t5xxlPath);
                        return;
                    }
                    String resLlm = resolveSdInputPath(llmPath, sdVaultRoot, "encoders", effModelDir);
                    if (resLlm == null) {
                        call.reject("LLM 텍스트 인코더 파일을 찾을 수 없습니다: " + llmPath);
                        return;
                    }
                    String resLlmVision = resolveSdInputPath(llmVisionPath, sdVaultRoot, "encoders", effModelDir);
                    if (resLlmVision == null) {
                        call.reject("LLM 비전 인코더 파일을 찾을 수 없습니다: " + llmVisionPath);
                        return;
                    }
                    String resEmbeddingsConnectors = resolveSdInputPath(embeddingsConnectorsPath, sdVaultRoot, "encoders", effModelDir);
                    if (resEmbeddingsConnectors == null) {
                        call.reject("임베딩 커넥터 파일을 찾을 수 없습니다: " + embeddingsConnectorsPath);
                        return;
                    }
                    String resClipVision = resolveSdInputPath(clipVisionPath, sdVaultRoot, "encoders", effModelDir);
                    if (resClipVision == null) {
                        call.reject("CLIP 비전 인코더 파일을 찾을 수 없습니다: " + clipVisionPath);
                        return;
                    }
                    String resTokenizer = resolveSdInputPath(tokenizerPath, sdVaultRoot, "encoders", effModelDir);
                    if (resTokenizer == null) {
                        call.reject("Tokenizer 파일을 찾을 수 없습니다: " + tokenizerPath);
                        return;
                    }
                    String resControlNet = resolveSdInputPath(controlNetPath, sdVaultRoot, "checkpoints", effModelDir);
                    if (resControlNet == null) {
                        call.reject("ControlNet 파일을 찾을 수 없습니다: " + controlNetPath);
                        return;
                    }

                    if (resCkpt.isEmpty() && resDiff.isEmpty() && effModelDir.isEmpty()) {
                        call.reject("실행할 로컬 SD 모델(Checkpoint 또는 DiT 파일)이 선택되지 않았습니다. [모델 선택] 또는 [모델 설정]에서 모델 파일을 지정해 주세요.");
                        return;
                    }

                    final String normWeightType = normalizeSdGgmlWeightType(weightType);
                    final File sdCliBin = getNativeBinary("libsd_cli.so");
                    final boolean hasSdCli = sdCliBin.exists() && sdCliBin.canExecute();

                    String effCkpt = resCkpt;
                    String effDiff = resDiff;
                    String convertedModelPath = "";
                    String convertedModelField = "";
                    boolean modelConverted = false;
                    boolean sourceDeleted = false;
                    long freedSourceBytes = 0L;

                    // If a valid pre-converted GGUF already exists (in rona_vault, legacy kora_vault, or alongside source), reuse it immediately
                    if (isQuantizedGgufWeightType(normWeightType)) {
                        if (!effDiff.isEmpty() && isConvertibleSourceModelPath(effDiff)) {
                            File srcDiffFile = new File(effDiff);
                            long minBytes = Math.max(1024L * 1024L, Math.min(16L * 1024L * 1024L, srcDiffFile.length() / 16L));
                            File existingGguf = findExistingConvertedGgufFile(
                                srcDiffFile, normWeightType, sdVaultRoot, legacySdVaultRoot, minBytes
                            );
                            if (existingGguf != null) {
                                effDiff = canonicalPathOrAbs(existingGguf);
                                convertedModelPath = effDiff;
                                convertedModelField = "ditModelPath";
                                long freed = deleteConvertedSourceIfInVault(ctx, srcDiffFile, existingGguf, minBytes);
                                if (freed > 0L) {
                                    sourceDeleted = true;
                                    freedSourceBytes += freed;
                                }
                            }
                        } else if (!effCkpt.isEmpty() && isConvertibleSourceModelPath(effCkpt)) {
                            File srcCkptFile = new File(effCkpt);
                            long minBytes = Math.max(1024L * 1024L, Math.min(16L * 1024L * 1024L, srcCkptFile.length() / 16L));
                            File existingGguf = findExistingConvertedGgufFile(
                                srcCkptFile, normWeightType, sdVaultRoot, legacySdVaultRoot, minBytes
                            );
                            if (existingGguf != null) {
                                effCkpt = canonicalPathOrAbs(existingGguf);
                                convertedModelPath = effCkpt;
                                convertedModelField = "checkpointPath";
                                long freed = deleteConvertedSourceIfInVault(ctx, srcCkptFile, existingGguf, minBytes);
                                if (freed > 0L) {
                                    sourceDeleted = true;
                                    freedSourceBytes += freed;
                                }
                            }
                        }
                    }

                    boolean primaryIsGguf = (!effDiff.isEmpty() && effDiff.toLowerCase(Locale.ROOT).endsWith(".gguf"))
                        || (!effCkpt.isEmpty() && effCkpt.toLowerCase(Locale.ROOT).endsWith(".gguf"));
                    String effServerWeightType = primaryIsGguf ? "" : normWeightType;

                    String effDisplayName = !modelName.isEmpty()
                        ? modelName
                        : (!effDiff.isEmpty() ? new File(effDiff).getName() : (!effCkpt.isEmpty() ? new File(effCkpt).getName() : "sd-server"));

                    String reqSignature = String.join("|",
                        String.valueOf(port),
                        effCkpt, effDiff, resHighNoise, resUncond,
                        resVae, resAudioVae, resTae, resClipL, resClipG, resT5,
                        resLlm, resLlmVision, resEmbeddingsConnectors, resClipVision, resTokenizer, resControlNet,
                        effServerWeightType, prediction, vaeFormat, rngType, tensorTypeRules, loraApplyMode,
                        requestedBackend, hexagonDevicesSpec, String.valueOf(vramBudgetMb), autoFit, effModelDir, effLoraDir, extraArgs,
                        String.valueOf(requestedThreads), flashAttn, mmapMode,
                        offloadParamsToCpu, keepClipOnCpu, keepControlNetOnCpu, keepVaeOnCpu,
                        diffusionFlashAttn, vaeTiling, String.valueOf(forceVaeOnCpu),
                        String.valueOf(vulkanSafeMode), String.valueOf(vulkanCompatLevel)
                    );

                    if (sdProcess != null && sdProcess.isAlive() && reqSignature.equals(sdLoadedSignature)) {
                        if (checkLocalSdHttpOk("http://127.0.0.1:" + port + "/sdcpp/v1/capabilities")) {
                            if (mlKitBridge != null) {
                                try { mlKitBridge.releaseFeature("all"); } catch (Throwable ignored) {}
                            }
                            if (llamaProcess != null || liteRtRuntime.isLoaded() || aiCoreBridge.isLoaded()) {
                                ensureAllLocalEnginesUnloadedInternal("startSdServer.reuse", false, true, null, true);
                            }
                            MemoryStats reuseMem = readRealMemoryStats();
                            long reuseAvailBytes = reuseMem.kernelAvailBytes > 0L ? reuseMem.kernelAvailBytes : reuseMem.availBytes;
                            sdAvailRamMb = reuseAvailBytes > 0L ? (reuseAvailBytes / (1024L * 1024L)) : sdAvailRamMb;
                            sdTotalRamMb = reuseMem.totalBytes > 0L ? (reuseMem.totalBytes / (1024L * 1024L)) : sdTotalRamMb;
                            if (sdTimingCycleDone && !"error".equals(sdCurrentStage)) {
                                setSdCurrentStage("ready");
                            }
                            JSObject reusedRet = new JSObject();
                            reusedRet.put("ok", true);
                            reusedRet.put("reused", true);
                            reusedRet.put("baseUrl", "http://127.0.0.1:" + port);
                            reusedRet.put("port", port);
                            reusedRet.put("localApiToken", getOrCreateLocalSdApiToken());
                            reusedRet.put("backend", sdActiveBackend);
                            reusedRet.put("fallbackReason", sdFallbackReason);
                            reusedRet.put("diagSummary", sdDiagnosticSummary);
                            reusedRet.put("availRamMb", sdAvailRamMb);
                            reusedRet.put("totalRamMb", sdTotalRamMb);
                            reusedRet.put("modelName", sdLoadedModel);
                            reusedRet.put("loraModelDir", effLoraDir);
                            reusedRet.put("convertedModelPath", convertedModelPath);
                            reusedRet.put("convertedModelField", convertedModelField);
                            reusedRet.put("modelConverted", false);
                            reusedRet.put("sourceDeleted", sourceDeleted);
                            reusedRet.put("freedSourceBytes", freedSourceBytes);
                            call.resolve(reusedRet);
                            return;
                        }
                    }

                    // Exclusive resource dedication: unload GGUF, LiteRT-LM, AICore, ML Kit, and any prior SD process
                    ensureAllLocalEnginesUnloadedInternal("startSdServer", false, false, null, true);

                    int availCores = Math.max(2, Runtime.getRuntime().availableProcessors());
                    int effThreads = requestedThreads > 0
                        ? Math.max(1, Math.min(availCores, requestedThreads))
                        : detectPerformanceCoreCount();
                    final int sdBatchCpuThreads = requestedThreads > 0
                        ? effThreads
                        : detectSdBatchCpuThreadCount(availCores, effThreads);

                    if (isQuantizedGgufWeightType(normWeightType)) {
                        boolean needsDiffConvert = !effDiff.isEmpty() && isConvertibleSourceModelPath(effDiff);
                        boolean needsCkptConvert = !needsDiffConvert && !effCkpt.isEmpty() && isConvertibleSourceModelPath(effCkpt);
                        if ((needsDiffConvert || needsCkptConvert) && !hasSdCli) {
                            call.reject("내장 GGUF 양자화 변환 바이너리(libsd_cli.so)가 없어 " + normWeightType + " 변환을 실행할 수 없습니다.");
                            return;
                        }
                        if (needsDiffConvert) {
                            File srcFile = new File(effDiff);
                            File outFile = buildConvertedGgufTargetFile(srcFile, normWeightType, sdVaultRoot);
                            SdConvertOutcome outcome = convertSdModelInternal(
                                sdCliBin, srcFile, outFile, normWeightType, tensorTypeRules, effThreads, false
                            );
                            effDiff = canonicalPathOrAbs(outcome.outputFile);
                            convertedModelPath = effDiff;
                            convertedModelField = "ditModelPath";
                            modelConverted = !outcome.skipped;
                            if (outcome.sourceDeleted) {
                                sourceDeleted = true;
                                freedSourceBytes += outcome.freedSourceBytes;
                            }
                        } else if (needsCkptConvert) {
                            File srcFile = new File(effCkpt);
                            File outFile = buildConvertedGgufTargetFile(srcFile, normWeightType, sdVaultRoot);
                            SdConvertOutcome outcome = convertSdModelInternal(
                                sdCliBin, srcFile, outFile, normWeightType, tensorTypeRules, effThreads, false
                            );
                            effCkpt = canonicalPathOrAbs(outcome.outputFile);
                            convertedModelPath = effCkpt;
                            convertedModelField = "checkpointPath";
                            modelConverted = !outcome.skipped;
                            if (outcome.sourceDeleted) {
                                sourceDeleted = true;
                                freedSourceBytes += outcome.freedSourceBytes;
                            }
                        }
                        primaryIsGguf = (!effDiff.isEmpty() && effDiff.toLowerCase(Locale.ROOT).endsWith(".gguf"))
                            || (!effCkpt.isEmpty() && effCkpt.toLowerCase(Locale.ROOT).endsWith(".gguf"));
                        effServerWeightType = primaryIsGguf ? "" : normWeightType;
                        reqSignature = String.join("|",
                            String.valueOf(port),
                            effCkpt, effDiff, resHighNoise, resUncond,
                            resVae, resAudioVae, resTae, resClipL, resClipG, resT5,
                            resLlm, resLlmVision, resEmbeddingsConnectors, resClipVision, resTokenizer, resControlNet,
                            effServerWeightType, prediction, vaeFormat, rngType, tensorTypeRules, loraApplyMode,
                            requestedBackend, hexagonDevicesSpec, String.valueOf(vramBudgetMb), autoFit, effModelDir, effLoraDir, extraArgs,
                            String.valueOf(requestedThreads), flashAttn, mmapMode,
                            offloadParamsToCpu, keepClipOnCpu, keepControlNetOnCpu, keepVaeOnCpu,
                            diffusionFlashAttn, vaeTiling, String.valueOf(forceVaeOnCpu),
                            String.valueOf(vulkanSafeMode), String.valueOf(vulkanCompatLevel)
                        );
                    }

                    sdOpenClRuntimeFailed = false;
                    sdHexagonRuntimeFailed = false;
                    sdFallbackReason = "";
                    List<String> modeOrder = resolveSdExecutionModes(requestedBackend);
                    List<String> detectedHtp = modeOrder.contains("hexagon")
                        ? probeSdHexagonDevices(sdBin)
                        : Collections.emptyList();
                    List<String> requestedHtp = modeOrder.contains("hexagon")
                        ? parseRequestedHtpDevices(hexagonDevicesSpec, detectedHtp)
                        : Collections.emptyList();
                    String launchErr = null;
                    String hexagonFailDetail = "";
                    List<String> hexagonRawStderrLines = new ArrayList<>();
                    String openClFailDetail = "";
                    List<String> openClRawStderrLines = new ArrayList<>();
                    for (int mi = 0; mi < modeOrder.size(); mi++) {
                        String candidateMode = modeOrder.get(mi);
                        int modeThreads = requestedThreads > 0
                            ? effThreads
                            : sdBatchCpuThreads;
                        List<String> candidateHtp = "hexagon".equals(candidateMode)
                            ? requestedHtp
                            : Collections.emptyList();
                        launchErr = launchSdServer(
                            sdBin, port, effDisplayName, effModelDir, effLoraDir,
                            effCkpt, effDiff, resHighNoise, resUncond,
                            resVae, resAudioVae, resTae, resClipL, resClipG, resT5,
                            resLlm, resLlmVision, resEmbeddingsConnectors, resClipVision, resTokenizer, resControlNet,
                            effServerWeightType, prediction, vaeFormat, rngType, tensorTypeRules, loraApplyMode,
                            modeThreads, vramBudgetMb, autoFit, flashAttn, mmapMode, offloadParamsToCpu,
                            keepClipOnCpu, keepControlNetOnCpu, keepVaeOnCpu,
                            diffusionFlashAttn, vaeTiling, extraArgs, candidateMode,
                            candidateHtp, forceVaeOnCpu, vulkanSafeMode, vulkanCompatLevel
                        );
                        if (launchErr != null && "hexagon".equals(candidateMode) && candidateHtp.size() > 1) {
                            stopSdInternal();
                            List<String> singleHtp = Collections.singletonList(candidateHtp.get(0));
                            launchErr = launchSdServer(
                                sdBin, port, effDisplayName, effModelDir, effLoraDir,
                                effCkpt, effDiff, resHighNoise, resUncond,
                                resVae, resAudioVae, resTae, resClipL, resClipG, resT5,
                                resLlm, resLlmVision, resEmbeddingsConnectors, resClipVision, resTokenizer, resControlNet,
                                effServerWeightType, prediction, vaeFormat, rngType, tensorTypeRules, loraApplyMode,
                                modeThreads, vramBudgetMb, autoFit, flashAttn, mmapMode, offloadParamsToCpu,
                                keepClipOnCpu, keepControlNetOnCpu, keepVaeOnCpu,
                                diffusionFlashAttn, vaeTiling, extraArgs, candidateMode,
                                singleHtp, forceVaeOnCpu, vulkanSafeMode, vulkanCompatLevel
                            );
                        }
                        if (launchErr == null) {
                            String activeFallbackDetail = !openClFailDetail.isEmpty() && !"opencl".equals(candidateMode)
                                ? openClFailDetail
                                : (!hexagonFailDetail.isEmpty() && !"hexagon".equals(candidateMode) ? hexagonFailDetail : "");
                            String activeFallbackTitle = !openClFailDetail.isEmpty() && !"opencl".equals(candidateMode)
                                ? "OpenCL"
                                : "Hexagon HTP";
                            List<String> activeFallbackLines = !openClFailDetail.isEmpty() && !"opencl".equals(candidateMode)
                                ? openClRawStderrLines
                                : hexagonRawStderrLines;
                            if (!activeFallbackDetail.isEmpty()) {
                                sdFallbackReason = activeFallbackDetail;
                                sdActiveBackend = sdActiveBackend + " · " + activeFallbackTitle + " 폴백(" + activeFallbackDetail + ")";
                                StringBuilder fbSb = new StringBuilder();
                                fbSb.append("[KORA-SD-FALLBACK] ")
                                    .append(activeFallbackTitle)
                                    .append(" 실패 → ")
                                    .append(candidateMode.toUpperCase(Locale.ROOT))
                                    .append(" 폴백 | 사유: ")
                                    .append(activeFallbackDetail);
                                for (String rawErrLine : activeFallbackLines) {
                                    fbSb.append("\n  stderr> ").append(rawErrLine);
                                }
                                String fbBlock = fbSb.toString();
                                enqueueSdLastRunLogLine(fbBlock);
                                sdDiagnosticSummary = fbBlock + "\n" + sdDiagnosticSummary;
                                synchronized (sdLogRing) {
                                    for (int ri = activeFallbackLines.size() - 1; ri >= 0; ri--) {
                                        sdLogRing.addFirst("  stderr> " + activeFallbackLines.get(ri));
                                    }
                                    sdLogRing.addFirst("[KORA-SD-FALLBACK] " + activeFallbackTitle + " 실패 → "
                                        + candidateMode.toUpperCase(Locale.ROOT)
                                        + " 폴백 | 사유: " + activeFallbackDetail);
                                }
                            }
                            break;
                        }
                        if ("hexagon".equals(candidateMode)) {
                            sdHexagonRuntimeFailed = true;
                            hexagonRawStderrLines = getRawSdStderrSnapshot(5, "hexagon");
                            hexagonFailDetail = extractSdBackendFailureReason(
                                hexagonRawStderrLines, getSdLogTail(), sdLastAttemptRawExit, sdLastAttemptWasAlive, "hexagon"
                            );
                        } else if ("opencl".equals(candidateMode)) {
                            sdOpenClRuntimeFailed = true;
                            openClRawStderrLines = getRawSdStderrSnapshot(5);
                            openClFailDetail = extractOpenClFailureReason(
                                openClRawStderrLines, getSdLogTail(), sdLastAttemptRawExit, sdLastAttemptWasAlive
                            );
                        }
                        stopSdInternal();
                    }

                    if (launchErr != null) {
                        if (!hexagonFailDetail.isEmpty() && !launchErr.contains("Hexagon")) {
                            launchErr = "[Hexagon HTP 실패 사유: " + hexagonFailDetail + "]\n" + launchErr;
                        }
                        if (!openClFailDetail.isEmpty() && !launchErr.contains("OpenCL")) {
                            launchErr = "[OpenCL 실패 사유: " + openClFailDetail + "]\n" + launchErr;
                        }
                        call.reject(launchErr);
                        return;
                    }

                    sdLoadedSignature = reqSignature;
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("reused", false);
                    ret.put("baseUrl", "http://127.0.0.1:" + port);
                    ret.put("port", port);
                    ret.put("localApiToken", getOrCreateLocalSdApiToken());
                    ret.put("backend", sdActiveBackend);
                    ret.put("fallbackReason", sdFallbackReason);
                    ret.put("diagSummary", sdDiagnosticSummary);
                    ret.put("availRamMb", sdAvailRamMb);
                    ret.put("totalRamMb", sdTotalRamMb);
                    ret.put("modelName", sdLoadedModel);
                    ret.put("loraModelDir", effLoraDir);
                    ret.put("convertedModelPath", convertedModelPath);
                    ret.put("convertedModelField", convertedModelField);
                    ret.put("modelConverted", modelConverted);
                    ret.put("sourceDeleted", sourceDeleted);
                    ret.put("freedSourceBytes", freedSourceBytes);
                    call.resolve(ret);
                } catch (Exception e) {
                    stopSdInternal();
                    call.reject("내장 SD 서버 시작 실패: " + (e.getMessage() != null ? e.getMessage() : e.toString()));
                }
            }
        });
    }

    private String launchSdServer(
        File sdBin,
        int port,
        String displayName,
        String modelDir,
        String loraDir,
        String checkpointPath,
        String diffusionModelPath,
        String highNoisePath,
        String uncondPath,
        String vaePath,
        String audioVaePath,
        String taePath,
        String clipLPath,
        String clipGPath,
        String t5xxlPath,
        String llmPath,
        String llmVisionPath,
        String embeddingsConnectorsPath,
        String clipVisionPath,
        String tokenizerPath,
        String controlNetPath,
        String weightType,
        String prediction,
        String vaeFormat,
        String rngType,
        String tensorTypeRules,
        String loraApplyMode,
        int threads,
        int vramBudgetMb,
        String autoFit,
        String flashAttn,
        String mmapMode,
        String offloadParamsToCpu,
        String keepClipOnCpu,
        String keepControlNetOnCpu,
        String keepVaeOnCpu,
        String diffusionFlashAttn,
        String vaeTiling,
        String extraArgs,
        String backendMode,
        List<String> selectedHtpDevices,
        boolean forceVaeOnCpu,
        boolean vulkanSafeMode,
        int vulkanCompatLevel
    ) throws Exception {
        final String normMode = safeTrimStr(backendMode).toLowerCase(Locale.ROOT);
        final boolean useCpuOnly = "cpu".equals(normMode);
        final boolean useHexagon = "hexagon".equals(normMode);
        final boolean useOpenCl = "opencl".equals(normMode);
        final int effCompat = (useCpuOnly || useHexagon || useOpenCl) ? 0 : Math.max(vulkanSafeMode ? 1 : 0, Math.min(2, vulkanCompatLevel));
        final boolean isSafeOrCompat = !useCpuOnly && !useHexagon && !useOpenCl && effCompat > 0;
        sdPort = port;
        sdLastRunWasNeodragon = false;
        sdLoadedModel = displayName;
        sdLoadedSignature = "";
        sdBackendKind = useCpuOnly ? "cpu" : (useHexagon ? "hexagon" : (useOpenCl ? "opencl" : "vulkan"));
        resetSdStageTracking("loading");
        sdLastLogLine = "";
        sdLastExitCode = -1;
        sdLastAttemptRawExit = Integer.MIN_VALUE;
        sdLastAttemptWasAlive = false;
        sdLastCrashReason = "";
        sdLastCliArgsSummary = "";
        sdLastPollError = "";
        sdLastPollHttpStatus = 0;
        sdVulkanCompatLevel = effCompat;
        sdVulkanSafeActive = isSafeOrCompat;
        synchronized (sdLogRing) {
            sdLogRing.clear();
        }
        synchronized (sdProcessRawLines) {
            sdProcessRawLines.clear();
        }

        File sdOutputDir = new File(getContext().getCacheDir(), "sd_output");
        if (!sdOutputDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            sdOutputDir.mkdirs();
        }
        ensureNoMediaFile(sdOutputDir, false);

        List<String> cmd = new ArrayList<>();
        cmd.add(sdBin.getAbsolutePath());
        cmd.add("--listen-ip");
        cmd.add("127.0.0.1");
        cmd.add("--listen-port");
        cmd.add(String.valueOf(port));
        cmd.add("--cors-origins");
        cmd.add("https://localhost,http://localhost,capacitor://localhost,http://127.0.0.1,http://127.0.0.1:" + port);
        cmd.add("--api-key");
        cmd.add(getOrCreateLocalSdApiToken());
        cmd.add("--output-dir");
        cmd.add(sdOutputDir.getAbsolutePath());
        cmd.add("--no-media-view");
        cmd.add("--log-level");
        cmd.add("info");

        if (!modelDir.isEmpty() && new File(modelDir).isDirectory()) {
            cmd.add("--model-dir");
            cmd.add(modelDir);
        }
        if (!loraDir.isEmpty() && new File(loraDir).isDirectory()) {
            cmd.add("--lora-model-dir");
            cmd.add(loraDir);
        }
        File sdVaultForUpscalers = getKoraVaultSdModelsDir(getContext());
        if (sdVaultForUpscalers != null) {
            ensureNoMediaFile(getKoraVaultRoot(getContext()), false);
            ensureNoMediaFile(sdVaultForUpscalers, false);
            File upscalersDir = new File(sdVaultForUpscalers, "upscalers");
            if (!upscalersDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                upscalersDir.mkdirs();
            }
            ensureNoMediaFile(upscalersDir, false);
            cmd.add("--hires-upscalers-dir");
            cmd.add(canonicalPathOrAbs(upscalersDir));
        }
        if (!checkpointPath.isEmpty()) {
            cmd.add("--model");
            cmd.add(checkpointPath);
        }
        if (!diffusionModelPath.isEmpty()) {
            cmd.add("--diffusion-model");
            cmd.add(diffusionModelPath);
        }
        if (!highNoisePath.isEmpty()) {
            cmd.add("--high-noise-diffusion-model");
            cmd.add(highNoisePath);
        }
        if (!uncondPath.isEmpty()) {
            cmd.add("--uncond-diffusion-model");
            cmd.add(uncondPath);
        }
        if (!vaePath.isEmpty()) {
            cmd.add("--vae");
            cmd.add(vaePath);
        }
        if (!audioVaePath.isEmpty()) {
            cmd.add("--audio-vae");
            cmd.add(audioVaePath);
        }
        if (!taePath.isEmpty()) {
            cmd.add("--tae");
            cmd.add(taePath);
        }
        if (!clipLPath.isEmpty()) {
            cmd.add("--clip_l");
            cmd.add(clipLPath);
        }
        if (!clipGPath.isEmpty()) {
            cmd.add("--clip_g");
            cmd.add(clipGPath);
        }
        if (!t5xxlPath.isEmpty()) {
            cmd.add("--t5xxl");
            cmd.add(t5xxlPath);
        }
        if (!llmPath.isEmpty()) {
            cmd.add("--llm");
            cmd.add(llmPath);
        }
        if (!llmVisionPath.isEmpty()) {
            cmd.add("--llm_vision");
            cmd.add(llmVisionPath);
        }
        if (!embeddingsConnectorsPath.isEmpty()) {
            cmd.add("--embeddings-connectors");
            cmd.add(embeddingsConnectorsPath);
        }
        if (!clipVisionPath.isEmpty()) {
            cmd.add("--clip_vision");
            cmd.add(clipVisionPath);
        }
        if (!tokenizerPath.isEmpty()) {
            cmd.add("--tokenizer");
            cmd.add(tokenizerPath);
        }
        if (!controlNetPath.isEmpty()) {
            cmd.add("--control-net");
            cmd.add(controlNetPath);
        }

        if (!weightType.isEmpty() && !"default".equalsIgnoreCase(weightType)) {
            cmd.add("--type");
            cmd.add(weightType);
        }
        String normPrediction = normalizeSdPredictionArg(prediction);
        if (!normPrediction.isEmpty()) {
            cmd.add("--prediction");
            cmd.add(normPrediction);
        }
        String normVaeFormat = normalizeSdVaeFormatArg(vaeFormat);
        if (!normVaeFormat.isEmpty()) {
            cmd.add("--vae-format");
            cmd.add(normVaeFormat);
        }
        String normRng = normalizeSdRngArg(rngType);
        if (!normRng.isEmpty()) {
            cmd.add("--rng");
            cmd.add(normRng);
        }
        if (!tensorTypeRules.isEmpty()) {
            cmd.add("--tensor-type-rules");
            cmd.add(tensorTypeRules);
        }
        cmd.add("--threads");
        cmd.add(String.valueOf(Math.max(1, threads)));

        final boolean hasTextEncoder = !llmPath.isEmpty() || !t5xxlPath.isEmpty() || !clipLPath.isEmpty() || !clipGPath.isEmpty();
        final boolean isHeavyDit = !diffusionModelPath.isEmpty() || !llmPath.isEmpty() || !t5xxlPath.isEmpty();
        // Measure only the active primary diffusion/checkpoint weight (not summing fallback/auxiliary paths)
        final long activePrimaryWeightBytes = !diffusionModelPath.isEmpty()
            ? fileLengthOrZero(diffusionModelPath) + fileLengthOrZero(highNoisePath)
            : fileLengthOrZero(checkpointPath);
        long totalWeightBytes = 0L;
        long maxComponentWeightBytes = 0L;
        for (String wp : new String[] {
            checkpointPath, diffusionModelPath, highNoisePath, uncondPath,
            llmPath, t5xxlPath, clipLPath, clipGPath, vaePath
        }) {
            long len = fileLengthOrZero(wp);
            if (len > 0L) {
                totalWeightBytes += len;
                if (len > maxComponentWeightBytes) maxComponentWeightBytes = len;
            }
        }
        MemoryStats memStats = readRealMemoryStats();
        // Use raw /proc/meminfo MemAvailable (kernelAvailBytes) rather than Android's conservative availMem threshold
        final long rawMemAvailBytes = memStats.kernelAvailBytes > 0L ? memStats.kernelAvailBytes : memStats.availBytes;
        sdAvailRamMb = rawMemAvailBytes > 0L ? (rawMemAvailBytes / (1024L * 1024L)) : 0L;
        sdTotalRamMb = memStats.totalBytes > 0L ? (memStats.totalBytes / (1024L * 1024L)) : 0L;
        double availGiB = rawMemAvailBytes / (1024.0 * 1024.0 * 1024.0);
        double totalGiB = memStats.totalBytes / (1024.0 * 1024.0 * 1024.0);
        final boolean ultraFlagshipAdreno = isUltraFlagshipAdrenoGpu();
        final boolean flagshipAdreno = ultraFlagshipAdreno || isFlagshipAdrenoGpu(totalGiB);
        final String modelHintLower = (displayName + " " + diffusionModelPath + " " + checkpointPath).toLowerCase(Locale.ROOT);
        final boolean isMobileRamLimited = totalWeightBytes > 1_500_000_000L || (totalGiB > 0.0 && totalGiB <= 16.5);
        final long primaryDitBytes = activePrimaryWeightBytes > 0L ? activePrimaryWeightBytes : maxComponentWeightBytes;
        final long vaeWeightBytes = fileLengthOrZero(vaePath);
        final long ditPlusVaeBytes = primaryDitBytes + vaeWeightBytes;
        // Keep DiT weights resident in RAM/GPU whenever MemAvailable covers DiT + ~1.35 GB working set;
        // keep VAE resident in RAM too (te=disk only) when free RAM covers DiT + VAE + 1.35 GB.
        final long residentFloorBytes = 1_350_000_000L;
        final boolean allWeightsFitResident = !isSafeOrCompat
            && totalWeightBytes > 0L
            && rawMemAvailBytes >= (totalWeightBytes + 1_800_000_000L);
        final boolean ditFitsResident = !isSafeOrCompat
            && primaryDitBytes > 0L
            && (rawMemAvailBytes <= 0L || rawMemAvailBytes >= (primaryDitBytes + residentFloorBytes));
        final boolean vaeHasRoomyAvailRam = rawMemAvailBytes >= (4L * 1024L * 1024L * 1024L)
            && (vaeWeightBytes <= 0L || vaeWeightBytes <= 600_000_000L);
        final boolean vaeFitsResident = !isSafeOrCompat
            && ((ditFitsResident
                    && (rawMemAvailBytes <= 0L || rawMemAvailBytes >= (ditPlusVaeBytes + 1_350_000_000L)))
                || vaeHasRoomyAvailRam);

        List<String> compParts = new ArrayList<>();
        if (!checkpointPath.isEmpty()) compParts.add("model=" + new File(checkpointPath).getName());
        if (!diffusionModelPath.isEmpty()) compParts.add("diffusion_model=" + new File(diffusionModelPath).getName());
        if (!llmPath.isEmpty()) compParts.add("llm=" + new File(llmPath).getName());
        if (!clipLPath.isEmpty()) compParts.add("clip_l=" + new File(clipLPath).getName());
        if (!clipGPath.isEmpty()) compParts.add("clip_g=" + new File(clipGPath).getName());
        if (!t5xxlPath.isEmpty()) compParts.add("t5xxl=" + new File(t5xxlPath).getName());
        if (!tokenizerPath.isEmpty()) compParts.add("tokenizer=" + new File(tokenizerPath).getName());
        if (!vaePath.isEmpty()) compParts.add("vae=" + new File(vaePath).getName());
        if (!audioVaePath.isEmpty()) compParts.add("audio_vae=" + new File(audioVaePath).getName());
        if (!embeddingsConnectorsPath.isEmpty()) compParts.add("connectors=" + new File(embeddingsConnectorsPath).getName());
        if (!taePath.isEmpty()) compParts.add("tae=" + new File(taePath).getName());
        sdLoadedComponentsSummary = String.join(", ", compParts);

        // Shared mobile memory & execution safeguards (keep segment prefetch ON; never pass --disable-prefetch)
        cmd.add("--conditioning-cache-size");
        cmd.add("8");
        cmd.add("--batched-cfg");
        cmd.add("off");
        // Enable --mmap on OpenCL and CPU so CPU text encoders (e.g. Qwen 3.5 9B) use reclaimable OS page cache;
        // disable --mmap by default on Vulkan (FUSE fault guard) and Hexagon (16 MiB pread streaming handles disk reads).
        boolean useMmap = "on".equalsIgnoreCase(mmapMode)
            || ((useCpuOnly || useOpenCl) && !"off".equalsIgnoreCase(mmapMode));
        if (useMmap) {
            cmd.add("--mmap");
        }
        if ("on".equalsIgnoreCase(vaeTiling)) {
            final String cliTileSize;
            final String cliTileOverlap;
            if (availGiB >= 5.0) {
                cliTileSize = "1024x1024";
                cliTileOverlap = "0.125";
            } else if (availGiB >= 3.8) {
                cliTileSize = "768x768";
                cliTileOverlap = "0.125";
            } else if (rawMemAvailBytes <= 0L || availGiB >= 3.0) {
                cliTileSize = "544x544";
                cliTileOverlap = useHexagon ? "0.25" : "0.125";
            } else {
                cliTileSize = "512x512";
                cliTileOverlap = useHexagon ? "0.25" : "0.125";
            }
            cmd.add("--vae-tiling");
            cmd.add("--vae-tile-size");
            cmd.add(cliTileSize);
            cmd.add("--vae-tile-overlap");
            cmd.add(cliTileOverlap);
        }

        final boolean explicitDisableOffload = "off".equalsIgnoreCase(offloadParamsToCpu);
        final boolean explicitForceOffload = "on".equalsIgnoreCase(offloadParamsToCpu);
        final String paramsBackendArg;
        if (explicitDisableOffload) {
            paramsBackendArg = "resident";
        } else if (useHexagon) {
            final boolean isHexagonV81OrNewer = sdDetectedHexagonArch >= 81
                || (sdDetectedHexagonArch == 0 && parseQualcommFlagshipSeries(getDetectedSocUpper()) >= 8840);
            if (explicitForceOffload || isSafeOrCompat) {
                paramsBackendArg = "all=disk";
            } else if (isHexagonV81OrNewer) {
                if (totalWeightBytes > 0L
                    && totalWeightBytes <= 5_800_000_000L
                    && rawMemAvailBytes >= (totalWeightBytes + 1_900_000_000L)) {
                    paramsBackendArg = "resident";
                } else if (ditPlusVaeBytes > 0L
                    && ditPlusVaeBytes <= 6_600_000_000L
                    && rawMemAvailBytes >= (ditPlusVaeBytes + 1_850_000_000L)) {
                    paramsBackendArg = "te=disk";
                } else if (vaeWeightBytes > 0L
                    && vaeWeightBytes <= 1_300_000_000L
                    && rawMemAvailBytes >= (vaeWeightBytes + 3_200_000_000L)) {
                    paramsBackendArg = "diffusion=disk,te=disk";
                } else {
                    paramsBackendArg = "all=disk";
                }
            } else {
                paramsBackendArg = "all=disk";
            }
        } else {
            if (explicitForceOffload) {
                paramsBackendArg = "all=disk";
            } else if (allWeightsFitResident) {
                paramsBackendArg = "resident";
            } else if (ditFitsResident) {
                paramsBackendArg = "te=disk";
            } else if (vaeFitsResident) {
                paramsBackendArg = "diffusion=disk,te=disk";
            } else {
                paramsBackendArg = "all=disk";
            }
        }
        final boolean useParamsEviction = !"resident".equals(paramsBackendArg);
        if (useParamsEviction) {
            cmd.add("--params-backend");
            cmd.add(paramsBackendArg);
        }

        // Default LORA_APPLY_AUTO ("auto"): merges non-quantized weights and applies forward LoRA on quantized/disk weights.
        String normLoraApplyMode = normalizeSdLoraApplyModeArg(loraApplyMode);
        if (normLoraApplyMode.isEmpty()) {
            normLoraApplyMode = "auto";
        }
        // Hexagon HTP0 buffers do not support CPY on quantized tensors (e.g. q4_0), which triggers
        // ggml-backend.cpp:1099 SIGABRT (134) under --lora-apply-mode immediately.
        final boolean loraHtpSafeFallback = useHexagon && "immediately".equals(normLoraApplyMode);
        if (loraHtpSafeFallback) {
            normLoraApplyMode = "auto";
        }
        final String loraApplyModeDiag = loraHtpSafeFallback ? "auto(htp-safe)" : normLoraApplyMode;
        cmd.add("--lora-apply-mode");
        cmd.add(normLoraApplyMode);

        // Explicitly disable sd.cpp's hidden default auto_fit=true unless user explicitly turns autoFit="on",
        // preventing RunPlan from overriding vae=CPU/te=CPU onto GPUOpenCL or re-probing device budgets.
        final String effAutoFitArg = "on".equalsIgnoreCase(autoFit) ? "on" : "off";
        String resolvedBackendArg = "auto";
        String resolvedAttnArg = "auto";
        String effectiveTeLoc = "CPU";
        String effectiveVaeLoc = "CPU";
        final double safeHeadroomGiB = availGiB > 1.5 ? Math.max(1.5, availGiB - 1.5) : 0.0;

        if (useCpuOnly) {
            resolvedBackendArg = "cpu";
            effectiveTeLoc = "CPU";
            effectiveVaeLoc = "CPU";
            cmd.add("--backend");
            cmd.add(resolvedBackendArg);
            cmd.add("--auto-fit");
            cmd.add(effAutoFitArg);
            if (!"off".equalsIgnoreCase(flashAttn)) {
                resolvedAttnArg = "on".equalsIgnoreCase(flashAttn) ? "on" : "off,diffusion=on,vae=on";
                cmd.add("--flash-attn");
                cmd.add(resolvedAttnArg);
            }
            sdBackendOffloadSuffix = "";
            sdActiveBackend = "CPU";
        } else if (useHexagon) {
            final List<String> requestedList = (selectedHtpDevices != null && !selectedHtpDevices.isEmpty())
                ? selectedHtpDevices
                : Collections.singletonList("HTP0");
            // On single physical CDSP mobile SoCs, fanning out into 4 virtual HTP sessions with disk streaming
            // multiplies FastRPC/VTCM/graph-cut overhead without adding NPU hardware or avoiding disk streaming.
            final List<String> effectiveHtpList;
            if (requestedList.size() > 1 && sdDetectedPhysicalCdspCount <= 1) {
                effectiveHtpList = useParamsEviction
                    ? Collections.singletonList(requestedList.get(0))
                    : requestedList.subList(0, Math.min(2, requestedList.size()));
            } else {
                effectiveHtpList = requestedList;
            }
            final String primaryHtp = effectiveHtpList.get(0);
            final String diffusionHtp = effectiveHtpList.size() > 1 ? String.join("&", effectiveHtpList) : primaryHtp;
            final boolean offloadTeToCpuHex = "on".equalsIgnoreCase(keepClipOnCpu);
            final boolean offloadVaeToCpuHex = forceVaeOnCpu || "on".equalsIgnoreCase(keepVaeOnCpu);
            final boolean offloadCnToCpuHex = !controlNetPath.isEmpty() && "on".equalsIgnoreCase(keepControlNetOnCpu);
            final String teTarget = offloadTeToCpuHex ? "CPU" : primaryHtp;
            final String vaeTarget = offloadVaeToCpuHex ? "CPU" : primaryHtp;
            List<String> backendParts = new ArrayList<>();
            backendParts.add("diffusion=" + diffusionHtp);
            backendParts.add("te=" + teTarget);
            backendParts.add("vae=" + vaeTarget);
            if (offloadCnToCpuHex) {
                backendParts.add("controlnet=CPU");
            }
            resolvedBackendArg = String.join(",", backendParts);
            cmd.add("--backend");
            cmd.add(resolvedBackendArg);
            if (effectiveHtpList.size() > 1) {
                cmd.add("--split-mode");
                cmd.add("layer");
            }
            cmd.add("--auto-fit");
            cmd.add(effAutoFitArg);

            final int sessionDiv = Math.max(1, effectiveHtpList.size());
            if (vramBudgetMb > 0) {
                double userVramGiB = Math.max(1.0, Math.min(12.0, (vramBudgetMb / 1024.0) / sessionDiv));
                cmd.add("--max-vram");
                cmd.add(String.format(Locale.US, "%.2f", userVramGiB));
            } else {
                double archCapGiB = resolveSdHexagonArchCapGiB(sdDetectedHexagonArch, totalGiB);
                double hexReserveGiB = availGiB >= 5.5 ? 1.30 : (availGiB >= 4.0 ? 1.55 : 1.90);
                double hexAvailHeadroom = availGiB > 0.0 ? Math.max(1.0, availGiB - hexReserveGiB) : archCapGiB;
                double perSessionHeadroom = Math.max(1.0, hexAvailHeadroom / sessionDiv);
                double safeHexVramGiB = Math.max(1.0, Math.min(perSessionHeadroom, archCapGiB));
                cmd.add("--max-vram");
                cmd.add(String.format(Locale.US, "%.2f", safeHexVramGiB));
            }

            if ("off".equalsIgnoreCase(flashAttn) && !"on".equalsIgnoreCase(diffusionFlashAttn)) {
                resolvedAttnArg = "off";
            } else {
                resolvedAttnArg = "on";
            }
            cmd.add("--flash-attn");
            cmd.add(resolvedAttnArg);

            if (!offloadVaeToCpuHex) {
                cmd.add("--conv-direct");
                cmd.add("auto,vae=on");
            }

            effectiveTeLoc = teTarget;
            effectiveVaeLoc = vaeTarget;
            List<String> suffixParts = new ArrayList<>();
            if (offloadTeToCpuHex) suffixParts.add("TE:CPU");
            if (offloadVaeToCpuHex) suffixParts.add("VAE:CPU");
            if (offloadCnToCpuHex) suffixParts.add("CN:CPU");
            sdBackendOffloadSuffix = suffixParts.isEmpty() ? "" : (" · " + String.join(" · ", suffixParts));
            String htpLabel = effectiveHtpList.size() > 1 ? String.join("+", effectiveHtpList) : primaryHtp;
            sdActiveBackend = "Hexagon NPU (" + htpLabel + ")" + sdBackendOffloadSuffix;
        } else if (useOpenCl) {
            List<String> backendOverrides = new ArrayList<>();
            List<String> suffixParts = new ArrayList<>();
            // Set GPUOpenCL as the default runtime device so diffusion and any unlisted module stay
            // on GPUOpenCL and never resolve to Vulkan0 in multi-backend static builds.
            backendOverrides.add("GPUOpenCL");
            final boolean offloadTeToCpuOpenCl = !"off".equalsIgnoreCase(keepClipOnCpu);
            final boolean offloadVaeToCpuOpenCl = forceVaeOnCpu || !"off".equalsIgnoreCase(keepVaeOnCpu);
            if (offloadTeToCpuOpenCl) {
                backendOverrides.add("te=CPU");
                suffixParts.add("TE:CPU");
                effectiveTeLoc = "CPU";
            } else {
                suffixParts.add("TE:OpenCL");
                effectiveTeLoc = "OpenCL";
            }
            if (offloadVaeToCpuOpenCl) {
                backendOverrides.add("vae=CPU");
                suffixParts.add("VAE:CPU");
                effectiveVaeLoc = "CPU";
            } else {
                suffixParts.add("VAE:OpenCL");
                effectiveVaeLoc = "OpenCL";
            }
            if (!controlNetPath.isEmpty() && !"off".equalsIgnoreCase(keepControlNetOnCpu)) {
                backendOverrides.add("controlnet=CPU");
                suffixParts.add("CN:CPU");
            }
            resolvedBackendArg = String.join(",", backendOverrides);
            cmd.add("--backend");
            cmd.add(resolvedBackendArg);
            cmd.add("--auto-fit");
            cmd.add(effAutoFitArg);

            if (vramBudgetMb > 0) {
                double userVramGiB = Math.max(1.0, Math.min(12.0, vramBudgetMb / 1024.0));
                cmd.add("--max-vram");
                cmd.add(String.format(Locale.US, "%.2f", userVramGiB));
            } else if (useParamsEviction && !ditFitsResident) {
                double streamVramGiB = (effCompat == 0 && availGiB >= 5.0)
                    ? Math.max(2.75, Math.min(7.0, availGiB - 1.35))
                    : 2.75;
                cmd.add("--max-vram");
                cmd.add(String.format(Locale.US, "%.2f", streamVramGiB));
            }

            if ("on".equalsIgnoreCase(flashAttn)) {
                resolvedAttnArg = "on";
            } else if ("off".equalsIgnoreCase(flashAttn) && !"on".equalsIgnoreCase(diffusionFlashAttn)) {
                resolvedAttnArg = "off";
            } else {
                // Enable NEON FP16 Flash Attention on CPU VAE while keeping OpenCL DK=512 JIT untouched
                resolvedAttnArg = offloadVaeToCpuOpenCl ? "off,diffusion=on,vae=on" : "off,diffusion=on";
            }
            cmd.add("--flash-attn");
            cmd.add(resolvedAttnArg);

            sdBackendOffloadSuffix = suffixParts.isEmpty() ? "" : (" · " + String.join(" · ", suffixParts));
            sdActiveBackend = "OpenCL (Adreno GPU)" + sdBackendOffloadSuffix;
        } else {
            boolean offloadTeToCpu = "on".equalsIgnoreCase(keepClipOnCpu)
                || (!"off".equalsIgnoreCase(keepClipOnCpu) && (hasTextEncoder || isHeavyDit || isSafeOrCompat || isMobileRamLimited));
            boolean offloadVaeToCpu = forceVaeOnCpu
                || "on".equalsIgnoreCase(keepVaeOnCpu)
                || (!"off".equalsIgnoreCase(keepVaeOnCpu) && (isHeavyDit || isSafeOrCompat));
            boolean offloadCnToCpu = !controlNetPath.isEmpty()
                && ("on".equalsIgnoreCase(keepControlNetOnCpu)
                    || (isSafeOrCompat && !"off".equalsIgnoreCase(keepControlNetOnCpu)));

            List<String> backendOverrides = new ArrayList<>();
            List<String> suffixParts = new ArrayList<>();
            if (offloadTeToCpu) {
                backendOverrides.add("te=cpu");
                suffixParts.add("TE:CPU");
                effectiveTeLoc = "CPU";
            } else {
                suffixParts.add("TE:Vulkan");
                effectiveTeLoc = "Vulkan";
            }
            if (offloadVaeToCpu) {
                backendOverrides.add("vae=cpu");
                suffixParts.add("VAE:CPU");
                effectiveVaeLoc = "CPU";
            } else {
                suffixParts.add("VAE:Vulkan");
                effectiveVaeLoc = "Vulkan";
            }
            if (offloadCnToCpu) {
                backendOverrides.add("controlnet=cpu");
                suffixParts.add("CN:CPU");
            }
            if (!backendOverrides.isEmpty()) {
                resolvedBackendArg = "Vulkan0," + String.join(",", backendOverrides);
            } else {
                resolvedBackendArg = "Vulkan0";
            }
            cmd.add("--backend");
            cmd.add(resolvedBackendArg);
            cmd.add("--auto-fit");
            cmd.add(effAutoFitArg);

            if (vramBudgetMb > 0) {
                double userVramGiB = Math.max(1.0, Math.min(12.0, vramBudgetMb / 1024.0));
                cmd.add("--max-vram");
                cmd.add(String.format(Locale.US, "%.1f", userVramGiB));
            } else if (availGiB > 1.5 && totalGiB > 2.0) {
                double vkHeadroomGiB = (effCompat == 0 && availGiB >= 5.0)
                    ? Math.max(1.5, availGiB - 1.35)
                    : safeHeadroomGiB;
                double budgetGiB = effCompat >= 2
                    ? Math.min(Math.min(availGiB * 0.25, totalGiB * 0.22), safeHeadroomGiB)
                    : (effCompat == 1
                        ? Math.min(Math.min(availGiB * 0.35, totalGiB * 0.30), safeHeadroomGiB)
                        : (availGiB >= 5.0
                            ? Math.min(vkHeadroomGiB, 7.0)
                            : Math.min(Math.min(availGiB * 0.55, totalGiB * 0.45), safeHeadroomGiB)));
                if (effCompat == 0 && ditFitsResident && primaryDitBytes > 0L) {
                    double neededResidentGiB = (primaryDitBytes / (1024.0 * 1024.0 * 1024.0)) + 1.0;
                    budgetGiB = Math.max(budgetGiB, Math.min(vkHeadroomGiB, neededResidentGiB));
                }
                double maxCap = effCompat >= 2 ? 2.5 : (effCompat == 1 ? 3.5 : (availGiB >= 5.0 ? 7.0 : 6.0));
                double minCap = effCompat >= 1 ? 1.5 : 2.0;
                budgetGiB = Math.max(minCap, Math.min(budgetGiB, maxCap));
                cmd.add("--max-vram");
                cmd.add(String.format(Locale.US, "%.1f", budgetGiB));
            }

            if (isSafeOrCompat) {
                resolvedAttnArg = "off";
            } else if ("on".equalsIgnoreCase(flashAttn)) {
                resolvedAttnArg = "on";
            } else if ("off".equalsIgnoreCase(flashAttn) && !"on".equalsIgnoreCase(diffusionFlashAttn)) {
                resolvedAttnArg = "off";
            } else {
                resolvedAttnArg = offloadVaeToCpu ? "off,diffusion=on,vae=on" : "off,diffusion=on";
            }
            cmd.add("--flash-attn");
            cmd.add(resolvedAttnArg);

            // Avoid slow Vulkan conv micro-benchmark probe stalls on mobile GPUs
            cmd.add("--conv-direct");
            cmd.add("off");

            sdBackendOffloadSuffix = suffixParts.isEmpty() ? "" : (" · " + String.join(" · ", suffixParts));
            String modeLabel = effCompat >= 2
                ? "Vulkan0 (호환 극대화)"
                : (effCompat == 1 ? "Vulkan0 (안전 모드)" : "Vulkan0");
            sdActiveBackend = modeLabel + sdBackendOffloadSuffix;
        }

        if (!extraArgs.isEmpty() && !extraArgs.startsWith("{")) {
            String[] tokens = extraArgs.split("\\s+");
            for (String tok : tokens) {
                if (!tok.isEmpty()) cmd.add(tok);
            }
        }

        ProcessBuilder pb = new ProcessBuilder(cmd);
        int maxHtpIdx = 0;
        final List<String> activeHtpDevices;
        if (useHexagon && selectedHtpDevices != null && !selectedHtpDevices.isEmpty()) {
            if (selectedHtpDevices.size() > 1 && sdDetectedPhysicalCdspCount <= 1) {
                activeHtpDevices = useParamsEviction
                    ? Collections.singletonList(selectedHtpDevices.get(0))
                    : selectedHtpDevices.subList(0, Math.min(2, selectedHtpDevices.size()));
            } else {
                activeHtpDevices = selectedHtpDevices;
            }
            for (String dev : activeHtpDevices) {
                if (dev != null && dev.length() == 4 && dev.startsWith("HTP")) {
                    int idx = dev.charAt(3) - '0';
                    if (idx > maxHtpIdx && idx <= 3) {
                        maxHtpIdx = idx;
                    }
                }
            }
        } else {
            activeHtpDevices = selectedHtpDevices;
        }
        final int htpSessionCount = useHexagon ? Math.max(1, Math.min(4, maxHtpIdx + 1)) : 1;
        configureNativeAcceleratorEnv(pb, useCpuOnly ? "cpu" : (useHexagon ? "hexagon" : (useOpenCl ? "opencl" : "vulkan")), htpSessionCount, isSafeOrCompat);
        Map<String, String> sdEnv = pb.environment();
        for (String oclKey : new String[] {
            "KORA_OPENCL_LIB",
            "KORA_OPENCL_DISABLE",
            "GGML_OPENCL_KERNEL_CACHE_DIR",
            "GGML_OPENCL_MM_MAX_GFLOP",
            "GGML_OPENCL_FA_SPLIT_HEADS",
            "GGML_OPENCL_FA_SPLIT_Q",
            "GGML_OPENCL_YIELD_EVERY",
            "GGML_OPENCL_YIELD_SLICE_US",
            "GGML_OPENCL_YIELD_US",
            "GGML_OPENCL_Q4_0_DENSE_DP4A",
            "GGML_OPENCL_Q4K_DENSE_DP4A",
            "GGML_OPENCL_Q5_DENSE_DP4A",
            "GGML_OPENCL_Q5K_DENSE_DP4A",
            "GGML_OPENCL_Q6K_DENSE_DP4A",
            "GGML_OPENCL_Q8_DENSE_DP4A",
            "GGML_OPENCL_XMEM_SDPA",
            "GGML_OPENCL_FUSED_QKV"
        }) {
            sdEnv.remove(oclKey);
        }
        String oclTuningDiag = "";
        if (useHexagon) {
            sdEnv.remove("LD_LIBRARY_PATH");
            sdEnv.remove("GGML_HEXAGON_ARCH");
            sdEnv.remove("GGML_HEXAGON_POWER_MODE");
            String hexDevicesStr = (activeHtpDevices != null && !activeHtpDevices.isEmpty())
                ? String.join(",", activeHtpDevices)
                : "HTP0";
            String collapseNote = (selectedHtpDevices != null && activeHtpDevices != null
                && selectedHtpDevices.size() > activeHtpDevices.size())
                ? (",collapsed=" + selectedHtpDevices.size() + "->" + activeHtpDevices.size() + "(cdsp=" + sdDetectedPhysicalCdspCount + ")")
                : "";
            sdEnv.put("GGML_HEXAGON_DEVICES", String.valueOf(htpSessionCount));
            sdEnv.put("GGML_HEXAGON_HOSTBUF", "0");
            sdEnv.remove("GGML_HEXAGON_MBUF");
            sdEnv.put("KORA_OPENCL_DISABLE", "1");
            oclTuningDiag = " | htp(devices=" + hexDevicesStr + ",sessions=" + htpSessionCount
                + collapseNote
                + ",power=default"
                + ",hostbuf=0"
                + ",libhtp=" + (!safeTrimStr(sdEnv.get("GGML_HEXAGON_LIBHTP_DIR")).isEmpty() ? "ok" : "missing") + ")";
        } else if (useOpenCl) {
            // CRITICAL (1:1 parity with llama-server OpenCL in configureNativeAcceleratorEnv):
            // 1) NEVER set LD_LIBRARY_PATH to /system/lib64:/vendor/lib64 on libsd_server.so (which links DT_NEEDED: libvulkan.so).
            //    Android 14-16 /system/bin/linker64 aborts before main() if LD_LIBRARY_PATH crosses APEX/system/vendor namespaces.
            // 2) NEVER set OCL_ICD_VENDORS to cache/opencl_icd/vendor.icd (/vendor/lib64/libOpenCL.so): libsd_server.so uses
            //    kora_opencl_android.c direct dlopen/sphal loading, and pointing OCL_ICD_VENDORS at libOpenCL.so causes
            //    Qualcomm's system ICD loader libOpenCL.so to hijack /vendor/etc/khronos/opencl/vendors/ and load itself (0 platforms).
            sdEnv.remove("LD_LIBRARY_PATH");
            sdEnv.remove("OCL_ICD_VENDORS");
            String vendorOclPath = findVendorOpenClPath();
            if (vendorOclPath != null) {
                sdEnv.put("KORA_OPENCL_LIB", vendorOclPath);
            }
            File oclCacheDir = new File(getContext().getCacheDir(), "opencl_kernels");
            if (!oclCacheDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                oclCacheDir.mkdirs();
            }
            sdEnv.put("GGML_OPENCL_KERNEL_CACHE_DIR", oclCacheDir.getAbsolutePath());

            String yieldSliceUs = ultraFlagshipAdreno ? "16000" : "10000";
            String yieldUs = ultraFlagshipAdreno ? "250" : "350";
            String faSplitHeads = ultraFlagshipAdreno ? "8" : "4";
            // Time-sliced screen yield: keeps 60/120Hz Android UI smooth without 3,000x per-node clFinish stalls
            sdEnv.put("GGML_OPENCL_YIELD_EVERY", "1");
            sdEnv.put("GGML_OPENCL_YIELD_SLICE_US", yieldSliceUs);
            sdEnv.put("GGML_OPENCL_YIELD_US", yieldUs);
            sdEnv.put("GGML_OPENCL_FA_SPLIT_HEADS", faSplitHeads);

            // Enable hardware-gated Dense DP4A GEMM across all quantized GGUF formats (ggml verifies has_integer_dot)
            sdEnv.put("GGML_OPENCL_Q4_0_DENSE_DP4A", "1");
            sdEnv.put("GGML_OPENCL_Q4K_DENSE_DP4A", "1");
            sdEnv.put("GGML_OPENCL_Q5_DENSE_DP4A", "1");
            sdEnv.put("GGML_OPENCL_Q5K_DENSE_DP4A", "1");
            sdEnv.put("GGML_OPENCL_Q6K_DENSE_DP4A", "1");
            sdEnv.put("GGML_OPENCL_Q8_DENSE_DP4A", "1");

            boolean isZImage = modelHintLower.contains("z-image")
                || modelHintLower.contains("z_image")
                || modelHintLower.contains("zimage")
                || modelHintLower.contains("nitrofusion");
            String mmMaxGflop = ultraFlagshipAdreno ? "24" : (flagshipAdreno ? "16" : "12");
            String faSplitQ = flagshipAdreno ? "1024" : "512";
            String xmemSdpa = (!isZImage && isAdrenoXmemSdpaSafeSoc()) ? "1" : "0";
            sdEnv.put("GGML_OPENCL_MM_MAX_GFLOP", mmMaxGflop);
            sdEnv.put("GGML_OPENCL_FA_SPLIT_Q", faSplitQ);
            sdEnv.put("GGML_OPENCL_XMEM_SDPA", xmemSdpa);
            sdEnv.put("GGML_OPENCL_FUSED_QKV", "0");
            String tierTag = ultraFlagshipAdreno ? "ultra" : (flagshipAdreno ? "flagship" : "std");
            oclTuningDiag = " | ocl(" + tierTag + ",mm=" + mmMaxGflop + "G,faQ=" + faSplitQ
                + ",faH=" + faSplitHeads + ",yield=" + yieldSliceUs + "/" + yieldUs
                + "us,dp4a=1,xmem=" + xmemSdpa + ",qkvFuse=0)";
        } else {
            sdEnv.put("KORA_OPENCL_DISABLE", "1");
            if (!useCpuOnly) {
            for (String vkKey : new String[] {
                "GGML_VK_REUSE_BUFFERS",
                "GGML_VK_DISABLE_FUSION",
                "GGML_VK_DISABLE_ASYNC",
                "GGML_VK_SERIALIZE_SUBMISSIONS", // NEVER set: causes dangling diag_cgraph deref SIGSEGV on DeviceLost
                "GGML_VK_DISABLE_INTEGER_DOT_PRODUCT",
                "GGML_VK_DISABLE_F16",
                "GGML_VK_DISABLE_BFLOAT16",
                "GGML_VK_DISABLE_DOT2",
                "GGML_VK_DISABLE_STREAM_K",
                "GGML_VK_DISABLE_MMVQ",
                "GGML_VK_DISABLE_NARROW_MUL_MAT",
                "GGML_VK_DISABLE_MULTI_ADD",
                "GGML_VK_DISABLE_DESCRIPTOR_REUSE",
                "GGML_VK_DISABLE_GRAPH_OPTIMIZE",
                "GGML_VK_DISABLE_HOST_VISIBLE_VIDMEM",
                "GGML_VK_PREFER_HOST_MEMORY",
                "GGML_VK_ALLOW_SYSMEM_FALLBACK",
                "GGML_VK_SUBALLOCATION_BLOCK_SIZE",
                "GGML_VK_FORCE_MAX_ALLOCATION_SIZE",
                "GGML_VK_FORCE_MAX_BUFFER_SIZE",
                "GGML_VK_MAX_NODES_PER_SUBMIT"
            }) {
                sdEnv.remove(vkKey);
            }

            // Level 0+ baseline mobile Vulkan stability flags
            sdEnv.put("GGML_VK_DISABLE_COOPMAT", "1");
            sdEnv.put("GGML_VK_DISABLE_COOPMAT2", "1");
            sdEnv.put("GGML_VK_DISABLE_BFLOAT16", "1");
            sdEnv.put("GGML_VK_DISABLE_DOT2", "1");
            sdEnv.put("GGML_VK_DISABLE_STREAM_K", "1");
            sdEnv.put("GGML_VK_SUBALLOCATION_BLOCK_SIZE", "134217728"); // 128 MB
            sdEnv.put("GGML_VK_FORCE_MAX_ALLOCATION_SIZE", "536870912"); // 512 MB
            sdEnv.put("GGML_VK_MAX_NODES_PER_SUBMIT", "16");

            // Level 1+: Safe mode (disables F16, int-dot, MMVQ, fusion, async, descriptor reuse, graph opt)
            if (effCompat >= 1) {
                sdEnv.put("GGML_VK_DISABLE_F16", "1");
                sdEnv.put("GGML_VK_DISABLE_INTEGER_DOT_PRODUCT", "1");
                sdEnv.put("GGML_VK_DISABLE_FUSION", "1");
                sdEnv.put("GGML_VK_DISABLE_ASYNC", "1");
                sdEnv.put("GGML_VK_DISABLE_MMVQ", "1");
                sdEnv.put("GGML_VK_DISABLE_NARROW_MUL_MAT", "1");
                sdEnv.put("GGML_VK_DISABLE_MULTI_ADD", "1");
                sdEnv.put("GGML_VK_DISABLE_DESCRIPTOR_REUSE", "1");
                sdEnv.put("GGML_VK_DISABLE_GRAPH_OPTIMIZE", "1");
                sdEnv.put("GGML_VK_SUBALLOCATION_BLOCK_SIZE", "67108864"); // 64 MB
                sdEnv.put("GGML_VK_FORCE_MAX_ALLOCATION_SIZE", "268435456"); // 256 MB
                sdEnv.put("GGML_VK_MAX_NODES_PER_SUBMIT", "4");
            }

            // Level 2+: Max compat (single-node submit, host-memory fallback, small 32MB/128MB bounds)
            if (effCompat >= 2) {
                sdEnv.put("GGML_VK_DISABLE_HOST_VISIBLE_VIDMEM", "1");
                sdEnv.put("GGML_VK_PREFER_HOST_MEMORY", "1");
                sdEnv.put("GGML_VK_ALLOW_SYSMEM_FALLBACK", "1");
                sdEnv.put("GGML_VK_SUBALLOCATION_BLOCK_SIZE", "33554432"); // 32 MB
                sdEnv.put("GGML_VK_FORCE_MAX_ALLOCATION_SIZE", "134217728"); // 128 MB
                sdEnv.put("GGML_VK_FORCE_MAX_BUFFER_SIZE", "134217728"); // 128 MB
                sdEnv.put("GGML_VK_MAX_NODES_PER_SUBMIT", "1");
            }
            }
        }

        final double primaryDitGiB = primaryDitBytes / (1024.0 * 1024.0 * 1024.0);
        final boolean actualDitResident = "resident".equals(paramsBackendArg)
            || "te=disk".equals(paramsBackendArg);
        final boolean actualVaeResident = "resident".equals(paramsBackendArg)
            || "te=disk".equals(paramsBackendArg)
            || "diffusion=disk,te=disk".equals(paramsBackendArg);
        final String vaeResidencyLabel = actualVaeResident ? "RAM상주" : "디스크";
        final String diagLine1 = String.format(
            Locale.US,
            "[KORA-SD] device=%s | soc=%s | MemAvailable=%.2fGiB / Total=%.2fGiB | DiT=%.2fGiB (%s) | TE=%s | VAE=%s (%s)",
            sdActiveBackend,
            getDetectedSocUpper().isEmpty() ? "unknown" : getDetectedSocUpper(),
            availGiB,
            totalGiB,
            primaryDitGiB,
            actualDitResident ? "RAM상주" : "디스크스트리밍",
            effectiveTeLoc,
            effectiveVaeLoc,
            vaeResidencyLabel
        );
        final String diagLine2 = String.format(
            Locale.US,
            "[KORA-SD-ARGS] backend=%s | params-backend=%s | auto-fit=%s | lora-apply-mode=%s | mmap=%s | threads=%d | attn=%s | ccache=8%s",
            resolvedBackendArg,
            paramsBackendArg,
            effAutoFitArg,
            loraApplyModeDiag,
            useMmap ? "on" : "off",
            Math.max(1, threads),
            resolvedAttnArg,
            oclTuningDiag
        );
        sdDiagnosticSummary = diagLine1 + "\n" + diagLine2;
        // Final CLI args summary for the log viewer (never include --api-key)
        {
            StringBuilder cliSum = new StringBuilder();
            for (int ci = 0; ci < cmd.size(); ci++) {
                String a = cmd.get(ci);
                if (a == null) continue;
                if ("--backend".equals(a) || "--conv-direct".equals(a) || "--vae-tiling".equals(a)
                    || "--vae-tile-size".equals(a) || "--vae-tile-overlap".equals(a) || "--max-vram".equals(a)
                    || "--flash-attn".equals(a) || "--params-backend".equals(a) || "--threads".equals(a)
                    || "--auto-fit".equals(a) || "--lora-apply-mode".equals(a) || "--split-mode".equals(a)
                    || "--mmap".equals(a) || "--conditioning-cache-size".equals(a)) {
                    cliSum.append(a);
                    if (ci + 1 < cmd.size()) {
                        String nxt = cmd.get(ci + 1);
                        if (nxt != null && !nxt.startsWith("--")) {
                            cliSum.append(' ').append(nxt);
                            ci++;
                        }
                    }
                    cliSum.append(' ');
                }
            }
            sdLastCliArgsSummary = cliSum.toString().trim();
        }
        sdLastLogAtMs = System.currentTimeMillis();
        synchronized (sdLogRing) {
            sdLogRing.addLast(diagLine1);
            sdLogRing.addLast(diagLine2);
        }
        resetSdLastRunLogFileAsync(diagLine1 + "\n" + diagLine2 + "\n[KORA-SD-CLI] " + sdLastCliArgsSummary);

        pb.redirectErrorStream(true);
        pb.directory(getContext().getCacheDir());
        final Process proc = pb.start();
        sdProcess = proc;

        final CountDownLatch logDoneLatch = new CountDownLatch(1);
        IO_EXECUTOR.execute(() -> {
            try (BufferedReader br = new BufferedReader(new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) {
                    if (!line.isEmpty()) {
                        pushSdLog(line);
                    }
                }
            } catch (Exception ignored) {
                // stream closed on shutdown
            } finally {
                logDoneLatch.countDown();
            }
            if (sdProcess == proc) {
                try {
                    if (!proc.isAlive() || proc.waitFor(2000L, TimeUnit.MILLISECONDS)) {
                        int exit = proc.exitValue();
                        if (sdProcess == proc) {
                            String exitDesc = formatSdRawExitCode(exit, false);
                            pushSdLog("[KORA-SD-EXIT] sd-server 프로세스 종료 (exit=" + exitDesc + ")");
                            sdLastExitCode = exit;
                            setSdCurrentStage("error");
                            sdLastCrashReason = diagnoseSdCrashFromExitAndLogs(exit, getSdLogTail());
                        }
                    }
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                } catch (Throwable ignored) {
                    // ignore
                }
            }
        });

        final long bootTimeoutMs = useHexagon ? 45_000L : 90_000L;
        long deadline = System.currentTimeMillis() + bootTimeoutMs;
        while (System.currentTimeMillis() < deadline) {
            if (!proc.isAlive()) {
                try {
                    logDoneLatch.await(2000L, TimeUnit.MILLISECONDS);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
                int exit = proc.exitValue();
                String tail = getSdLogTail();
                String reason = diagnoseSdCrashFromExitAndLogs(exit, tail);
                sdLastExitCode = exit;
                sdLastAttemptRawExit = exit;
                sdLastAttemptWasAlive = false;
                sdLastCrashReason = reason;
                setSdCurrentStage("error");
                sdProcess = null;
                sdLoadedModel = "";
                sdLoadedSignature = "";
                sdActiveBackend = "";
                sdLoadedComponentsSummary = "";
                return reason + " (포트 " + port + "): " + (tail.isEmpty() ? "(출력 로그 없음)" : tail);
            }
            if (checkLocalSdHttpOk("http://127.0.0.1:" + port + "/sdcpp/v1/capabilities")) {
                if (useHexagon) {
                    String bootTail = getSdLogTail();
                    String bootLower = bootTail.toLowerCase(Locale.ROOT);
                    if (bootLower.contains("backend 'htp")
                            || bootLower.contains("failed to initialize backend 'htp")
                            || bootLower.contains("ggml-hex: failed to load")
                            || bootLower.contains("failed to open session")
                            || bootLower.contains("physical cdsp core")
                            || bootLower.contains("remote_handle_control is not supported")
                            || bootLower.contains("using cpu backend")) {
                        sdLastAttemptWasAlive = true;
                        String htpReason = extractSdBackendFailureReason(getRawSdStderrSnapshot(5, "hexagon"), bootTail, -1, true, "hexagon");
                        sdLastCrashReason = "Hexagon NPU(HTP) 초기화 실패: " + htpReason;
                        setSdCurrentStage("error");
                        return "Hexagon NPU(HTP) 초기화 실패 (" + htpReason + "): " + bootTail;
                    }
                }
                if (useOpenCl) {
                    String bootTail = getSdLogTail();
                    String bootLower = bootTail.toLowerCase(Locale.ROOT);
                    if (bootLower.contains("[kora-opencl] no usable vendor opencl")
                            || bootLower.contains("backend 'gpuopencl' was not found")
                            || bootLower.contains("platform ids not available")) {
                        sdLastAttemptWasAlive = true;
                        String oclReason = extractOpenClFailureReason(getRawSdStderrSnapshot(5), bootTail, -1, true);
                        sdLastCrashReason = "OpenCL 초기화 실패: " + oclReason;
                        setSdCurrentStage("error");
                        return "OpenCL 초기화 실패 (" + oclReason + "): " + bootTail;
                    }
                }
                setSdCurrentStage("ready");
                return null;
            }
            Thread.sleep(80);
        }

        String timeoutTail = getSdLogTail();
        sdLastAttemptWasAlive = proc.isAlive();
        if (!sdLastAttemptWasAlive) {
            try { sdLastAttemptRawExit = proc.exitValue(); } catch (Throwable ignored) {}
        }
        stopSdInternal();
        return "내장 sd-server 시작 시간 초과 (120초, 포트 " + port + "): " + timeoutTail;
    }

    @PluginMethod
    public void stopSdServer(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            synchronized (engineSwitchLock) {
                stopSdInternal();
                System.gc();
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    private boolean stopSdInternal() {
        Process p = sdProcess;
        boolean wasRunning = p != null && p.isAlive();
        sdProcess = null;
        sdLoadedModel = "";
        sdLoadedSignature = "";
        sdActiveBackend = "";
        sdBackendKind = "";
        sdBackendOffloadSuffix = "";
        sdVulkanSafeActive = false;
        sdVulkanCompatLevel = 0;
        sdFallbackReason = "";
        sdDiagnosticSummary = "";
        sdLoadedComponentsSummary = "";
        resetSdStageTracking("idle");
        sdLastLogLine = "";
        sdLastExitCode = -1;
        sdLastCrashReason = "";
        flushSdLastRunLogNow();
        synchronized (sdLogRing) {
            sdLogRing.clear();
        }
        synchronized (sdProcessRawLines) {
            sdProcessRawLines.clear();
        }
        if (p != null) {
            try {
                try { p.getOutputStream().close(); } catch (Throwable ignored) {}
                try { p.getInputStream().close(); } catch (Throwable ignored) {}
                try { p.getErrorStream().close(); } catch (Throwable ignored) {}
                p.destroy();
                boolean exited = p.waitFor(1500L, TimeUnit.MILLISECONDS);
                if (!exited && p.isAlive()) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        p.destroyForcibly();
                    } else {
                        p.destroy();
                    }
                    p.waitFor(2000L, TimeUnit.MILLISECONDS);
                }
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            } catch (Exception ignored) {
                // ignore
            }
        }
        return wasRunning;
    }

    private void pushSdLog(String line) {
        if (line != null && !line.isEmpty()) {
            sdLastLogLine = line;
            sdLastLogAtMs = System.currentTimeMillis();
            enqueueSdLastRunLogLine(line);
            String lower = line.toLowerCase(Locale.ROOT);

            int vkIdx = lower.indexOf("vulkan0:");
            int oclIdx = lower.indexOf("gpuopencl:");
            boolean isErrorOrFailureLine = lower.contains("error") || lower.contains("failed")
                || lower.contains("device lost") || lower.contains("execution") || lower.contains("[e]")
                || lower.contains("[kora-ocl-err]") || lower.contains("htp_status_");
            if ("hexagon".equals(sdBackendKind) && !isErrorOrFailureLine) {
                Matcher archMatcher = SD_HTP_ARCH_PAT.matcher(line);
                if (lower.contains("ggml-hex") && archMatcher.find()) {
                    String archStr = archMatcher.group(1) != null ? archMatcher.group(1) : archMatcher.group(2);
                    if (archStr != null) {
                        try { sdDetectedHexagonArch = Integer.parseInt(archStr); } catch (NumberFormatException ignored) {}
                    }
                }
                if (lower.contains("using backend device htp") || lower.contains("ggml-hex: htp")) {
                    String archSuffix = sdDetectedHexagonArch > 0 ? (" v" + sdDetectedHexagonArch) : "";
                    if (lower.contains("htp3")) {
                        sdActiveBackend = "Hexagon NPU (HTP0~3" + archSuffix + ")" + sdBackendOffloadSuffix;
                    } else if (lower.contains("htp2") && !sdActiveBackend.contains("HTP0~3")) {
                        sdActiveBackend = "Hexagon NPU (HTP0~2" + archSuffix + ")" + sdBackendOffloadSuffix;
                    } else if (lower.contains("htp1") && !sdActiveBackend.contains("HTP0~3") && !sdActiveBackend.contains("HTP0~2")) {
                        sdActiveBackend = "Hexagon NPU (HTP0~1" + archSuffix + ")" + sdBackendOffloadSuffix;
                    } else if (lower.contains("htp0") && sdActiveBackend.isEmpty()) {
                        sdActiveBackend = "Hexagon NPU (HTP0" + archSuffix + ")" + sdBackendOffloadSuffix;
                    }
                }
            }
            if ("opencl".equals(sdBackendKind) && !isErrorOrFailureLine) {
                if (oclIdx >= 0) {
                    String rest = line.substring(oclIdx + 10).trim();
                    int pipe = rest.indexOf('|');
                    if (pipe > 0) rest = rest.substring(0, pipe).trim();
                    if (rest.length() > 38) rest = rest.substring(0, 38).trim();
                    String baseLabel = rest.isEmpty() ? "OpenCL (Adreno GPU)" : ("OpenCL (" + rest + ")");
                    String fbSuffix = (sdFallbackReason != null && !sdFallbackReason.isEmpty())
                    ? (" · OpenCL 폴백(" + sdFallbackReason + ")")
                    : "";
                sdActiveBackend = baseLabel + sdBackendOffloadSuffix + fbSuffix;
                } else if (lower.contains("adreno") && lower.contains("opencl")) {
                    int adrIdx = lower.indexOf("adreno");
                    String rest = line.substring(adrIdx).trim();
                    int endComma = rest.indexOf(',');
                    if (endComma > 0) rest = rest.substring(0, endComma).trim();
                    if (rest.length() > 36) rest = rest.substring(0, 36).trim();
                    if (!rest.isEmpty()) {
                        sdActiveBackend = "OpenCL (" + rest + ")" + sdBackendOffloadSuffix;
                    }
                }
            } else if ("vulkan".equals(sdBackendKind) && vkIdx >= 0 && !isErrorOrFailureLine) {
                String rest = line.substring(vkIdx + 8).trim();
                int pipe = rest.indexOf('|');
                if (pipe > 0) rest = rest.substring(0, pipe).trim();
                int paren = rest.indexOf('(');
                if (paren > 28) rest = rest.substring(0, paren).trim();
                if (rest.length() > 36) rest = rest.substring(0, 36).trim();
                String modePart = sdVulkanCompatLevel >= 2
                    ? ", 호환 극대화"
                    : (sdVulkanSafeActive ? ", 안전 모드" : "");
                String baseLabel = rest.isEmpty()
                    ? (sdVulkanCompatLevel >= 2 ? "Vulkan0 (호환 극대화)" : (sdVulkanSafeActive ? "Vulkan0 (안전 모드)" : "Vulkan0"))
                    : ("Vulkan0 (" + rest + modePart + ")");
                String fbSuffix = (sdFallbackReason != null && !sdFallbackReason.isEmpty())
                    ? (" · OpenCL 폴백(" + sdFallbackReason + ")")
                    : "";
                sdActiveBackend = baseLabel + sdBackendOffloadSuffix + fbSuffix;
            } else if ("vulkan".equals(sdBackendKind) && (lower.contains("using vulkan") || lower.contains("ggml_vulkan: found")) && sdActiveBackend.isEmpty()) {
                String modeLabel = sdVulkanCompatLevel >= 2
                    ? "Vulkan0 (호환 극대화)"
                    : (sdVulkanSafeActive ? "Vulkan0 (안전 모드)" : "Vulkan0");
                sdActiveBackend = modeLabel + sdBackendOffloadSuffix;
            } else if (lower.contains("using cpu backend") && sdActiveBackend.isEmpty()) {
                sdActiveBackend = "CPU";
            }

            sdStageMachine.onLogLine(line, sdLastLogAtMs);
            syncSdStageFieldsFromMachine(true);
            KoraKeepAliveService.setTaskActive(
                getContext(),
                "sd_generation",
                SdPipelineStageMachine.isActiveRunningStage(sdCurrentStage)
            );
            if (sdStageMachine.lastTimingLogLine != null && !sdStageMachine.lastTimingLogLine.isEmpty()) {
                synchronized (sdLogRing) {
                    if (sdLogRing.size() >= SD_LOG_RING_MAX) sdLogRing.removeFirst();
                    sdLogRing.addLast(sdStageMachine.lastTimingLogLine);
                }
            }
        }
        synchronized (sdLogRing) {
            if (sdLogRing.size() >= SD_LOG_RING_MAX) sdLogRing.removeFirst();
            sdLogRing.addLast(line);
        }
        synchronized (sdProcessRawLines) {
            if (sdProcessRawLines.size() >= 80) sdProcessRawLines.removeFirst();
            sdProcessRawLines.addLast(line);
        }
    }

    static final class SdPipelineStageMachine {
        private static final Pattern STEP_PAT = Pattern.compile("(?<!\\d)(\\d{1,4})\\s*/\\s*(\\d{1,4})(?!\\d)");
        private static final Pattern DURATION_SEC_PAT = Pattern.compile(
            "(?:taking|took|in)\\s+([0-9]+(?:\\.[0-9]+)?)\\s*s\\b",
            Pattern.CASE_INSENSITIVE
        );

        volatile String currentStage = "idle";
        volatile long stageStartedAtMs = 0L;
        volatile long teStartedAtMs = 0L;
        volatile long ditStartedAtMs = 0L;
        volatile long hiresStartedAtMs = 0L;
        volatile long vaeStartedAtMs = 0L;
        volatile long upscaleStartedAtMs = 0L;

        private long hiresActiveStartMs = 0L;
        private long upscaleActiveStartMs = 0L;

        volatile long stageTeMs = 0L;
        volatile long stageDitMs = 0L;
        volatile int stageDitSteps = 0;
        volatile long stageHiresMs = 0L;
        volatile long stageVaeMs = 0L;
        volatile long stageUpscaleMs = 0L;

        volatile boolean timingCycleDone = false;
        volatile boolean timingCycleOpen = false;
        volatile long timingCycleId = 0L;
        volatile String lastTimingSummary = "";

        volatile int liveStep = 0;
        volatile int liveTotalSteps = 0;

        volatile boolean hexagonRuntimeFailed = false;
        volatile boolean openClRuntimeFailed = false;
        volatile boolean didErrorOnLastLine = false;
        volatile boolean didOpenNewCycleOnLastLine = false;
        volatile String lastCrashReason = "";
        volatile String lastTimingLogLine = "";

        static boolean isActiveRunningStage(String stage) {
            return stage != null
                && !stage.isEmpty()
                && !"idle".equals(stage)
                && !"ready".equals(stage)
                && !"done".equals(stage)
                && !"error".equals(stage)
                && !"cancelled".equals(stage);
        }

        private static String truncate(String s, int maxLen) {
            if (s == null) return "";
            return s.length() > maxLen ? s.substring(0, maxLen) : s;
        }

        private static long parseDurationSecondsToMs(String line) {
            if (line == null || line.isEmpty()) return 0L;
            Matcher m = DURATION_SEC_PAT.matcher(line);
            if (!m.find()) return 0L;
            try {
                double sec = Double.parseDouble(m.group(1));
                if (!Double.isFinite(sec) || sec <= 0.0) return 0L;
                return Math.round(sec * 1000.0);
            } catch (NumberFormatException ignored) {
                return 0L;
            }
        }

        synchronized void reset(String initialStage, long nowMs) {
            final String next = initialStage != null ? initialStage : "idle";
            currentStage = next;
            stageStartedAtMs = isActiveRunningStage(next) ? nowMs : 0L;
            teStartedAtMs = 0L;
            ditStartedAtMs = 0L;
            hiresStartedAtMs = 0L;
            vaeStartedAtMs = 0L;
            upscaleStartedAtMs = 0L;
            hiresActiveStartMs = 0L;
            upscaleActiveStartMs = 0L;
            stageTeMs = 0L;
            stageDitMs = 0L;
            stageDitSteps = 0;
            stageHiresMs = 0L;
            stageVaeMs = 0L;
            stageUpscaleMs = 0L;
            timingCycleDone = false;
            timingCycleOpen = false;
            lastTimingSummary = "";
            liveStep = 0;
            liveTotalSteps = 0;
            hexagonRuntimeFailed = false;
            openClRuntimeFailed = false;
            didErrorOnLastLine = false;
            didOpenNewCycleOnLastLine = false;
            lastCrashReason = "";
            lastTimingLogLine = "";
        }

        synchronized long getStageElapsedMs(boolean alive, long nowMs) {
            if (!alive || !isActiveRunningStage(currentStage) || stageStartedAtMs <= 0L) {
                return 0L;
            }
            return Math.max(0L, nowMs - stageStartedAtMs);
        }

        private void closeActiveHires(long nowMs, long fallbackDurationMs) {
            if (hiresActiveStartMs > 0L) {
                long delta = Math.max(0L, nowMs - hiresActiveStartMs);
                if (delta == 0L && fallbackDurationMs > 0L) {
                    delta = fallbackDurationMs;
                }
                stageHiresMs += delta;
                hiresActiveStartMs = 0L;
            } else if (fallbackDurationMs > 0L) {
                stageHiresMs += fallbackDurationMs;
            }
        }

        private void closeActiveUpscale(long nowMs, long fallbackDurationMs) {
            if (upscaleActiveStartMs > 0L) {
                long delta = Math.max(0L, nowMs - upscaleActiveStartMs);
                if (delta == 0L && fallbackDurationMs > 0L) {
                    delta = fallbackDurationMs;
                }
                stageUpscaleMs += delta;
                upscaleActiveStartMs = 0L;
            } else if (fallbackDurationMs > 0L) {
                stageUpscaleMs += fallbackDurationMs;
            }
        }

        synchronized void setStage(String nextStage, long nowMs) {
            final String next = nextStage != null ? nextStage : "idle";
            if (!next.equals(currentStage)) {
                if ("hires_fix".equals(currentStage)) {
                    closeActiveHires(nowMs, 0L);
                } else if ("upscale".equals(currentStage)) {
                    closeActiveUpscale(nowMs, 0L);
                }
            }
            if (!next.equals(currentStage) || stageStartedAtMs == 0L) {
                stageStartedAtMs = isActiveRunningStage(next) ? nowMs : 0L;
                if ("conditioning".equals(next)) {
                    teStartedAtMs = nowMs;
                } else if ("sampling".equals(next)) {
                    ditStartedAtMs = nowMs;
                } else if ("hires_fix".equals(next)) {
                    hiresStartedAtMs = nowMs;
                    if (hiresActiveStartMs == 0L) {
                        hiresActiveStartMs = nowMs;
                    }
                } else if ("vae_decode".equals(next)) {
                    vaeStartedAtMs = nowMs;
                } else if ("upscale".equals(next)) {
                    upscaleStartedAtMs = nowMs;
                    if (upscaleActiveStartMs == 0L) {
                        upscaleActiveStartMs = nowMs;
                    }
                }
            }
            currentStage = next;
        }

        private void openCycleIfNeeded(boolean reopenAfterSampling) {
            if (!timingCycleOpen
                    || timingCycleDone
                    || (reopenAfterSampling && (stageDitMs > 0L || stageHiresMs > 0L || stageVaeMs > 0L || stageUpscaleMs > 0L))) {
                stageTeMs = 0L;
                stageDitMs = 0L;
                stageDitSteps = 0;
                stageHiresMs = 0L;
                stageVaeMs = 0L;
                stageUpscaleMs = 0L;
                hiresActiveStartMs = 0L;
                upscaleActiveStartMs = 0L;
                timingCycleDone = false;
                timingCycleOpen = true;
                lastTimingSummary = "";
                liveStep = 0;
                liveTotalSteps = 0;
                lastCrashReason = "";
                didOpenNewCycleOnLastLine = true;
                timingCycleId++;
            }
        }

        private void beginUpscaleStage(long nowMs) {
            if ("upscale".equals(currentStage)) {
                return;
            }
            // Preserve previously measured TE/DiT/Hires/VAE timings when Auto Upscale runs right after VAE.
            // Only reset stageUpscaleMs if a standalone upscale restarts after a prior upscale finished.
            if (stageUpscaleMs > 0L && !timingCycleOpen) {
                stageUpscaleMs = 0L;
                upscaleActiveStartMs = 0L;
                lastTimingSummary = "";
                lastCrashReason = "";
                didOpenNewCycleOnLastLine = true;
                timingCycleId++;
            } else if (timingCycleId == 0L) {
                timingCycleId++;
            }
            timingCycleDone = false;
            timingCycleOpen = true;
            setStage("upscale", nowMs);
        }

        private void failCycle(String reason, long nowMs) {
            setStage("error", nowMs);
            timingCycleOpen = false;
            didErrorOnLastLine = true;
            lastCrashReason = reason != null ? reason : "";
        }

        synchronized String buildTimingSummary() {
            List<String> parts = new ArrayList<>();
            boolean hasCoreGen = stageTeMs > 0L || stageDitMs > 0L || stageVaeMs > 0L;
            if (hasCoreGen || stageTeMs > 0L) {
                parts.add(String.format(Locale.US, "TE 인코딩 %.1fs", stageTeMs / 1000.0));
            }
            if (hasCoreGen || stageDitMs > 0L) {
                int effSteps = Math.max(1, stageDitSteps);
                double ditSec = stageDitMs / 1000.0;
                parts.add(String.format(Locale.US, "DiT 샘플링 %.1fs (%.1fs/step)", ditSec, ditSec / effSteps));
            }
            if (stageHiresMs > 0L) {
                parts.add(String.format(Locale.US, "Hires.fix %.1fs", stageHiresMs / 1000.0));
            }
            if (hasCoreGen || stageVaeMs > 0L) {
                parts.add(String.format(Locale.US, "VAE 디코딩 %.1fs", stageVaeMs / 1000.0));
            }
            if (stageUpscaleMs > 0L) {
                parts.add(String.format(Locale.US, "Upscale %.1fs", stageUpscaleMs / 1000.0));
            }
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < parts.size(); i++) {
                if (i > 0) sb.append(" · ");
                sb.append(parts.get(i));
            }
            return sb.toString();
        }

        synchronized void onLogLine(String line, long nowMs) {
            didErrorOnLastLine = false;
            didOpenNewCycleOnLastLine = false;
            lastTimingLogLine = "";
            if (line == null || line.isEmpty()) return;

            final String lower = line.toLowerCase(Locale.ROOT);

            // Priority 1: Fatal / generation / Hires / backend error logs immediately flip stage -> "error"
            if (lower.contains("htp_status_")
                    || lower.contains("htp_iface_stop failed")
                    || lower.contains("ggml-hex: failed")
                    || lower.contains("failed to open session")
                    || lower.contains("htp_alloc")
                    || lower.contains("backend 'htp")) {
                hexagonRuntimeFailed = true;
                failCycle("Hexagon NPU(HTP) 실행 오류: " + truncate(line, 160), nowMs);
                return;
            }
            if (lower.contains("cl_out_of_resources")
                    || lower.contains("cl_mem_object_allocation_failure")
                    || lower.contains("cl_invalid_work_group_size")
                    || lower.contains("backend 'gpuopencl' was not found")) {
                openClRuntimeFailed = true;
                failCycle("OpenCL GPU 실행 오류(메모리 부족 또는 커널 비호환)", nowMs);
                return;
            }
            if (lower.contains("[kora-ocl-err]")
                    || lower.contains("kernel compile error")
                    || lower.contains("cl_build_program_failure")
                    || lower.contains("clbuildprogram")
                    || lower.contains("opencl error creating program")
                    || lower.contains("cl_invalid_kernel")
                    || lower.contains("cl_invalid_program")) {
                openClRuntimeFailed = true;
                failCycle("OpenCL 커널 빌드/실행 오류: " + truncate(line, 160), nowMs);
                return;
            }
            if (lower.contains("errordevicelost")
                    || lower.contains("vk_error_device_lost")
                    || lower.contains("devicelosterror")
                    || lower.contains("device lost on vulkan")) {
                failCycle("Vulkan GPU 장치 손실(ErrorDeviceLost / 드라이버 타임아웃)", nowMs);
                return;
            }
            if (lower.contains("outofdevicememory") || lower.contains("out of device memory")) {
                failCycle("GPU 메모리 부족(OutOfDeviceMemory)", nowMs);
                return;
            }
            if (lower.contains("[kora-crash]")) {
                failCycle(line, nowMs);
                return;
            }

            final boolean isHiresFailure = lower.contains("hires")
                && (lower.contains("failed") || lower.contains("error"));
            final boolean isDiffusionOrMemFailure =
                lower.contains("diffusion model compute failed")
                || lower.contains("cannot make enough memory available")
                || lower.contains("failed during weight preparation")
                || lower.contains("upscale failed")
                || lower.contains("upscaling failed")
                || lower.contains("esrgan failed")
                || lower.contains("generate_image failed")
                || lower.contains("decode_first_stage failed")
                || lower.contains("vae decode failed");
            final boolean isBracketErrorLine =
                (lower.contains("[e]") || lower.contains("[error]"))
                && (timingCycleOpen
                    && (lower.contains("failed") || lower.contains("error") || lower.contains("memory") || lower.contains("abort")));
            if (isHiresFailure || isDiffusionOrMemFailure || isBracketErrorLine) {
                failCycle(truncate(line, 180), nowMs);
                return;
            }

            // Priority 2: Explicit [KORA-STAGE] instrumentation markers
            int stageMarkerIdx = line.indexOf("[KORA-STAGE]");
            if (stageMarkerIdx >= 0) {
                if (line.contains("stage=conditioning")) {
                    openCycleIfNeeded(true);
                    setStage("conditioning", nowMs);
                } else if (line.contains("stage=sampling")) {
                    openCycleIfNeeded(false);
                    if (!"hires_fix".equals(currentStage) || stageDitMs == 0L) {
                        setStage("sampling", nowMs);
                    }
                } else if (line.contains("stage=hires_fix")) {
                    if (!timingCycleOpen && !timingCycleDone) {
                        openCycleIfNeeded(false);
                    } else {
                        timingCycleOpen = true;
                        timingCycleDone = false;
                    }
                    if (!"hires_fix".equals(currentStage)) {
                        liveStep = 0;
                        liveTotalSteps = 0;
                    }
                    setStage("hires_fix", nowMs);
                } else if (line.contains("stage=vae_decode")) {
                    if (!timingCycleOpen && !timingCycleDone) {
                        openCycleIfNeeded(false);
                    }
                    setStage("vae_decode", nowMs);
                } else if (line.contains("stage=upscale")) {
                    beginUpscaleStage(nowMs);
                }

                long teVal = parseKoraStageMetricLong(line, "te_ms=");
                if (teVal >= 0L) {
                    openCycleIfNeeded(true);
                    stageTeMs += teVal;
                }
                long ditVal = parseKoraStageMetricLong(line, "dit_ms=");
                if (ditVal >= 0L) {
                    openCycleIfNeeded(false);
                    if ("hires_fix".equals(currentStage)) {
                        stageHiresMs += ditVal;
                        hiresActiveStartMs = 0L;
                    } else {
                        stageDitMs += ditVal;
                        long stepsVal = parseKoraStageMetricLong(line, "steps=");
                        if (stepsVal > 0L) {
                            stageDitSteps += (int) stepsVal;
                        }
                    }
                }
                long hiresVal = parseKoraStageMetricLong(line, "hires_ms=");
                if (hiresVal >= 0L) {
                    if (!timingCycleOpen && !timingCycleDone) {
                        openCycleIfNeeded(false);
                    }
                    stageHiresMs += hiresVal;
                    hiresActiveStartMs = 0L;
                }
                long vaeVal = parseKoraStageMetricLong(line, "vae_ms=");
                if (vaeVal >= 0L) {
                    if (!timingCycleOpen && !timingCycleDone) {
                        openCycleIfNeeded(false);
                    }
                    closeActiveHires(nowMs, 0L);
                    stageVaeMs += vaeVal;
                    timingCycleDone = true;
                    timingCycleOpen = false;
                    lastTimingSummary = buildTimingSummary();
                    setStage("ready", nowMs);
                    lastTimingLogLine = "[KORA-SD-TIME] " + lastTimingSummary;
                }
                long upscaleVal = parseKoraStageMetricLong(line, "upscale_ms=");
                if (upscaleVal >= 0L) {
                    stageUpscaleMs += upscaleVal;
                    upscaleActiveStartMs = 0L;
                    timingCycleDone = true;
                    timingCycleOpen = false;
                    lastTimingSummary = buildTimingSummary();
                    setStage("ready", nowMs);
                    lastTimingLogLine = "[KORA-SD-TIME] " + lastTimingSummary;
                }
                return;
            }

            // Priority 3: Natural sd-server / stable-diffusion.cpp 5-stage pipeline logs
            // Note: "sampling completed" alone NEVER switches to "vae_decode" because Hires.fix may follow.
            if (lower.contains("hires fix completed")
                    || lower.contains("hires completed")
                    || lower.contains("hires sampling completed")) {
                closeActiveHires(nowMs, parseDurationSecondsToMs(line));
            } else if (!lower.contains("--hires-upscalers-dir")
                    && (lower.contains("hires fix:")
                        || lower.contains("hires latent upscale")
                        || lower.contains("hires sampling")
                        || lower.contains("hires upscale")
                        || lower.contains("starting hires"))) {
                if (!timingCycleOpen && !timingCycleDone) {
                    openCycleIfNeeded(false);
                } else {
                    timingCycleOpen = true;
                    timingCycleDone = false;
                }
                if (!"hires_fix".equals(currentStage)) {
                    liveStep = 0;
                    liveTotalSteps = 0;
                }
                setStage("hires_fix", nowMs);
            } else if (lower.contains("decode_first_stage")
                    || lower.contains("vae decode")
                    || lower.contains("decoding latent")) {
                if (!timingCycleOpen && !timingCycleDone) {
                    openCycleIfNeeded(false);
                }
                setStage("vae_decode", nowMs);
            } else if (lower.contains("upscale completed")
                    || lower.contains("upscaling completed")
                    || lower.contains("upscaling finished")
                    || lower.contains("upscale done")
                    || lower.contains("upscaling done")
                    || lower.contains("esrgan completed")
                    || (lower.contains("upscale") && lower.contains("taking ") && !lower.contains("hires"))) {
                long parsedMs = parseDurationSecondsToMs(line);
                if ("upscale".equals(currentStage) || upscaleActiveStartMs > 0L || parsedMs > 0L) {
                    closeActiveUpscale(nowMs, parsedMs);
                    timingCycleDone = true;
                    timingCycleOpen = false;
                    lastTimingSummary = buildTimingSummary();
                    setStage("ready", nowMs);
                    lastTimingLogLine = "[KORA-SD-TIME] " + lastTimingSummary;
                }
            } else if (!lower.contains("--hires-upscalers-dir")
                    && !lower.contains("capabilities")
                    && !lower.contains("hires")
                    && (lower.contains("upscaling from")
                        || lower.contains("upscaling image")
                        || lower.contains("upscale_image")
                        || lower.contains("upscale started")
                        || lower.contains("start upscaling")
                        || lower.contains("running esrgan")
                        || lower.contains("esrgan upscale")
                        || lower.contains("esrgan:")
                        || (lower.contains("esrgan") && (lower.contains("upscal") || lower.contains("tile") || lower.contains("compute") || lower.contains("multiplier")))
                        || (lower.contains("upscaler") && !"loading".equals(currentStage) && !lower.contains("upscalers/"))
                        || lower.contains("upscaling ")
                        || lower.contains("/sdcpp/v1/upscale")
                        || (!"loading".equals(currentStage) && lower.contains("loading") && (lower.contains("esrgan") || lower.contains("upscaler"))))) {
                beginUpscaleStage(nowMs);
            } else if (lower.contains("generating image:") || lower.contains("generate_image")) {
                openCycleIfNeeded(true);
                liveStep = 0;
                liveTotalSteps = 0;
                setStage("conditioning", nowMs);
            } else if (lower.contains("get_learned_condition")
                    || lower.contains("conditioning")
                    || lower.contains("prompt encoding")
                    || lower.contains("encode_prompt")
                    || lower.contains("conditioning cache hit")) {
                openCycleIfNeeded(true);
                setStage("conditioning", nowMs);
            } else if (lower.contains("sampling started:")) {
                if (!"hires_fix".equals(currentStage)) {
                    openCycleIfNeeded(false);
                    liveStep = 0;
                    liveTotalSteps = 0;
                    setStage("sampling", nowMs);
                }
            } else if (lower.contains("loading ") || lower.contains("new_sd_ctx")) {
                if (!timingCycleOpen && !"upscale".equals(currentStage)) {
                    setStage("loading", nowMs);
                }
            }

            // Strictly ignore tensor loading progress bars containing MB/s, GB/s, KB/s, B/s (e.g. 426/426 - 2.63GB/s)
            // and never parse diffusion steps before an active generation cycle has opened.
            final boolean isTensorTransferBar =
                lower.contains("mb/s")
                || lower.contains("gb/s")
                || lower.contains("kb/s")
                || lower.contains("b/s")
                || lower.contains("loading tensors")
                || lower.contains("loading model");
            if (!isTensorTransferBar
                    && timingCycleOpen
                    && !"loading".equals(currentStage)
                    && !"error".equals(currentStage)
                    && !"upscale".equals(currentStage)
                    && !"ready".equals(currentStage)
                    && !"done".equals(currentStage)) {
                Matcher iterMatcher = SD_PROGRESS_STEP_PAT.matcher(line);
                Matcher stepMatcher = iterMatcher.find() ? iterMatcher : STEP_PAT.matcher(line);
                final boolean matchedIter = (stepMatcher == iterMatcher);
                if (matchedIter || (stepMatcher.find() && ("sampling".equals(currentStage) || "hires_fix".equals(currentStage)))) {
                    try {
                        int parsedStep = Integer.parseInt(stepMatcher.group(1));
                        int parsedTotal = Integer.parseInt(stepMatcher.group(2));
                        if (parsedTotal > 0 && parsedTotal <= 250 && parsedStep >= 0) {
                            int clampedStep = Math.min(parsedStep, parsedTotal);
                            if (!"hires_fix".equals(currentStage)) {
                                openCycleIfNeeded(false);
                                setStage("sampling", nowMs);
                            }
                            if (clampedStep > liveStep || parsedTotal != liveTotalSteps) {
                                liveStep = clampedStep;
                                liveTotalSteps = parsedTotal;
                            }
                        }
                    } catch (NumberFormatException ignored) {}
                }
            }
        }

        static long parseKoraStageMetricLong(String line, String key) {
            if (line == null || key == null) return -1L;
            int idx = line.indexOf(key);
            if (idx < 0) return -1L;
            int start = idx + key.length();
            int end = start;
            while (end < line.length()) {
                char c = line.charAt(end);
                if (c >= '0' && c <= '9') {
                    end++;
                } else {
                    break;
                }
            }
            if (end <= start) return -1L;
            try {
                return Long.parseLong(line.substring(start, end));
            } catch (NumberFormatException ignored) {
                return -1L;
            }
        }
    }

    private int detectSdBatchCpuThreadCount(int availCores, int basePerfThreads) {
        int safeAvail = Math.max(2, availCores);
        try {
            long[] freqs = new long[safeAvail];
            long peak = 0L;
            for (int i = 0; i < safeAvail; i++) {
                File f = new File("/sys/devices/system/cpu/cpu" + i + "/cpufreq/cpuinfo_max_freq");
                if (f.isFile() && f.canRead()) {
                    String s = readFileUtf8(f).trim();
                    if (!s.isEmpty()) {
                        long v = Long.parseLong(s);
                        freqs[i] = v;
                        if (v > peak) peak = v;
                    }
                }
            }
            if (peak > 0L) {
                long threshold = (long) (peak * 0.65);
                int perf = 0;
                for (long v : freqs) {
                    if (v >= threshold) perf++;
                }
                if (perf > 0) {
                    return safeAvail < 4 ? safeAvail : Math.max(basePerfThreads, Math.min(8, perf));
                }
            }
        } catch (Throwable ignored) {
            // Fall back to GPU tier / base perf threads
        }
        return isUltraFlagshipAdrenoGpu()
            ? Math.max(basePerfThreads, Math.min(8, safeAvail))
            : Math.max(2, basePerfThreads);
    }

    private String getSdLogTail() {
        synchronized (sdLogRing) {
            StringBuilder errSb = new StringBuilder();
            StringBuilder tailSb = new StringBuilder();
            int followContextLines = 0;
            for (String s : sdLogRing) {
                if (s == null || s.isEmpty()) continue;
                String lower = s.toLowerCase(Locale.ROOT);
                boolean isErr = lower.contains("[error]")
                    || lower.contains("[e]")
                    || lower.contains("error")
                    || lower.contains("failed")
                    || lower.contains("device lost")
                    || lower.contains("[kora-crash]")
                    || lower.contains("[kora-ocl-err]")
                    || lower.contains("kernel compile")
                    || lower.contains("cl_build_program")
                    || lower.contains("[kora-sd-exit]");
                if (isErr) {
                    followContextLines = 6;
                    if (errSb.length() > 0) errSb.append(" | ");
                    errSb.append(s);
                } else if (followContextLines > 0) {
                    followContextLines--;
                    if (errSb.length() > 0) errSb.append(" | ");
                    errSb.append(s);
                }
                if (tailSb.length() > 0) tailSb.append(" | ");
                tailSb.append(s);
            }
            String tailStr = tailSb.toString();
            if (tailStr.length() > 1200) {
                tailStr = tailStr.substring(tailStr.length() - 1200);
            }
            String errStr = errSb.toString();
            if (!errStr.isEmpty()) {
                if (errStr.length() > 700) {
                    errStr = errStr.substring(errStr.length() - 700);
                }
                if (!tailStr.contains(errStr)) {
                    String combined = errStr + " || " + tailStr;
                    return combined.length() > 1800 ? combined.substring(combined.length() - 1800) : combined;
                }
            }
            return tailStr;
        }
    }

    private String getSdRecentLogs(int maxLines) {
        List<String> allRaw = new ArrayList<>();
        synchronized (sdProcessRawLines) {
            for (String s : sdProcessRawLines) {
                if (s != null && !s.trim().isEmpty()) {
                    allRaw.add(s.trim());
                }
            }
        }
        if (allRaw.isEmpty()) {
            return "";
        }
        int cap = Math.max(1, Math.min(12, maxLines));
        int tailStart = Math.max(0, allRaw.size() - cap);
        List<String> picked = new ArrayList<>();
        for (int i = 0; i < tailStart && picked.size() < 2; i++) {
            String cand = allRaw.get(i);
            String lower = cand.toLowerCase(Locale.ROOT);
            if (lower.contains("[kora-ocl-err]") || lower.contains("[kora-crash]") || lower.contains("[kora-sd-exit]")
                    || lower.contains("kernel compile") || lower.contains("cl_build_program")
                    || lower.contains("[error]") || lower.contains("error:") || lower.contains("failed")) {
                picked.add(cand);
            }
        }
        int remainingSlots = Math.max(1, cap - picked.size());
        int finalStart = Math.max(0, allRaw.size() - remainingSlots);
        for (int i = finalStart; i < allRaw.size(); i++) {
            String cand = allRaw.get(i);
            if (!picked.contains(cand)) {
                picked.add(cand);
            }
        }
        return String.join("\n", picked);
    }

    private boolean checkLocalSdHttpOk(String urlStr) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setConnectTimeout(1000);
            conn.setReadTimeout(1000);
            conn.setRequestProperty("Authorization", "Bearer " + getOrCreateLocalSdApiToken());
            conn.setRequestProperty("Connection", "close");
            return conn.getResponseCode() == 200;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private boolean stopLlamaInternal() {
        Process p = llamaProcess;
        boolean wasRunning = p != null && p.isAlive();
        llamaProcess = null;
        llamaLoadedModel = "";
        llamaLoadedPath = "";
        llamaLoadedMmprojPath = "";
        llamaLoadedDraftPath = "";
        llamaSpecNgramActive = false;
        llamaActiveSpecNgramType = "";
        llamaSpecMtpActive = false;
        llamaActiveSpecMtpType = "";
        llamaLoadedMtpModelPath = "";
        llamaActiveSpecMtpDraftMax = 0;
        llamaExtraArgsFallback = false;
        llamaDraftFallback = false;
        llamaMtpFallback = false;
        llamaMemoryPressureWarning = "";
        llamaActiveBackend = "";
        llamaBackendKind = "";
        llamaFallbackReason = "";
        llamaLoadedContextSize = 0;
        llamaEffectiveThreads = 0;
        llamaEffectiveThreadsBatch = 0;
        llamaEffectiveBatchSize = 0;
        llamaEffectiveUbatchSize = 0;
        synchronized (llamaLogRing) {
            llamaLogRing.clear();
        }
        if (p != null) {
            try {
                try { p.getOutputStream().close(); } catch (Throwable ignored) {}
                try { p.getInputStream().close(); } catch (Throwable ignored) {}
                try { p.getErrorStream().close(); } catch (Throwable ignored) {}
                p.destroy();
                boolean exited = p.waitFor(1500L, TimeUnit.MILLISECONDS);
                if (!exited && p.isAlive()) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        p.destroyForcibly();
                    } else {
                        p.destroy();
                    }
                    p.waitFor(2000L, TimeUnit.MILLISECONDS);
                }
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            } catch (Exception ignored) {
                // ignore
            }
        }
        return wasRunning;
    }

    private void pushLlamaLog(String line) {
        llamaActiveBackend = detectHardwareBackendFromLog(line, llamaActiveBackend);
        synchronized (llamaLogRing) {
            if (llamaLogRing.size() >= 60) llamaLogRing.removeFirst();
            llamaLogRing.addLast(line);
        }
    }

    private String getLlamaLogTailLines(int maxLines) {
        final int cap = Math.max(1, Math.min(60, maxLines));
        synchronized (llamaLogRing) {
            int skip = Math.max(0, llamaLogRing.size() - cap);
            StringBuilder sb = new StringBuilder();
            int i = 0;
            for (String s : llamaLogRing) {
                if (i++ < skip) continue;
                if (s == null || s.isEmpty()) continue;
                if (sb.length() > 0) sb.append('\n');
                sb.append(s.length() > 320 ? s.substring(0, 320) : s);
            }
            return sb.toString();
        }
    }

    private String getLlamaLogTail() {
        synchronized (llamaLogRing) {
            StringBuilder sb = new StringBuilder();
            for (String s : llamaLogRing) {
                if (sb.length() > 0) sb.append(" | ");
                sb.append(s);
            }
            String full = sb.toString();
            return full.length() > 1400 ? full.substring(full.length() - 1400) : full;
        }
    }

    private String validateLlamaSmokeOutput(String generated) {
        if (generated == null || generated.trim().isEmpty()) {
            return "빈 출력 반환";
        }
        String lower = generated.toLowerCase(Locale.ROOT);
        if (generated.indexOf('\uFFFD') >= 0
                || generated.indexOf('\u0000') >= 0
                || lower.contains("<unused")
                || lower.contains("<|endoftext|>")) {
            return "깨진 토큰/특수토큰 감지";
        }
        int nonAsciiCount = 0;
        int digitCount = 0;
        int scriptMask = 0;
        for (int i = 0; i < generated.length(); i++) {
            char c = generated.charAt(i);
            if (Character.isHighSurrogate(c)) {
                if (i + 1 >= generated.length() || !Character.isLowSurrogate(generated.charAt(i + 1))) {
                    return "잘못된 UTF-16 대리쌍 감지";
                }
                i++;
                nonAsciiCount++;
                scriptMask |= 16;
                continue;
            }
            if (Character.isLowSurrogate(c)) {
                return "잘못된 UTF-16 하위 대리문자 감지";
            }
            if (c < 0x20 && c != '\n' && c != '\r' && c != '\t') {
                return "제어 문자 깨짐 감지";
            }
            if (c >= '0' && c <= '9') {
                digitCount++;
            } else if (c > 0x7E && c != '\u2013' && c != '\u2014' && c != '\u2018' && c != '\u2019' && c != '\u201C' && c != '\u201D') {
                nonAsciiCount++;
                if ((c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3400 && c <= 0x4DBF) || (c >= 0x3040 && c <= 0x30FF)) {
                    scriptMask |= 1; // CJK / Kana
                } else if ((c >= 0xAC00 && c <= 0xD7AF) || (c >= 0x1100 && c <= 0x11FF) || (c >= 0x3130 && c <= 0x318F)) {
                    scriptMask |= 2; // Hangul
                } else if (c >= 0x0400 && c <= 0x04FF) {
                    scriptMask |= 4; // Cyrillic
                } else if (c >= 0x0600 && c <= 0x06FF) {
                    scriptMask |= 8; // Arabic
                } else {
                    scriptMask |= 16; // Other non-ASCII
                }
            }
        }
        boolean hasExpected16 = generated.contains("16");
        if (Integer.bitCount(scriptMask) >= 2) {
            return "다국어 스크립트 노이즈 폭주 감지";
        }
        if (nonAsciiCount >= 2) {
            return "다국어 깨진 토큰 감지 (non-ASCII=" + nonAsciiCount + ")";
        }
        if (!hasExpected16 && digitCount == 0) {
            return "비정상 출력 감지 (예상 숫자 시퀀스 누락)";
        }
        if (!hasExpected16 && nonAsciiCount >= 1) {
            return "출력 오염 감지";
        }
        return null;
    }

    private String probeLlamaInferenceReady(int port, Process proc, long timeoutMs, int parallelSlots) {
        // ~55 tokens (crosses 32-token FA tiles) so quantized-KV / Vulkan FP16 / Hexagon HTP / KleidiAI logit corruption is caught immediately.
        String smokePrompt = "The quick brown fox jumps over the lazy dog. Counting numbers in order from one to twenty is simple and clear. Here is the sequence: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, ";
        String[] endpoints = new String[] {
            "http://127.0.0.1:" + port + "/completion",
            "http://127.0.0.1:" + port + "/v1/completions"
        };
        String[] bodies;
        try {
            JSONObject cBody = new JSONObject();
            cBody.put("prompt", smokePrompt);
            cBody.put("n_predict", 12);
            cBody.put("temperature", 0);
            cBody.put("top_k", 1);
            cBody.put("seed", 42);
            cBody.put("cache_prompt", false);
            cBody.put("n_keep", 0);
            if (parallelSlots > 1) {
                cBody.put("id_slot", parallelSlots - 1);
            }

            JSONObject oBody = new JSONObject();
            oBody.put("model", "local");
            oBody.put("prompt", smokePrompt);
            oBody.put("max_tokens", 12);
            oBody.put("temperature", 0);
            oBody.put("top_k", 1);
            oBody.put("seed", 42);
            oBody.put("cache_prompt", false);

            bodies = new String[] { cBody.toString(), oBody.toString() };
        } catch (Exception jsonEx) {
            return "프로브 요청 직렬화 실패: " + jsonEx.getMessage();
        }
        for (int i = 0; i < endpoints.length; i++) {
            if (isLlamaLoadCancelled(activeLlamaLoadGen)) {
                return "모델 로딩이 취소되었습니다.";
            }
            if (!proc.isAlive()) {
                return "프로세스 종료 (exit " + proc.exitValue() + ")";
            }
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(endpoints[i]).openConnection();
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setConnectTimeout(5000);
                conn.setReadTimeout((int) Math.max(5000L, timeoutMs));
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("Authorization", "Bearer " + getOrCreateLocalLlmApiToken());
                conn.setRequestProperty("Connection", "close");
                byte[] payload = bodies[i].getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(payload);
                    os.flush();
                }
                int code = conn.getResponseCode();
                InputStream respStream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                ByteArrayOutputStream respBaos = new ByteArrayOutputStream();
                if (respStream != null) {
                    try {
                        byte[] buf = new byte[2048];
                        int n;
                        int totalRead = 0;
                        while ((n = respStream.read(buf)) != -1) {
                            if (totalRead < 16384) {
                                int toWrite = Math.min(n, 16384 - totalRead);
                                respBaos.write(buf, 0, toWrite);
                                totalRead += toWrite;
                            }
                        }
                    } finally {
                        try { respStream.close(); } catch (Throwable ignored) {}
                    }
                }
                String rawResp = new String(respBaos.toByteArray(), StandardCharsets.UTF_8);
                if (code == 200) {
                    String generated = "";
                    try {
                        JSONObject respJson = new JSONObject(rawResp);
                        if (i == 0) {
                            generated = respJson.optString("content", "");
                        } else {
                            JSONArray choices = respJson.optJSONArray("choices");
                            if (choices != null && choices.length() > 0) {
                                JSONObject first = choices.optJSONObject(0);
                                if (first != null) {
                                    generated = first.optString("text", "");
                                }
                            }
                        }
                    } catch (Exception ignored) {
                        generated = rawResp;
                    }
                    return validateLlamaSmokeOutput(generated);
                }
                if (code == 404 && i == 0) {
                    continue;
                }
                return "HTTP " + code;
            } catch (Exception e) {
                return e.getMessage() != null ? e.getMessage() : "추론 응답 시간 초과";
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        return "추론 엔드포인트 응답 없음";
    }

    private boolean checkLocalHttpOk(String urlStr) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setConnectTimeout(1000);
            conn.setReadTimeout(1000);
            conn.setRequestProperty("Authorization", "Bearer " + getOrCreateLocalLlmApiToken());
            conn.setRequestProperty("Connection", "close");
            return conn.getResponseCode() == 200;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    // ==================== 1B. Native Probe Helper ====================

    private String runQuickProbeCommand(List<String> cmd, String accelerator, long timeoutSec) {
        Process proc = null;
        try {
            ProcessBuilder pb = new ProcessBuilder(cmd);
            configureNativeAcceleratorEnv(pb, accelerator);
            pb.redirectErrorStream(true);
            pb.directory(getContext().getCacheDir());
            proc = pb.start();
            final Process pRef = proc;
            final ByteArrayOutputStream out = new ByteArrayOutputStream();
            Thread readerThread = new Thread(() -> {
                try (InputStream is = pRef.getInputStream()) {
                    byte[] buf = new byte[4096];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        synchronized (out) {
                            if (out.size() < 262144) {
                                out.write(buf, 0, n);
                            }
                        }
                    }
                } catch (Throwable ignored) {
                    // Ignore stream close on timeout destroy
                }
            }, "kora-probe-reader");
            readerThread.setDaemon(true);
            readerThread.start();
            boolean finished = pRef.waitFor(timeoutSec, java.util.concurrent.TimeUnit.SECONDS);
            if (!finished) {
                pRef.destroyForcibly();
            }
            readerThread.join(500);
            synchronized (out) {
                return out.toString(StandardCharsets.UTF_8.name());
            }
        } catch (Exception ignored) {
            return "";
        } finally {
            if (proc != null && proc.isAlive()) {
                proc.destroyForcibly();
            }
        }
    }

    private static boolean isPrivateOrLanHostUrl(String urlStr) {
        if (urlStr == null || urlStr.trim().isEmpty()) return false;
        try {
            String host = Uri.parse(urlStr).getHost();
            if (host == null) return false;
            String h = host.trim().toLowerCase(Locale.ROOT);
            while (h.endsWith(".")) h = h.substring(0, h.length() - 1);
            if (h.startsWith("[") && h.endsWith("]") && h.length() > 2) {
                h = h.substring(1, h.length() - 1);
            }
            if (h.isEmpty()) return false;
            if (h.equals("localhost")
                || h.equals("127.0.0.1")
                || h.equals("::1")
                || h.equals("0:0:0:0:0:0:0:1")
                || h.equals("0.0.0.0")
                || h.startsWith("fc")
                || h.startsWith("fd")
                || h.startsWith("fe8")
                || h.startsWith("fe9")
                || h.startsWith("fea")
                || h.startsWith("feb")
                || h.endsWith(".local")
                || h.endsWith(".lan")
                || h.endsWith(".home")
                || h.endsWith(".home.arpa")
                || h.endsWith(".internal")
                || h.endsWith(".ts.net")) {
                return true;
            }
            if (h.startsWith("::ffff:")) {
                h = h.substring("::ffff:".length());
            }
            String[] parts = h.split("\\.");
            if (parts.length == 4) {
                for (String part : parts) {
                    if (!part.matches("^(0|[1-9][0-9]{0,2})$")) return false;
                }
                int a = Integer.parseInt(parts[0]);
                int b = Integer.parseInt(parts[1]);
                int c = Integer.parseInt(parts[2]);
                int d = Integer.parseInt(parts[3]);
                if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) {
                    return false;
                }
                if (a == 10 || a == 127) return true;
                if (a == 192 && b == 168) return true;
                if (a == 169 && b == 254) return true;
                if (a == 172 && b >= 16 && b <= 31) return true;
                if (a == 100 && b >= 64 && b <= 127) return true;
            }
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    // ==================== 1C. Native On-Device Model / LoRA / Companion Downloader ====================

    private File resolveModelDownloadBaseDir(String rawTargetVault, String rawSdCategory, String safeSubdir) {
        Context ctx = getContext();
        if ("sd_vault".equalsIgnoreCase(rawTargetVault)) {
            File sdVaultRoot = getKoraVaultSdModelsDir(ctx);
            String safeCat = ("loras".equals(rawSdCategory)
                || "vae".equals(rawSdCategory)
                || "encoders".equals(rawSdCategory)
                || "upscalers".equals(rawSdCategory))
                ? rawSdCategory
                : "checkpoints";
            if (sdVaultRoot != null) {
                ensureNoMediaFile(getKoraVaultRoot(ctx), false);
                ensureNoMediaFile(sdVaultRoot, false);
                File subDir = new File(sdVaultRoot, safeCat);
                if (!subDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    subDir.mkdirs();
                }
                ensureNoMediaFile(subDir, false);
                return subDir;
            }
        }
        // Always isolate downloaded LLM / LiteRT / mmproj / companion files in private rona_vault/llm_models (.nomedia)
        // Never write new model files into public Download/KoraModels or Download/.
        File llmVaultDir = getKoraVaultLlmModelsDir(ctx);
        if (llmVaultDir != null) {
            ensureNoMediaFile(getKoraVaultRoot(ctx), false);
            if (!llmVaultDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                llmVaultDir.mkdirs();
            }
            ensureNoMediaFile(llmVaultDir, false);
            return llmVaultDir;
        }
        File appExt = ctx != null ? ctx.getExternalFilesDir(null) : null;
        File baseDir = appExt != null ? appExt : (ctx != null ? ctx.getFilesDir() : new File("."));
        File fallbackRoot = new File(baseDir, RonaVaultContract.RONA_VAULT_DIR);
        ensureNoMediaFile(fallbackRoot, false);
        File fallbackDir = new File(fallbackRoot, RonaVaultContract.KORA_VAULT_LLM_MODELS_SUBDIR);
        if (!fallbackDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            fallbackDir.mkdirs();
        }
        ensureNoMediaFile(fallbackDir, false);
        return fallbackDir;
    }

    @PluginMethod
    public void downloadModelFile(PluginCall call) {
        final String rawUrl = call.getString("url", "");
        final String rawName = call.getString("fileName", "");
        final String rawSubdir = call.getString("subdir", "Models");
        final String rawAuthToken = call.getString("authToken", "");
        final String rawAuthProvider = call.getString("authProvider", "");
        final String rawTargetVault = call.getString("targetVault", "");
        final String rawSdCategory = call.getString("sdCategory", "checkpoints");
        final String rawMetaJson = call.getString("metaJson", "");

        if (rawUrl == null || (!rawUrl.startsWith("https://") && !rawUrl.startsWith("http://"))) {
            call.reject("유효한 http/https 다운로드 URL이 필요합니다.");
            return;
        }
        final String trimmedInitialUrl = rawUrl.trim();
        final boolean startedHttps = trimmedInitialUrl.toLowerCase(Locale.ROOT).startsWith("https://");
        if (!startedHttps && !isPrivateOrLanHostUrl(trimmedInitialUrl)) {
            call.reject("공개 인터넷 모델 다운로드는 보안상 HTTPS(https://)만 허용됩니다.");
            return;
        }
        final String safeName = sanitizeVaultModelFileName(
            rawName,
            "model_" + System.currentTimeMillis() + ".gguf"
        );
        final String safeSubdir = (rawSubdir != null && !rawSubdir.trim().isEmpty())
            ? rawSubdir.trim().replaceAll("[^a-zA-Z0-9_-]", "")
            : "Models";
        final String cleanAuthToken = rawAuthToken != null ? rawAuthToken.trim() : "";
        final String cleanAuthProvider = rawAuthProvider != null
            ? rawAuthProvider.trim().toLowerCase(Locale.ROOT)
            : "";
        final String cleanMetaJson = rawMetaJson != null ? rawMetaJson : "";

        final File baseDir = resolveModelDownloadBaseDir(
            rawTargetVault != null ? rawTargetVault.trim() : "",
            rawSdCategory != null ? rawSdCategory.trim() : "checkpoints",
            safeSubdir
        );
        if (!baseDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            baseDir.mkdirs();
        }
        final File targetFile = new File(baseDir, safeName);
        final File partFile = new File(baseDir, safeName + ".part");

        final String newId;
        synchronized (downloadLock) {
            if (dlActive) {
                call.reject("이미 다른 모델 다운로드가 진행 중입니다: " + dlFileName);
                return;
            }
            newId = "dl-" + System.currentTimeMillis();
            dlId = newId;
            dlFileName = safeName;
            dlTargetPath = targetFile.getAbsolutePath();
            dlDownloadedBytes = 0L;
            dlTotalBytes = 0L;
            dlSpeedBytesPerSec = 0L;
            dlHttpStatus = 0;
            dlMetaJson = cleanMetaJson;
            dlError = "";
            dlCancelRequested = false;
            dlStatus = "downloading";
            dlActive = true;
        }

        JSObject immediate = new JSObject();
        immediate.put("ok", true);
        immediate.put("downloadId", newId);
        immediate.put("targetPath", targetFile.getAbsolutePath());
        call.resolve(immediate);

        IO_EXECUTOR.execute(() -> {
            KoraKeepAliveService.acquireTask(getContext(), "model_download");
            HttpURLConnection conn = null;
            try {
                String currentUrl = trimmedInitialUrl;
                boolean connected = false;
                for (int hops = 0; hops < 8; hops++) {
                    conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(25000);
                    conn.setReadTimeout(60000);
                    conn.setRequestProperty("User-Agent", "KoraStudio/1.0 (Android)");
                    if (!cleanAuthToken.isEmpty()) {
                        try {
                            URL parsedHopUrl = new URL(currentUrl);
                            String hopScheme = parsedHopUrl.getProtocol() != null
                                ? parsedHopUrl.getProtocol().toLowerCase(Locale.ROOT)
                                : "";
                            String hopHost = parsedHopUrl.getHost() != null
                                ? parsedHopUrl.getHost().toLowerCase(Locale.ROOT)
                                : "";
                            if ("https".equals(hopScheme)) {
                                boolean allowHf = ("huggingface".equals(cleanAuthProvider) || cleanAuthProvider.isEmpty())
                                    && ("huggingface.co".equals(hopHost) || hopHost.endsWith(".huggingface.co"));
                                boolean allowCivitai = "civitai".equals(cleanAuthProvider)
                                    && ("civitai.com".equals(hopHost) || hopHost.endsWith(".civitai.com"));
                                if (allowHf || allowCivitai) {
                                    conn.setRequestProperty("Authorization", "Bearer " + cleanAuthToken);
                                }
                            }
                        } catch (Exception ignored) {
                            // Omit auth token on malformed URL
                        }
                    }
                    int code = conn.getResponseCode();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (loc == null || loc.trim().isEmpty()) {
                            throw new IOException("리다이렉트 위치가 비어 있습니다 (HTTP " + code + ")");
                        }
                        URL nextParsed = new URL(new URL(currentUrl), loc.trim());
                        String nextUrl = nextParsed.toString();
                        String nextLower = nextUrl.toLowerCase(Locale.ROOT);
                        if (!nextLower.startsWith("https://")
                            && !(nextLower.startsWith("http://") && !startedHttps && isPrivateOrLanHostUrl(nextUrl))) {
                            throw new IOException("리다이렉트 대상이 안전하지 않은 HTTP 주소입니다.");
                        }
                        String nextHost = nextParsed.getHost() != null
                            ? nextParsed.getHost().toLowerCase(Locale.ROOT)
                            : "";
                        String nextPath = nextParsed.getPath() != null
                            ? nextParsed.getPath().toLowerCase(Locale.ROOT)
                            : "";
                        if (("civitai.com".equals(nextHost) || nextHost.endsWith(".civitai.com"))
                            && (nextPath.startsWith("/login") || nextPath.contains("/auth/signin"))) {
                            dlHttpStatus = 401;
                            throw new IOException("접근 토큰이 필요한 모델입니다 (HTTP 401). 설정에서 토큰을 입력하거나 라이선스 동의를 확인해 주세요.");
                        }
                        currentUrl = nextUrl;
                        continue;
                    }
                    dlHttpStatus = code;
                    if (code == 401 || code == 403) {
                        throw new IOException("접근 토큰이 필요한 모델입니다 (HTTP " + code + "). 설정에서 토큰을 입력하거나 라이선스 동의를 확인해 주세요.");
                    }
                    if (code < 200 || code >= 300) {
                        throw new IOException("다운로드 실패 (HTTP " + code + ")");
                    }
                    connected = true;
                    break;
                }
                if (!connected || conn == null) {
                    throw new IOException("다운로드 리다이렉트 횟수가 초과되었습니다.");
                }

                String contentType = conn.getContentType();
                if (contentType != null
                    && contentType.toLowerCase(Locale.ROOT).startsWith("text/html")
                    && !safeName.toLowerCase(Locale.ROOT).endsWith(".html")) {
                    dlHttpStatus = 401;
                    throw new IOException("접근 토큰이 필요한 모델입니다 (HTTP 401). 설정에서 토큰을 입력하거나 라이선스 동의를 확인해 주세요.");
                }

                long contentLen = conn.getContentLengthLong();
                if (contentLen > 0) dlTotalBytes = contentLen;

                long windowStartMs = System.currentTimeMillis();
                long windowBytes = 0L;

                try (
                    InputStream in = new BufferedInputStream(conn.getInputStream(), 65536);
                    FileOutputStream out = new FileOutputStream(partFile, false)
                ) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        if (dlCancelRequested) {
                            throw new IOException("CANCELLED_BY_USER");
                        }
                        out.write(buf, 0, n);
                        dlDownloadedBytes += n;
                        windowBytes += n;
                        long nowMs = System.currentTimeMillis();
                        long elapsed = nowMs - windowStartMs;
                        if (elapsed >= 450L) {
                            dlSpeedBytesPerSec = (windowBytes * 1000L) / elapsed;
                            windowStartMs = nowMs;
                            windowBytes = 0L;
                        }
                    }
                    out.flush();
                }

                if (targetFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    targetFile.delete();
                }
                if (!partFile.renameTo(targetFile)) {
                    throw new IOException("다운로드 임시 파일 이름 변경 실패");
                }
                dlTotalBytes = Math.max(dlTotalBytes, targetFile.length());
                dlDownloadedBytes = targetFile.length();
                dlSpeedBytesPerSec = 0L;
                dlStatus = "completed";
            } catch (Exception e) {
                if (partFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    partFile.delete();
                }
                dlSpeedBytesPerSec = 0L;
                if ("CANCELLED_BY_USER".equals(e.getMessage()) || dlCancelRequested) {
                    dlStatus = "cancelled";
                    dlError = "사용자가 다운로드를 취소했습니다.";
                } else {
                    dlStatus = "error";
                    dlError = e.getMessage() != null ? e.getMessage() : "다운로드 오류";
                }
            } finally {
                if (conn != null) conn.disconnect();
                dlSpeedBytesPerSec = 0L;
                dlActive = false;
                KoraKeepAliveService.releaseTask("model_download");
            }
        });
    }

    @PluginMethod
    public void getDownloadStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("active", dlActive);
        ret.put("downloadId", dlId);
        ret.put("fileName", dlFileName);
        ret.put("targetPath", dlTargetPath);
        ret.put("downloadedBytes", dlDownloadedBytes);
        ret.put("totalBytes", dlTotalBytes);
        ret.put("speedBytesPerSec", dlSpeedBytesPerSec);
        ret.put("httpStatus", dlHttpStatus);
        ret.put("metaJson", dlMetaJson);
        int pct = (dlTotalBytes > 0)
            ? (int) Math.min(100L, Math.round((dlDownloadedBytes * 100.0) / dlTotalBytes))
            : (dlStatus.equals("completed") ? 100 : 0);
        ret.put("percent", pct);
        ret.put("status", dlStatus);
        ret.put("error", dlError);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        dlCancelRequested = true;
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    // ==================== 2. Embedded Google AI Edge LiteRT-LM Engine (.litertlm / .task) ====================

    private boolean unloadLiteRtInternal() {
        return liteRtRuntime.unload();
    }

    @PluginMethod
    public void loadLiteRtModel(PluginCall call) {
        String modelPath = call.getString("modelPath", "");
        final String preferredBackend = call.getString("backend", "gpu");
        final int maxTokens = safeInt(call, "maxTokens", 8192);
        int availCores = Math.max(2, Runtime.getRuntime().availableProcessors());
        int defaultThreads = Math.max(1, Math.min(availCores, detectPerformanceCoreCount()));
        final int threads = Math.max(1, Math.min(availCores, safeInt(call, "threads", defaultThreads)));
        final boolean enableVision = safeBool(call, "enableVision", false);
        final boolean enableSpeculative = safeBool(call, "enableSpeculative", false);
        if (modelPath == null || modelPath.trim().isEmpty()) {
            call.reject("로드할 .litertlm 모델 파일 경로를 먼저 선택해 주세요.");
            return;
        }
        String resolvedModelPath = modelPath.trim();
        if (resolvedModelPath.startsWith("content://")) {
            Uri contentUri = Uri.parse(resolvedModelPath);
            String direct = resolveRealPathFromUri(getContext(), contentUri, queryDisplayName(getContext(), contentUri));
            if (direct != null) resolvedModelPath = direct;
        }
        final File modelFile = new File(resolvedModelPath);
        if (!modelFile.exists() || !modelFile.canRead()) {
            call.reject("모델 파일에 접근할 수 없습니다: " + resolvedModelPath + " (모든 파일 접근 권한을 확인해 주세요)");
            return;
        }
        IO_EXECUTOR.execute(() -> {
            synchronized (engineSwitchLock) {
                try {
                    KoraLiteRtEngine.LoadResult r = liteRtRuntime.loadModel(modelFile, preferredBackend, maxTokens, threads, enableVision, enableSpeculative);
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("modelName", r.modelName);
                    ret.put("modelPath", r.modelPath);
                    ret.put("backend", r.backend);
                    ret.put("maxTokens", r.maxTokens);
                    ret.put("requestedMaxTokens", r.requestedMaxTokens);
                    ret.put("contextFallbackApplied", r.contextFallbackApplied);
                    ret.put("contextFallbackReason", r.contextFallbackReason);
                    ret.put("hasVision", r.hasVision);
                    ret.put("speculativeDecoding", r.speculativeDecoding);
                    ret.put("httpBridgeActive", r.httpBridgeActive);
                    ret.put("baseUrl", r.baseUrl);
                    ret.put("localApiToken", r.localApiToken);
                    if (r.httpBridgeError != null) ret.put("httpBridgeError", r.httpBridgeError);
                    if (r.fallbackNote != null) ret.put("fallbackNote", r.fallbackNote);
                    call.resolve(ret);
                } catch (Throwable e) {
                    call.reject("LiteRT-LM 모델 로드 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
                }
            }
        });
    }

    @PluginMethod
    public void unloadLiteRtModel(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            synchronized (engineSwitchLock) {
                liteRtRuntime.unload();
                System.runFinalization();
                System.gc();
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void chatLiteRt(PluginCall call) {
        final String systemInstruction = call.getString("systemInstruction", "");
        final JSArray messagesArr = call.getArray("messages");
        final String requestId = call.getString("requestId", "");
        final double temperature = Math.max(0.0, Math.min(1.5, safeDouble(call, "temperature", 0.8)));
        final double topP = Math.max(0.1, Math.min(0.98, safeDouble(call, "topP", 0.95)));
        int rawTopK = safeInt(call, "topK", 64);
        int clampedTopK = rawTopK <= 0 ? 64 : Math.max(1, Math.min(128, rawTopK));
        final int topK = (clampedTopK == 1 && temperature > 0.05) ? 40 : clampedTopK;
        final int seed = safeInt(call, "seed", -1);
        final double repeatPenalty = Math.max(1.0, Math.min(1.5, safeDouble(call, "repeatPenalty", 1.10)));
        final double presencePenalty = Math.max(-2.0, Math.min(2.0, safeDouble(call, "presencePenalty", 0.0)));
        final double frequencyPenalty = Math.max(-2.0, Math.min(2.0, safeDouble(call, "frequencyPenalty", 0.0)));
        final int repeatPenaltyRange = Math.max(16, Math.min(1024, safeInt(call, "repeatPenaltyRange", 128)));
        if (messagesArr == null || messagesArr.length() == 0) {
            call.reject("전송할 메시지가 비어 있습니다.");
            return;
        }
        IO_EXECUTOR.execute(() -> {
            KoraKeepAliveService.acquireTask(getContext(), "litert_inference");
            try {
                KoraLiteRtEngine.ChatResult res = liteRtRuntime.chat(systemInstruction, messagesArr, temperature, topP, topK, seed, repeatPenalty, presencePenalty, frequencyPenalty, repeatPenaltyRange, requestId);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("text", res.text);
                ret.put("model", res.model);
                ret.put("backend", res.backend);
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("LiteRT-LM 추론 오류: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            } finally {
                KoraKeepAliveService.releaseTask("litert_inference");
            }
        });
    }

    @PluginMethod
    public void cancelLiteRtChat(PluginCall call) {
        liteRtRuntime.cancelChat();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    private File[] getEmbeddingModelRoots() {
        List<File> roots = new ArrayList<>();
        Context ctx = getContext();
        if (ctx != null) {
            File extFiles = ctx.getExternalFilesDir(null);
            if (extFiles != null) {
                roots.add(new File(extFiles, RonaVaultContract.RONA_VAULT_DIR + "/" + RonaVaultContract.KORA_VAULT_LLM_MODELS_SUBDIR));
                roots.add(new File(extFiles, RonaVaultContract.RONA_VAULT_DIR));
                roots.add(new File(extFiles, RonaVaultContract.KORA_VAULT_DIR + "/" + RonaVaultContract.KORA_VAULT_LLM_MODELS_SUBDIR));
            }
            roots.add(new File(ctx.getFilesDir(), RonaVaultContract.RONA_VAULT_DIR));
        }
        File extStorage = Environment.getExternalStorageDirectory();
        if (extStorage != null) {
            roots.add(new File(extStorage, "Download/" + RonaVaultContract.RONA_VAULT_DIR + "/" + RonaVaultContract.KORA_VAULT_LLM_MODELS_SUBDIR));
            roots.add(new File(extStorage, "Download/" + RonaVaultContract.KORA_VAULT_DIR + "/" + RonaVaultContract.KORA_VAULT_LLM_MODELS_SUBDIR));
            roots.add(new File(extStorage, "Download/RonaModels"));
            roots.add(new File(extStorage, "Download/KoraModels"));
        }
        return roots.toArray(new File[0]);
    }

    private static void validateEmbeddingPrecisionArg(String requestedPrecision) {
        String norm = requestedPrecision != null ? requestedPrecision.trim().toLowerCase(Locale.ROOT) : "";
        if ("float16".equals(norm) || "fp16".equals(norm) || "f16".equals(norm) || "half".equals(norm)) {
            throw new IllegalArgumentException("EmbeddingGemma 2는 bfloat16 또는 float32만 지원합니다.");
        }
        if (!norm.isEmpty() && !"auto".equals(norm)
            && !KoraEmbeddingGemmaEngine.PRECISION_BFLOAT16.equals(norm)
            && !KoraEmbeddingGemmaEngine.PRECISION_FLOAT32.equals(norm)) {
            throw new IllegalArgumentException("지원하지 않는 정밀도입니다: " + requestedPrecision);
        }
    }

    private File resolveEmbeddingModelFile(String explicitPath) {
        if (explicitPath != null && !explicitPath.trim().isEmpty()) {
            File f = new File(explicitPath.trim());
            if (f.isFile() && f.canRead()) return f;
        }
        List<KoraEmbeddingGemmaEngine.ModelCandidate> cands =
            KoraEmbeddingGemmaEngine.discoverEmbeddingModels(getEmbeddingModelRoots());
        if (!cands.isEmpty()) {
            return new File(cands.get(0).path);
        }
        return null;
    }

    @PluginMethod
    public void getEmbeddingGemmaStatus(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                List<KoraEmbeddingGemmaEngine.ModelCandidate> cands =
                    KoraEmbeddingGemmaEngine.discoverEmbeddingModels(getEmbeddingModelRoots());
                JSArray modelsArr = new JSArray();
                for (KoraEmbeddingGemmaEngine.ModelCandidate c : cands) {
                    JSObject m = new JSObject();
                    m.put("name", c.name);
                    m.put("path", c.path);
                    m.put("sizeBytes", c.sizeBytes);
                    modelsArr.put(m);
                }
                JSArray allowed = new JSArray();
                allowed.put(KoraEmbeddingGemmaEngine.PRECISION_BFLOAT16);
                allowed.put(KoraEmbeddingGemmaEngine.PRECISION_FLOAT32);

                JSObject ret = new JSObject();
                ret.put("available", !cands.isEmpty());
                ret.put("loaded", embeddingGemmaEngine.isLoaded());
                ret.put("loadedModel", embeddingGemmaEngine.getLoadedModelName());
                ret.put("backend", embeddingGemmaEngine.getActiveBackend());
                ret.put("precision", embeddingGemmaEngine.getActivePrecision());
                ret.put("allowedPrecisions", allowed);
                ret.put("float16Forbidden", true);
                ret.put("models", modelsArr);
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("임베딩 상태 확인 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void unloadEmbeddingGemma(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            embeddingGemmaEngine.unload();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void embedWithEmbeddingGemma(PluginCall call) {
        final String text = call.getString("text", "");
        final String imageDataUrl = call.getString("imageDataUrl", "");
        final String modelPath = call.getString("modelPath", "");
        final String precision = call.getString("precision", "auto");
        final boolean isQuery = safeBool(call, "isQuery", true);

        try {
            validateEmbeddingPrecisionArg(precision);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
            return;
        }

        IO_EXECUTOR.execute(() -> {
            embeddingGemmaActiveOps.incrementAndGet();
            KoraKeepAliveService.acquireTask(getContext(), "embedding_gemma");
            try {
                File modelFile = resolveEmbeddingModelFile(modelPath);
                if (modelFile == null) {
                    call.reject("EmbeddingGemma 2(.litertlm) 모델이 기기에 설치되어 있지 않습니다.");
                    return;
                }
                embeddingGemmaEngine.ensureLoaded(modelFile, "gpu", precision);
                final float[] vec;
                if (imageDataUrl != null && !imageDataUrl.trim().isEmpty()) {
                    String rawB64 = imageDataUrl.contains(",")
                        ? imageDataUrl.substring(imageDataUrl.indexOf(',') + 1)
                        : imageDataUrl;
                    byte[] imgBytes = Base64.decode(rawB64, Base64.DEFAULT);
                    vec = embeddingGemmaEngine.embedImageBytes(imgBytes);
                } else {
                    vec = embeddingGemmaEngine.embedText(text, isQuery);
                }
                JSArray embArr = new JSArray();
                for (float v : vec) {
                    embArr.put((double) v);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("embedding", embArr);
                ret.put("dimension", vec.length);
                ret.put("precision", embeddingGemmaEngine.getActivePrecision());
                ret.put("backend", embeddingGemmaEngine.getActiveBackend());
                ret.put("modelName", embeddingGemmaEngine.getLoadedModelName());
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("임베딩 생성 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            } finally {
                embeddingGemmaActiveOps.decrementAndGet();
                KoraKeepAliveService.releaseTask("embedding_gemma");
            }
        });
    }

    private boolean isGallerySearchSuperseded(final long token, final int requestId) {
        if (latestGallerySearchToken.get() != token) {
            return true;
        }
        return requestId > 0 && latestGallerySearchReqId.get() > requestId;
    }

    @PluginMethod
    public void searchGalleryWithEmbeddingGemma(PluginCall call) {
        final String query = call.getString("query", "").trim();
        final JSArray rawItems = call.getArray("items");
        final int topK = Math.max(1, Math.min(100, safeInt(call, "topK", 24)));
        final String modelPath = call.getString("modelPath", "");
        final String precision = call.getString("precision", "auto");
        final int requestId = safeInt(call, "requestId", 0);
        final long searchToken = latestGallerySearchToken.incrementAndGet();
        if (requestId > 0) {
            latestGallerySearchReqId.accumulateAndGet(requestId, Math::max);
        }

        if (query.isEmpty()) {
            JSObject empty = new JSObject();
            empty.put("ok", true);
            empty.put("hits", new JSArray());
            empty.put("precision", embeddingGemmaEngine.getActivePrecision());
            call.resolve(empty);
            return;
        }
        try {
            validateEmbeddingPrecisionArg(precision);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
            return;
        }

        IO_EXECUTOR.execute(() -> {
            if (isGallerySearchSuperseded(searchToken, requestId)) {
                JSObject cancelled = new JSObject();
                cancelled.put("ok", true);
                cancelled.put("available", true);
                cancelled.put("cancelled", true);
                cancelled.put("hits", new JSArray());
                cancelled.put("precision", embeddingGemmaEngine.getActivePrecision());
                call.resolve(cancelled);
                return;
            }
            embeddingGemmaActiveOps.incrementAndGet();
            KoraKeepAliveService.acquireTask(getContext(), "embedding_gemma");
            try {
                File modelFile = resolveEmbeddingModelFile(modelPath);
                if (modelFile == null) {
                    JSObject none = new JSObject();
                    none.put("ok", false);
                    none.put("available", false);
                    none.put("hits", new JSArray());
                    none.put("precision", KoraEmbeddingGemmaEngine.PRECISION_FLOAT32);
                    call.resolve(none);
                    return;
                }
                List<KoraEmbeddingGemmaEngine.ImageSearchItem> searchItems = new ArrayList<>();
                if (rawItems != null) {
                    for (int i = 0; i < rawItems.length(); i++) {
                        JSONObject o = rawItems.optJSONObject(i);
                        if (o == null) continue;
                        String id = o.optString("id", "").trim();
                        if (id.isEmpty()) continue;
                        String filePath = o.optString("filePath", "").trim();
                        String caption = o.optString("caption", "").trim();
                        searchItems.add(new KoraEmbeddingGemmaEngine.ImageSearchItem(id, filePath, caption));
                    }
                }
                final int batchSize = 16;
                final List<KoraEmbeddingGemmaEngine.SearchHit> mergedHits = new ArrayList<>();
                boolean abortedEarly = false;
                for (int start = 0; start < searchItems.size(); start += batchSize) {
                    if (isGallerySearchSuperseded(searchToken, requestId)) {
                        abortedEarly = true;
                        break;
                    }
                    int end = Math.min(searchItems.size(), start + batchSize);
                    List<KoraEmbeddingGemmaEngine.ImageSearchItem> chunk = searchItems.subList(start, end);
                    List<KoraEmbeddingGemmaEngine.SearchHit> chunkHits = embeddingGemmaEngine.searchImages(
                        modelFile,
                        query,
                        chunk,
                        topK,
                        precision
                    );
                    if (chunkHits != null && !chunkHits.isEmpty()) {
                        mergedHits.addAll(chunkHits);
                    }
                }
                if (abortedEarly || isGallerySearchSuperseded(searchToken, requestId)) {
                    JSObject cancelled = new JSObject();
                    cancelled.put("ok", true);
                    cancelled.put("available", true);
                    cancelled.put("cancelled", true);
                    cancelled.put("hits", new JSArray());
                    cancelled.put("precision", embeddingGemmaEngine.getActivePrecision());
                    call.resolve(cancelled);
                    return;
                }
                mergedHits.sort((a, b) -> Double.compare(b.score, a.score));
                JSArray hitArr = new JSArray();
                int limit = Math.min(topK, mergedHits.size());
                for (int i = 0; i < limit; i++) {
                    KoraEmbeddingGemmaEngine.SearchHit h = mergedHits.get(i);
                    JSObject ho = new JSObject();
                    ho.put("id", h.id);
                    ho.put("score", h.score);
                    ho.put("source", h.source);
                    hitArr.put(ho);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("available", true);
                ret.put("hits", hitArr);
                ret.put("precision", embeddingGemmaEngine.getActivePrecision());
                ret.put("backend", embeddingGemmaEngine.getActiveBackend());
                ret.put("modelName", embeddingGemmaEngine.getLoadedModelName());
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("이미지 검색 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            } finally {
                embeddingGemmaActiveOps.decrementAndGet();
                KoraKeepAliveService.releaseTask("embedding_gemma");
            }
        });
    }

    @PluginMethod
    public void searchMediaScenesWithEmbeddingGemma(PluginCall call) {
        final String itemId = call.getString("itemId", "").trim();
        final int trackIndex = safeInt(call, "trackIndex", 0);
        final String query = call.getString("query", "").trim();
        final int maxFrames = Math.max(4, Math.min(32, safeInt(call, "maxFrames", 18)));
        final int topK = Math.max(1, Math.min(30, safeInt(call, "topK", 12)));
        final String modelPath = call.getString("modelPath", "");
        final String precision = call.getString("precision", "auto");

        if (itemId.isEmpty() || query.isEmpty()) {
            JSObject empty = new JSObject();
            empty.put("ok", true);
            empty.put("hits", new JSArray());
            empty.put("usedEmbedding", false);
            empty.put("precision", embeddingGemmaEngine.getActivePrecision());
            call.resolve(empty);
            return;
        }
        try {
            validateEmbeddingPrecisionArg(precision);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
            return;
        }

        IO_EXECUTOR.execute(() -> {
            embeddingGemmaActiveOps.incrementAndGet();
            KoraKeepAliveService.acquireTask(getContext(), "embedding_gemma");
            try {
                Context ctx = getContext();
                File target = KoraMediaVaultManager.resolveTrackFile(ctx, itemId, trackIndex, "");
                if (target == null || !target.isFile()) {
                    call.reject("대상 영상 파일을 찾을 수 없습니다.");
                    return;
                }
                String baseName = target.getName();
                int dotIdx = baseName.lastIndexOf('.');
                String stem = dotIdx > 0 ? baseName.substring(0, dotIdx) : baseName;
                File koSrt = new File(target.getParentFile(), stem + ".ko.srt");
                File modelFile = resolveEmbeddingModelFile(modelPath);

                List<KoraEmbeddingGemmaEngine.SearchHit> hits = embeddingGemmaEngine.searchVideoScenes(
                    modelFile,
                    target,
                    koSrt.isFile() ? koSrt : null,
                    query,
                    maxFrames,
                    topK,
                    precision
                );
                JSArray hitArr = new JSArray();
                for (KoraEmbeddingGemmaEngine.SearchHit h : hits) {
                    JSObject ho = new JSObject();
                    ho.put("itemId", itemId);
                    ho.put("trackIndex", trackIndex);
                    ho.put("title", target.getName());
                    ho.put("timestampMs", h.timestampMs);
                    ho.put("score", h.score);
                    ho.put("source", h.source);
                    ho.put("snippet", h.snippet);
                    hitArr.put(ho);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("hits", hitArr);
                ret.put("usedEmbedding", modelFile != null && modelFile.isFile());
                ret.put("precision", embeddingGemmaEngine.getActivePrecision());
                ret.put("backend", embeddingGemmaEngine.getActiveBackend());
                ret.put("modelName", embeddingGemmaEngine.getLoadedModelName());
                if (modelFile == null && hits.isEmpty()) {
                    ret.put("message", "일치하는 자막이 없습니다. EmbeddingGemma 2 모델을 추가하면 영상 장면까지 함께 찾을 수 있습니다.");
                }
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("장면 찾기 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            } finally {
                embeddingGemmaActiveOps.decrementAndGet();
                KoraKeepAliveService.releaseTask("embedding_gemma");
            }
        });
    }
    @PluginMethod
    public void checkAiCoreStatus(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            KoraAiCoreBridge.StatusInfo info = aiCoreBridge.checkStatus();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("status", info.status);
            ret.put("reason", info.reason);
            ret.put("errorCode", info.errorCode);
            ret.put("modelName", info.modelName);
            ret.put("baseModelName", info.baseModelName != null ? info.baseModelName : JSONObject.NULL);
            ret.put("tokenLimit", info.tokenLimit != null ? info.tokenLimit : JSONObject.NULL);
            ret.put("supportsSystemPrompt", info.supportsSystemPrompt);
            ret.put("loaded", info.loaded);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void downloadAiCoreModel(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                aiCoreBridge.downloadModel(new KoraAiCoreBridge.DownloadListener() {
                    @Override
                    public void onStarted(long totalBytes) {
                        JSObject ev = new JSObject();
                        ev.put("status", "downloading");
                        ev.put("downloadedBytes", 0);
                        ev.put("totalBytes", totalBytes);
                        ev.put("percent", 0);
                        notifyListeners("aiCoreDownload", ev);
                    }

                    @Override
                    public void onProgress(long downloadedBytes, long totalBytes, int percent) {
                        JSObject ev = new JSObject();
                        ev.put("status", "downloading");
                        ev.put("downloadedBytes", downloadedBytes);
                        ev.put("totalBytes", totalBytes);
                        ev.put("percent", percent);
                        notifyListeners("aiCoreDownload", ev);
                    }

                    @Override
                    public void onCompleted() {
                        JSObject ev = new JSObject();
                        ev.put("status", "available");
                        ev.put("percent", 100);
                        notifyListeners("aiCoreDownload", ev);
                    }

                    @Override
                    public void onFailed(String errorCode, String message) {
                        JSObject ev = new JSObject();
                        ev.put("status", "error");
                        ev.put("errorCode", errorCode);
                        ev.put("message", message);
                        notifyListeners("aiCoreDownload", ev);
                    }
                });
                KoraAiCoreBridge.StatusInfo info = aiCoreBridge.checkStatus();
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("status", info.status);
                ret.put("modelName", info.modelName);
                ret.put("baseModelName", info.baseModelName != null ? info.baseModelName : JSONObject.NULL);
                ret.put("tokenLimit", info.tokenLimit != null ? info.tokenLimit : JSONObject.NULL);
                call.resolve(ret);
            } catch (KoraAiCoreBridge.AiCoreBridgeException e) {
                call.reject(e.getMessage(), e.errorCode);
            } catch (Throwable t) {
                call.reject("AICore 모델 다운로드 실패: " + t.getMessage(), "UNKNOWN");
            }
        });
    }

    @PluginMethod
    public void unloadAiCoreModel(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            boolean unloaded = aiCoreBridge.unload();
            if (unloaded) {
                System.runFinalization();
                System.gc();
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("unloaded", unloaded);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void generateAiCoreStream(PluginCall call) {
        final String systemInstruction = call.getString("systemInstruction", "");
        final JSArray messagesArr = call.getArray("messages");
        final String requestId = call.getString("requestId", "");
        final double temperature = Math.max(0.0, Math.min(2.0, safeDouble(call, "temperature", 0.7)));
        final int topK = safeInt(call, "topK", 40);
        final double topP = Math.max(0.05, Math.min(1.0, safeDouble(call, "topP", 0.95)));
        final int seed = safeInt(call, "seed", -1);
        final int maxOutputTokens = safeInt(call, "maxOutputTokens", 1024);
        final String sessionId = call.getString("sessionId", "");
        final boolean enableSessionCacheWrite = safeBool(call, "enableSessionCacheWrite", false);
        final boolean jsonMode = safeBool(call, "jsonMode", false);
        final String responseJsonSchema = call.getString("responseJsonSchema", "");

        if (messagesArr == null || messagesArr.length() == 0) {
            call.reject("전송할 메시지가 비어 있습니다.", "REQUEST_PROCESSING_ERROR");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            try {
                KoraAiCoreBridge.GenerateResult res = aiCoreBridge.generateStream(
                    systemInstruction,
                    messagesArr,
                    temperature,
                    topK,
                    topP,
                    seed,
                    maxOutputTokens,
                    sessionId,
                    enableSessionCacheWrite,
                    jsonMode,
                    responseJsonSchema,
                    new KoraAiCoreBridge.StreamListener() {
                        @Override
                        public void onDelta(String delta) {
                            if (requestId == null || requestId.isEmpty()) return;
                            JSObject ev = new JSObject();
                            ev.put("requestId", requestId);
                            ev.put("delta", delta);
                            notifyListeners("aiCoreChunk", ev);
                        }

                        @Override
                        public void onThought(String thought) {
                            if (requestId == null || requestId.isEmpty()) return;
                            JSObject ev = new JSObject();
                            ev.put("requestId", requestId);
                            ev.put("thought", thought);
                            notifyListeners("aiCoreChunk", ev);
                        }
                    }
                );
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("text", res.text);
                ret.put("thinking", res.thinking);
                ret.put("model", res.modelName);
                call.resolve(ret);
            } catch (KoraAiCoreBridge.AiCoreBridgeException e) {
                call.reject(e.getMessage(), e.errorCode);
            } catch (Throwable t) {
                call.reject(
                    "AICore 추론 오류: " + (t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName()),
                    "UNKNOWN"
                );
            }
        });
    }

    @PluginMethod
    public void cancelAiCoreGeneration(PluginCall call) {
        aiCoreBridge.cancelGeneration();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void checkMlKitGenAiCapabilities(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                KoraMlKitGenAiBridge.CapabilitiesSnapshot snap = getMlKitBridge().checkAllCapabilities();
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("baseModelName", snap.getBaseModelName() != null ? snap.getBaseModelName() : JSONObject.NULL);
                ret.put("modelName", snap.getModelName());
                ret.put("tokenLimit", snap.getTokenLimit() != null ? snap.getTokenLimit() : JSONObject.NULL);
                ret.put("supportsSystemPrompt", snap.getSupportsSystemPrompt());
                ret.put("supportsStructuredOutput", snap.getSupportsStructuredOutput());
                ret.put("supportsFunctionCalling", snap.getSupportsFunctionCalling());
                JSArray featuresArr = new JSArray();
                for (KoraMlKitGenAiBridge.FeatureCapability cap : snap.getFeatures()) {
                    JSObject item = new JSObject();
                    item.put("id", cap.getId());
                    item.put("group", cap.getGroup());
                    item.put("label", cap.getLabel());
                    item.put("status", cap.getStatus());
                    item.put("reason", cap.getReason());
                    item.put("errorCode", cap.getErrorCode());
                    item.put("loaded", cap.getLoaded());
                    item.put("engineMode", cap.getEngineMode());
                    featuresArr.put(item);
                }
                ret.put("features", featuresArr);
                call.resolve(ret);
            } catch (Throwable t) {
                call.reject("ML Kit GenAI 기능 확인 실패: " + t.getMessage(), "UNKNOWN");
            }
        });
    }

    @PluginMethod
    public void downloadMlKitGenAiFeature(PluginCall call) {
        final String feature = call.getString("feature", "");
        if (feature == null || feature.trim().isEmpty()) {
            call.reject("다운로드할 기능 ID가 비어 있습니다.", "REQUEST_PROCESSING_ERROR");
            return;
        }
        final String cleanFeature = feature.trim();
        final AtomicBoolean terminalEmitted = new AtomicBoolean(false);
        IO_EXECUTOR.execute(() -> {
            try {
                String finalStatus = getMlKitBridge().downloadFeature(cleanFeature, new KoraMlKitGenAiBridge.DownloadListener() {
                    @Override
                    public void onStarted(long totalBytes) {
                        JSObject ev = new JSObject();
                        ev.put("feature", cleanFeature);
                        ev.put("status", "downloading");
                        ev.put("downloadedBytes", 0);
                        ev.put("totalBytes", totalBytes);
                        ev.put("percent", totalBytes > 0L ? 0 : -1);
                        notifyListeners("mlKitDownload", ev);
                    }

                    @Override
                    public void onProgress(long downloadedBytes, long totalBytes, int percent) {
                        JSObject ev = new JSObject();
                        ev.put("feature", cleanFeature);
                        ev.put("status", "downloading");
                        ev.put("downloadedBytes", downloadedBytes);
                        ev.put("totalBytes", totalBytes);
                        ev.put("percent", percent);
                        notifyListeners("mlKitDownload", ev);
                    }

                    @Override
                    public void onCompleted() {
                        terminalEmitted.set(true);
                        JSObject ev = new JSObject();
                        ev.put("feature", cleanFeature);
                        ev.put("status", "available");
                        ev.put("percent", 100);
                        notifyListeners("mlKitDownload", ev);
                    }

                    @Override
                    public void onFailed(String errorCode, String message) {
                        terminalEmitted.set(true);
                        JSObject ev = new JSObject();
                        ev.put("feature", cleanFeature);
                        ev.put("status", "error");
                        ev.put("errorCode", errorCode);
                        ev.put("message", message);
                        notifyListeners("mlKitDownload", ev);
                    }
                });
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("feature", cleanFeature);
                ret.put("status", finalStatus);
                call.resolve(ret);
            } catch (KoraMlKitGenAiBridge.BridgeException e) {
                if (terminalEmitted.compareAndSet(false, true)) {
                    JSObject ev = new JSObject();
                    ev.put("feature", cleanFeature);
                    ev.put("status", "error");
                    ev.put("errorCode", e.getErrorCode());
                    ev.put("message", e.getMessage());
                    notifyListeners("mlKitDownload", ev);
                }
                call.reject(e.getMessage(), e.getErrorCode());
            } catch (Throwable t) {
                KoraMlKitGenAiBridge.BridgeException mapped = getMlKitBridge().mapAnyException(t, "ML Kit 기능 다운로드 실패");
                if (terminalEmitted.compareAndSet(false, true)) {
                    JSObject ev = new JSObject();
                    ev.put("feature", cleanFeature);
                    ev.put("status", "error");
                    ev.put("errorCode", mapped.getErrorCode());
                    ev.put("message", mapped.getMessage());
                    notifyListeners("mlKitDownload", ev);
                }
                call.reject(mapped.getMessage(), mapped.getErrorCode());
            }
        });
    }

    @PluginMethod
    public void cancelMlKitGenAiDownload(PluginCall call) {
        final String feature = call.getString("feature", "");
        final String cleanFeature = feature != null ? feature.trim() : "";
        IO_EXECUTOR.execute(() -> {
            boolean cancelled = !cleanFeature.isEmpty() && getMlKitBridge().cancelFeatureDownload(cleanFeature);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("cancelled", cancelled);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void releaseMlKitGenAiFeature(PluginCall call) {
        final String feature = call.getString("feature", "all");
        IO_EXECUTOR.execute(() -> {
            List<String> released = getMlKitBridge().releaseFeature(feature);
            if (!released.isEmpty()) {
                System.gc();
            }
            JSArray arr = new JSArray();
            for (String r : released) arr.put(r);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("released", arr);
            call.resolve(ret);
        });
    }

    private static final String PREFS_MLKIT_FEATURE_SLOTS = "kora_mlkit_feature_slots";

    @PluginMethod
    public void setMlKitFeatureModelSlot(PluginCall call) {
        final String feature = call.getString("feature", "").trim();
        if (feature.isEmpty()) {
            call.reject("기능 슬롯 ID가 필요합니다.");
            return;
        }
        final String path = call.getString("path", "").trim();
        final String name = call.getString("name", "").trim();
        final long sizeBytes = Math.max(0L, (long) safeDouble(call, "sizeBytes", 0.0));
        IO_EXECUTOR.execute(() -> {
            try {
                SharedPreferences prefs = getContext().getSharedPreferences(PREFS_MLKIT_FEATURE_SLOTS, Context.MODE_PRIVATE);
                JSONObject map = new JSONObject(prefs.getString("slots_json", "{}"));
                if (path.isEmpty()) {
                    map.remove(feature);
                } else {
                    JSONObject entry = new JSONObject();
                    entry.put("path", path);
                    entry.put("name", !name.isEmpty() ? name : new File(path).getName());
                    entry.put("sizeBytes", sizeBytes);
                    entry.put("registeredAt", System.currentTimeMillis());
                    map.put(feature, entry);
                }
                prefs.edit().putString("slots_json", map.toString()).apply();
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("기능 모델 슬롯 저장 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void getMlKitFeatureModelSlots(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                SharedPreferences prefs = getContext().getSharedPreferences(PREFS_MLKIT_FEATURE_SLOTS, Context.MODE_PRIVATE);
                JSObject slots = new JSObject(prefs.getString("slots_json", "{}"));
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("slots", slots);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("기능 모델 슬롯 조회 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void runMlKitAgentTurn(PluginCall call) {
        final String sessionId = call.getString("sessionId", "kora-agent-default");
        final String systemInstruction = call.getString("systemInstruction", "");
        final String userMessage = call.getString("userMessage", "");
        final JSArray toolsArr = call.getArray("tools");
        final JSArray toolResultsArr = call.getArray("toolResults");
        final String requestId = call.getString("requestId", "");
        final double temperature = Math.max(0.0, Math.min(1.5, safeDouble(call, "temperature", 0.2)));
        final int topK = safeInt(call, "topK", 32);
        final int maxOutputTokens = safeInt(call, "maxOutputTokens", 1024);

        IO_EXECUTOR.execute(() -> {
            try {
                KoraMlKitGenAiBridge.AgentTurnResult res = getMlKitBridge().runAgentTurn(
                    sessionId,
                    systemInstruction,
                    userMessage,
                    toolsArr,
                    toolResultsArr,
                    temperature,
                    topK,
                    maxOutputTokens,
                    new KoraMlKitGenAiBridge.AgentListener() {
                        @Override
                        public void onDelta(String delta) {
                            if (requestId == null || requestId.isEmpty()) return;
                            JSObject ev = new JSObject();
                            ev.put("requestId", requestId);
                            ev.put("type", "delta");
                            ev.put("delta", delta);
                            notifyListeners("mlKitAgentEvent", ev);
                        }

                        @Override
                        public void onToolCall(String name, String argsJson) {
                            if (requestId == null || requestId.isEmpty()) return;
                            JSObject ev = new JSObject();
                            ev.put("requestId", requestId);
                            ev.put("type", "tool_call");
                            ev.put("name", name);
                            ev.put("argsJson", argsJson);
                            notifyListeners("mlKitAgentEvent", ev);
                        }

                        @Override
                        public void onToolResponse(String name, String responseJson) {
                            if (requestId == null || requestId.isEmpty()) return;
                            JSObject ev = new JSObject();
                            ev.put("requestId", requestId);
                            ev.put("type", "tool_response");
                            ev.put("name", name);
                            ev.put("responseJson", responseJson);
                            notifyListeners("mlKitAgentEvent", ev);
                        }
                    }
                );
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("text", res.getText());
                ret.put("toolCalls", res.getToolCallsJson());
                ret.put("usedNativeTools", res.getUsedNativeTools());
                ret.put("sessionId", res.getSessionId());
                call.resolve(ret);
            } catch (KoraMlKitGenAiBridge.BridgeException e) {
                call.reject(e.getMessage(), e.getErrorCode());
            } catch (Throwable t) {
                KoraMlKitGenAiBridge.BridgeException mapped = getMlKitBridge().mapAnyException(t, "Agent 실행 오류");
                call.reject(mapped.getMessage(), mapped.getErrorCode());
            }
        });
    }

    @PluginMethod
    public void resetMlKitAgentSession(PluginCall call) {
        final String sessionId = call.getString("sessionId", "");
        IO_EXECUTOR.execute(() -> {
            getMlKitBridge().resetAgentSession(sessionId);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void startMlKitSpeechRecognition(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "microphonePermissionCallback");
            return;
        }
        launchMlKitSpeechRecognitionInternal(call);
    }

    @PermissionCallback
    private void microphonePermissionCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            launchMlKitSpeechRecognitionInternal(call);
        } else {
            call.reject("마이크(RECORD_AUDIO) 권한이 필요합니다.", "PERMISSION_DENIED");
        }
    }

    private void launchMlKitSpeechRecognitionInternal(PluginCall call) {
        final String localeTag = call.getString("locale", "ko-KR");
        final boolean preferAdvanced = safeBool(call, "preferAdvanced", false);
        final String requestId = call.getString("requestId", "");
        IO_EXECUTOR.execute(() -> {
            try {
                getMlKitBridge().startSpeechRecognition(localeTag, preferAdvanced, new KoraMlKitGenAiBridge.SpeechListener() {
                    @Override
                    public void onPartial(String text) {
                        JSObject ev = new JSObject();
                        ev.put("requestId", requestId);
                        ev.put("type", "partial");
                        ev.put("text", text);
                        notifyListeners("mlKitSpeechEvent", ev);
                    }

                    @Override
                    public void onFinal(String text) {
                        JSObject ev = new JSObject();
                        ev.put("requestId", requestId);
                        ev.put("type", "final");
                        ev.put("text", text);
                        notifyListeners("mlKitSpeechEvent", ev);
                    }

                    @Override
                    public void onAudioLevel(int level) {
                        JSObject ev = new JSObject();
                        ev.put("requestId", requestId);
                        ev.put("type", "audio_level");
                        ev.put("level", level);
                        notifyListeners("mlKitSpeechEvent", ev);
                    }

                    @Override
                    public void onCompleted() {
                        JSObject ev = new JSObject();
                        ev.put("requestId", requestId);
                        ev.put("type", "completed");
                        notifyListeners("mlKitSpeechEvent", ev);
                    }

                    @Override
                    public void onError(String errorCode, String message) {
                        JSObject ev = new JSObject();
                        ev.put("requestId", requestId);
                        ev.put("type", "error");
                        ev.put("errorCode", errorCode);
                        ev.put("message", message);
                        notifyListeners("mlKitSpeechEvent", ev);
                    }
                });
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (KoraMlKitGenAiBridge.BridgeException e) {
                call.reject(e.getMessage(), e.getErrorCode());
            } catch (Throwable t) {
                KoraMlKitGenAiBridge.BridgeException mapped = getMlKitBridge().mapAnyException(t, "음성 인식 시작 오류");
                call.reject(mapped.getMessage(), mapped.getErrorCode());
            }
        });
    }

    @PluginMethod
    public void stopMlKitSpeechRecognition(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            getMlKitBridge().stopSpeechRecognition();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void startMlKitSpeechTranslation(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "speechTranslationMicrophonePermissionCallback");
            return;
        }
        launchMlKitSpeechTranslationInternal(call);
    }

    @PermissionCallback
    private void speechTranslationMicrophonePermissionCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            launchMlKitSpeechTranslationInternal(call);
        } else {
            call.reject("마이크(RECORD_AUDIO) 권한이 필요합니다.", "PERMISSION_DENIED");
        }
    }

    private void launchMlKitSpeechTranslationInternal(PluginCall call) {
        final String sourceLocale = call.getString("sourceLocale", "ko-KR");
        final String targetLocale = call.getString("targetLocale", "en-US");
        final String requestId = call.getString("requestId", "");
        IO_EXECUTOR.execute(() -> {
            try {
                getMlKitBridge().startSpeechTranslation(sourceLocale, targetLocale, new KoraMlKitGenAiBridge.SpeechTranslationListener() {
                    @Override
                    public void onText(String translatedText, String localeTag) {
                        JSObject ev = new JSObject();
                        ev.put("requestId", requestId);
                        ev.put("type", "text");
                        ev.put("text", translatedText);
                        ev.put("locale", localeTag);
                        notifyListeners("mlKitSpeechTranslationEvent", ev);
                    }

                    @Override
                    public void onAudio(String audioBase64, String localeTag) {
                        JSObject ev = new JSObject();
                        ev.put("requestId", requestId);
                        ev.put("type", "audio");
                        ev.put("audioBase64", audioBase64);
                        ev.put("locale", localeTag);
                        notifyListeners("mlKitSpeechTranslationEvent", ev);
                    }

                    @Override
                    public void onCompleted() {
                        JSObject ev = new JSObject();
                        ev.put("requestId", requestId);
                        ev.put("type", "completed");
                        notifyListeners("mlKitSpeechTranslationEvent", ev);
                    }

                    @Override
                    public void onError(String errorCode, String message) {
                        JSObject ev = new JSObject();
                        ev.put("requestId", requestId);
                        ev.put("type", "error");
                        ev.put("errorCode", errorCode);
                        ev.put("message", message);
                        notifyListeners("mlKitSpeechTranslationEvent", ev);
                    }
                });
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (KoraMlKitGenAiBridge.BridgeException e) {
                call.reject(e.getMessage(), e.getErrorCode());
            } catch (Throwable t) {
                KoraMlKitGenAiBridge.BridgeException mapped = getMlKitBridge().mapAnyException(t, "실시간 음성 번역 시작 오류");
                call.reject(mapped.getMessage(), mapped.getErrorCode());
            }
        });
    }

    @PluginMethod
    public void stopMlKitSpeechTranslation(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            getMlKitBridge().stopSpeechTranslation();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void listMlKitTtsVoices(PluginCall call) {
        final String localeTag = call.getString("locale", "ko-KR");
        IO_EXECUTOR.execute(() -> {
            try {
                List<KoraMlKitGenAiBridge.TtsVoiceDescriptor> voices = getMlKitBridge().listTtsVoices(localeTag);
                JSArray arr = new JSArray();
                for (KoraMlKitGenAiBridge.TtsVoiceDescriptor v : voices) {
                    JSObject item = new JSObject();
                    item.put("voiceId", v.getVoiceId());
                    item.put("displayName", v.getDisplayName());
                    item.put("locale", v.getLocale());
                    item.put("gender", v.getGender());
                    item.put("quality", v.getQuality());
                    item.put("status", v.getStatus());
                    arr.put(item);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("locale", localeTag);
                ret.put("voices", arr);
                call.resolve(ret);
            } catch (KoraMlKitGenAiBridge.BridgeException e) {
                call.reject(e.getMessage(), e.getErrorCode());
            } catch (Throwable t) {
                KoraMlKitGenAiBridge.BridgeException mapped = getMlKitBridge().mapAnyException(t, "TTS 음성 목록 조회 오류");
                call.reject(mapped.getMessage(), mapped.getErrorCode());
            }
        });
    }

    @PluginMethod
    public void synthesizeMlKitTts(PluginCall call) {
        final String text = call.getString("text", "");
        final String localeTag = call.getString("locale", "ko-KR");
        final String voiceName = call.getString("voiceName", "");
        final float speechRate = (float) safeDouble(call, "speechRate", 1.0);
        final float pitch = (float) safeDouble(call, "pitch", 1.0);
        final String requestId = call.getString("requestId", "");
        IO_EXECUTOR.execute(() -> {
            try {
                String usedVoice = getMlKitBridge().synthesizeTts(text, localeTag, voiceName, speechRate, pitch, new KoraMlKitGenAiBridge.TtsListener() {
                    @Override
                    public void onStatus(String status) {
                        JSObject ev = new JSObject();
                        ev.put("requestId", requestId);
                        ev.put("type", "status");
                        ev.put("status", status);
                        notifyListeners("mlKitTtsEvent", ev);
                    }

                    @Override
                    public void onRange(int start, int end, int frame) {
                        JSObject ev = new JSObject();
                        ev.put("requestId", requestId);
                        ev.put("type", "range");
                        ev.put("start", start);
                        ev.put("end", end);
                        ev.put("frame", frame);
                        notifyListeners("mlKitTtsEvent", ev);
                    }

                    @Override
                    public void onError(String errorCode, String message) {
                        JSObject ev = new JSObject();
                        ev.put("requestId", requestId);
                        ev.put("type", "error");
                        ev.put("errorCode", errorCode);
                        ev.put("message", message);
                        notifyListeners("mlKitTtsEvent", ev);
                    }
                });
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("voiceName", usedVoice);
                call.resolve(ret);
            } catch (KoraMlKitGenAiBridge.BridgeException e) {
                call.reject(e.getMessage(), e.getErrorCode());
            } catch (Throwable t) {
                KoraMlKitGenAiBridge.BridgeException mapped = getMlKitBridge().mapAnyException(t, "TTS 음성 합성 오류");
                call.reject(mapped.getMessage(), mapped.getErrorCode());
            }
        });
    }

    @PluginMethod
    public void stopMlKitTts(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            getMlKitBridge().stopTts();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void describeImageWithMlKit(PluginCall call) {
        final String imageInput = call.getString("image", call.getString("imageUri", call.getString("imageDataUrl", "")));
        IO_EXECUTOR.execute(() -> {
            try {
                String description = getMlKitBridge().describeImage(imageInput != null ? imageInput : "");
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("description", description);
                call.resolve(ret);
            } catch (KoraMlKitGenAiBridge.BridgeException e) {
                call.reject(e.getMessage(), e.getErrorCode());
            } catch (Throwable t) {
                KoraMlKitGenAiBridge.BridgeException mapped = getMlKitBridge().mapAnyException(t, "이미지 설명 오류");
                call.reject(mapped.getMessage(), mapped.getErrorCode());
            }
        });
    }

    @PluginMethod
    public void summarizeWithMlKit(PluginCall call) {
        final String text = call.getString("text", "");
        final String inputType = call.getString("inputType", "conversation");
        final String outputType = call.getString("outputType", "three_bullets");
        final String language = call.getString("language", "ko");
        IO_EXECUTOR.execute(() -> {
            try {
                String summary = getMlKitBridge().summarizeText(text, inputType, outputType, language);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("summary", summary);
                call.resolve(ret);
            } catch (KoraMlKitGenAiBridge.BridgeException e) {
                call.reject(e.getMessage(), e.getErrorCode());
            } catch (Throwable t) {
                KoraMlKitGenAiBridge.BridgeException mapped = getMlKitBridge().mapAnyException(t, "요약 오류");
                call.reject(mapped.getMessage(), mapped.getErrorCode());
            }
        });
    }

    @PluginMethod
    public void proofreadWithMlKit(PluginCall call) {
        final String text = call.getString("text", "");
        final String inputType = call.getString("inputType", "keyboard");
        final String language = call.getString("language", "ko");
        IO_EXECUTOR.execute(() -> {
            try {
                List<String> suggestions = getMlKitBridge().proofreadText(text, inputType, language);
                JSArray arr = new JSArray();
                for (String s : suggestions) arr.put(s);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("text", suggestions.isEmpty() ? text : suggestions.get(0));
                ret.put("suggestions", arr);
                call.resolve(ret);
            } catch (KoraMlKitGenAiBridge.BridgeException e) {
                call.reject(e.getMessage(), e.getErrorCode());
            } catch (Throwable t) {
                KoraMlKitGenAiBridge.BridgeException mapped = getMlKitBridge().mapAnyException(t, "문장 교정 오류");
                call.reject(mapped.getMessage(), mapped.getErrorCode());
            }
        });
    }

    @PluginMethod
    public void rewriteWithMlKit(PluginCall call) {
        final String text = call.getString("text", "");
        final String tone = call.getString("tone", "rephrase");
        final String language = call.getString("language", "ko");
        IO_EXECUTOR.execute(() -> {
            try {
                List<String> suggestions = getMlKitBridge().rewriteText(text, tone, language);
                JSArray arr = new JSArray();
                for (String s : suggestions) arr.put(s);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("text", suggestions.isEmpty() ? text : suggestions.get(0));
                ret.put("suggestions", arr);
                call.resolve(ret);
            } catch (KoraMlKitGenAiBridge.BridgeException e) {
                call.reject(e.getMessage(), e.getErrorCode());
            } catch (Throwable t) {
                KoraMlKitGenAiBridge.BridgeException mapped = getMlKitBridge().mapAnyException(t, "다시 작성 오류");
                call.reject(mapped.getMessage(), mapped.getErrorCode());
            }
        });
    }

    @PluginMethod
    public void embedWithMlKit(PluginCall call) {
        final String text = call.getString("text", "");
        final String imageInput = call.getString("image", "");
        final String taskType = call.getString("taskType", "retrieval_query");
        final String documentTitle = call.getString("documentTitle", "");
        IO_EXECUTOR.execute(() -> {
            try {
                KoraMlKitGenAiBridge.EmbeddingOutput out = getMlKitBridge().generateEmbedding(
                    text,
                    imageInput,
                    taskType,
                    documentTitle
                );
                JSArray vecArr = new JSArray();
                float[] vec = out.getVector();
                for (float v : vec) {
                    vecArr.put((double) v);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("vector", vecArr);
                ret.put("dimension", out.getDimension());
                ret.put("modelSignature", out.getModelSignature());
                call.resolve(ret);
            } catch (KoraMlKitGenAiBridge.BridgeException e) {
                call.reject(e.getMessage(), e.getErrorCode());
            } catch (Throwable t) {
                KoraMlKitGenAiBridge.BridgeException mapped = getMlKitBridge().mapAnyException(t, "임베딩 생성 오류");
                call.reject(mapped.getMessage(), mapped.getErrorCode());
            }
        });
    }

    @PluginMethod
    public void clearAppCache(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            long freed = 0L;
            try {
                boolean llamaAlive = llamaProcess != null && llamaProcess.isAlive();
                File internalCache = getContext().getCacheDir();
                if (internalCache != null && internalCache.exists()) {
                    freed += deleteCacheDirContentsSafe(internalCache, llamaAlive);
                }
                File extCache = getContext().getExternalCacheDir();
                if (extCache != null && extCache.exists()) {
                    freed += deleteDirContents(extCache);
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    File codeCache = getContext().getCodeCacheDir();
                    if (codeCache != null && codeCache.exists()) {
                        freed += deleteDirContents(codeCache);
                    }
                }
                // Clear ONLY WebView HTTP disk cache on UI thread (never touches IndexedDB, LocalStorage, OPFS, databases, files, or shared_prefs)
                Activity act = getActivity();
                if (act != null && getBridge() != null && getBridge().getWebView() != null) {
                    act.runOnUiThread(() -> {
                        try {
                            getBridge().getWebView().clearCache(true);
                        } catch (Throwable ignored) {
                            // Ignore
                        }
                    });
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("freedBytes", freed);
                ret.put("freedMB", Math.round((freed / (1024.0 * 1024.0)) * 100.0) / 100.0);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("캐시 삭제 중 오류: " + e.getMessage());
            }
        });
    }

    private long deleteCacheDirContentsSafe(File dir, boolean keepLlamaTemplate) {
        long freed = 0L;
        if (dir == null || !dir.exists()) return 0L;
        File[] children = dir.listFiles();
        if (children == null) return 0L;
        for (File child : children) {
            if (keepLlamaTemplate && "kora_custom_template.jinja".equals(child.getName())) {
                continue;
            }
            if (child.isDirectory()) {
                freed += deleteCacheDirContentsSafe(child, keepLlamaTemplate);
                child.delete();
            } else {
                long len = child.length();
                if (child.delete()) {
                    freed += len;
                }
            }
        }
        return freed;
    }

    private long deleteDirContents(File dir) {
        long freed = 0L;
        if (dir == null || !dir.exists()) return 0L;
        File[] children = dir.listFiles();
        if (children == null) return 0L;
        for (File child : children) {
            if (child.isDirectory()) {
                freed += deleteDirContents(child);
                child.delete();
            } else {
                long len = child.length();
                if (child.delete()) {
                    freed += len;
                }
            }
        }
        return freed;
    }

    @PluginMethod
    public void getInstalledAppVersion(PluginCall call) {
        FILE_SAVE_EXECUTOR.execute(() -> {
            try {
                Context ctx = getContext();
                PackageManager pm = ctx.getPackageManager();
                PackageInfo pkg = pm.getPackageInfo(ctx.getPackageName(), 0);
                long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? pkg.getLongVersionCode()
                    : pkg.versionCode;
                String versionName = pkg.versionName != null ? pkg.versionName : "1.0.0";

                File webOtaDir = new File(ctx.getFilesDir(), "kora_web_ota");
                File webOtaIndex = new File(webOtaDir, "index.html");
                File webOtaMeta = new File(webOtaDir, "kora-components.json");
                boolean hasWebOta = webOtaDir.isDirectory() && webOtaIndex.isFile();
                String webSha = "";
                String webShortSha = "";
                String webBuiltAt = "";
                if (hasWebOta && webOtaMeta.isFile()) {
                    try {
                        JSONObject obj = new JSONObject(readFileUtf8(webOtaMeta));
                        JSONObject wb = obj.optJSONObject("webBundle");
                        if (wb != null) {
                            webSha = wb.optString("sha", "");
                            webShortSha = wb.optString("shortSha", webSha.length() >= 7 ? webSha.substring(0, 7) : webSha);
                            webBuiltAt = wb.optString("builtAt", obj.optString("builtAt", ""));
                        } else {
                            webSha = obj.optString("sha", "");
                            webShortSha = obj.optString("shortSha", webSha.length() >= 7 ? webSha.substring(0, 7) : webSha);
                            webBuiltAt = obj.optString("builtAt", "");
                        }
                    } catch (Exception ignored) {
                        // Ignore malformed meta
                    }
                }

                File risuOtaDir = new File(ctx.getFilesDir(), "risu_ota");
                File risuOtaIndex = new File(risuOtaDir, "index.html");
                File risuOtaMeta = new File(risuOtaDir, "kora-risu-meta.json");
                boolean hasRisuOta = risuOtaDir.isDirectory() && risuOtaIndex.isFile();
                String risuSha = "";
                String risuShortSha = "";
                if (hasRisuOta && risuOtaMeta.isFile()) {
                    try {
                        JSONObject obj = new JSONObject(readFileUtf8(risuOtaMeta));
                        risuSha = obj.optString("sha", "");
                        risuShortSha = obj.optString("shortSha", risuSha.length() >= 7 ? risuSha.substring(0, 7) : risuSha);
                    } catch (Exception ignored) {
                        // Ignore
                    }
                }

                JSObject ret = new JSObject();
                ret.put("versionName", versionName);
                ret.put("versionCode", versionCode);
                ret.put("hasWebOtaOverride", hasWebOta);
                ret.put("webOtaSha", webSha);
                ret.put("webOtaShortSha", webShortSha);
                ret.put("webOtaBuiltAt", webBuiltAt);
                ret.put("hasRisuOtaOverride", hasRisuOta);
                ret.put("risuOtaSha", risuSha);
                ret.put("risuOtaShortSha", risuShortSha);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("앱 버전 조회 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void getComponentUpdateProgress(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("active", updateActive);
        ret.put("stage", updateStage);
        ret.put("component", updateComponent);
        ret.put("percent", updatePercent);
        ret.put("downloadedBytes", updateDownloadedBytes);
        ret.put("totalBytes", updateTotalBytes);
        ret.put("message", updateMessage);
        call.resolve(ret);
    }

    private static boolean isTrustedHttpsOtaUrl(String rawUrl) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim();
        if (!trimmed.startsWith("https://")) return false;
        try {
            URL u = new URL(trimmed);
            if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
            String host = u.getHost() != null ? u.getHost().toLowerCase(Locale.ROOT).replaceAll("\\.+$", "") : "";
            return "github.com".equals(host)
                || "api.github.com".equals(host)
                || host.endsWith(".githubusercontent.com");
        } catch (Throwable ignored) {
            return false;
        }
    }

    @PluginMethod
    public void installWebOtaFromUrl(PluginCall call) {
        final String manifestUrl = call.getString("manifestUrl", "").trim();
        final String currentSha = call.getString("currentSha", "").trim();
        final boolean force = safeBool(call, "force", false);

        if (!isTrustedHttpsOtaUrl(manifestUrl)) {
            call.reject("보안상 신뢰된 HTTPS 매니페스트 주소만 지원합니다.");
            return;
        }

        if (!updateInProgress.compareAndSet(false, true)) {
            call.reject("이미 다른 업데이트 작업이 진행 중입니다.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            KoraKeepAliveService.acquireTask(getContext(), "ota_web_download");
            File zipTemp = null;
            File stagingDir = new File(getContext().getFilesDir(), "kora_web_ota_staging");
            File targetDir = new File(getContext().getFilesDir(), "kora_web_ota");
            File backupDir = new File(getContext().getFilesDir(), "kora_web_ota_prev");

            updateActive = true;
            updateStage = "downloading";
            updateComponent = "Kora Studio 웹 코어";
            updatePercent = 0;
            updateDownloadedBytes = 0L;
            updateTotalBytes = 0L;
            updateMessage = "최신 웹 코어 매니페스트 확인 중...";

            try {
                String manifestJson = downloadTextWithRedirects(manifestUrl, 20000, true);
                JSONObject manifest = new JSONObject(manifestJson);
                JSONObject wb = manifest.optJSONObject("webBundle");
                String remoteSha = wb != null ? wb.optString("sha", "").trim() : manifest.optString("sha", "").trim();
                String shortSha = wb != null
                    ? wb.optString("shortSha", remoteSha.length() >= 7 ? remoteSha.substring(0, 7) : remoteSha)
                    : manifest.optString("shortSha", remoteSha.length() >= 7 ? remoteSha.substring(0, 7) : remoteSha);
                String builtAt = wb != null
                    ? wb.optString("builtAt", manifest.optString("builtAt", ""))
                    : manifest.optString("builtAt", "");
                String bundleUrl = wb != null
                    ? wb.optString("bundleUrl", "").trim()
                    : manifest.optString("bundleUrl", "").trim();
                String rawExpectedBundleSha256 = wb != null
                    ? wb.optString("sha256", "")
                    : manifest.optString("sha256", "");
                String expectedBundleSha256 = normalizeAndValidateOptionalSha256(rawExpectedBundleSha256);

                if (bundleUrl.isEmpty()) {
                    int slash = manifestUrl.lastIndexOf('/');
                    if (slash > 0) {
                        bundleUrl = manifestUrl.substring(0, slash + 1) + "kora-web-bundle.zip";
                    }
                }
                if (bundleUrl.isEmpty() || !isTrustedHttpsOtaUrl(bundleUrl)) {
                    call.reject("신뢰된 HTTPS 웹 번들 경로가 아닙니다.");
                    return;
                }

                if (!force && !remoteSha.isEmpty() && !currentSha.isEmpty() && remoteSha.equalsIgnoreCase(currentSha)) {
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("updated", false);
                    ret.put("upToDate", true);
                    ret.put("sha", remoteSha);
                    ret.put("shortSha", shortSha);
                    ret.put("builtAt", builtAt);
                    ret.put("message", "이미 최신 코라 웹 코어 버전입니다.");
                    call.resolve(ret);
                    return;
                }

                updateMessage = "웹 코어 OTA 번들 다운로드 중...";
                zipTemp = new File(getContext().getCacheDir(), "kora-web-ota-" + System.currentTimeMillis() + ".zip");
                downloadFileWithProgress(bundleUrl, zipTemp, 120000, true);
                if (!expectedBundleSha256.isEmpty()) {
                    String actualHash = sha256HexFile(zipTemp, 512L * 1024L * 1024L);
                    if (!expectedBundleSha256.equalsIgnoreCase(actualHash)) {
                        throw new IOException("웹 코어 OTA 번들의 SHA-256 무결성 검증에 실패했습니다.");
                    }
                }

                updateStage = "extracting";
                updateMessage = "웹 코어 압축 해제 및 무결성 검증 중...";
                deleteDirRecursive(stagingDir);
                if (!stagingDir.mkdirs()) {
                    throw new IOException("임시 웹 업데이트 폴더를 생성할 수 없습니다.");
                }
                unzipSafely(zipTemp, stagingDir);

                File stagedIndex = new File(stagingDir, "index.html");
                if (!stagedIndex.isFile()) {
                    throw new IOException("다운로드된 웹 번들에 index.html이 없습니다.");
                }

                File stagedMeta = new File(stagingDir, "kora-components.json");
                try (FileOutputStream fos = new FileOutputStream(stagedMeta)) {
                    fos.write(manifest.toString(2).getBytes(StandardCharsets.UTF_8));
                }

                // Stamp the current APK install metadata so a future APK upgrade automatically invalidates older Web OTA files
                try {
                    Context stampCtx = getContext();
                    PackageInfo stampPkg = stampCtx.getPackageManager().getPackageInfo(stampCtx.getPackageName(), 0);
                    long stampVc = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                        ? stampPkg.getLongVersionCode()
                        : stampPkg.versionCode;
                    String apkStamp = stampVc + ":" + stampPkg.lastUpdateTime;
                    File stagedStamp = new File(stagingDir, ".apk_stamp");
                    try (FileOutputStream fos = new FileOutputStream(stagedStamp)) {
                        fos.write(apkStamp.getBytes(StandardCharsets.UTF_8));
                    }
                } catch (Exception ignored) {
                    // Best-effort APK stamp
                }

                deleteDirRecursive(backupDir);
                if (targetDir.exists()) {
                    if (!targetDir.renameTo(backupDir)) {
                        deleteDirRecursive(targetDir);
                    }
                }
                if (!stagingDir.renameTo(targetDir)) {
                    if (backupDir.exists()) {
                        backupDir.renameTo(targetDir);
                    }
                    throw new IOException("웹 OTA 폴더 교체에 실패했습니다.");
                }
                deleteDirRecursive(backupDir);

                Activity act = getActivity();
                if (act != null && getBridge() != null && getBridge().getWebView() != null) {
                    act.runOnUiThread(() -> {
                        try {
                            getBridge().getWebView().clearCache(true);
                        } catch (Throwable ignored) {
                            // Ignore
                        }
                    });
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("updated", true);
                ret.put("upToDate", false);
                ret.put("sha", remoteSha);
                ret.put("shortSha", shortSha);
                ret.put("builtAt", builtAt);
                ret.put("message", "Kora Studio 웹 코어(" + shortSha + ")를 적용했습니다.");
                call.resolve(ret);
            } catch (Exception e) {
                deleteDirRecursive(stagingDir);
                call.reject("웹 OTA 업데이트 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            } finally {
                if (zipTemp != null && zipTemp.exists()) {
                    zipTemp.delete();
                }
                updateActive = false;
                updateStage = "idle";
                updateInProgress.set(false);
                KoraKeepAliveService.releaseTask("ota_web_download");
            }
        });
    }

    @PluginMethod
    public void resetWebOta(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                File targetDir = new File(getContext().getFilesDir(), "kora_web_ota");
                deleteDirRecursive(targetDir);
                Activity act = getActivity();
                if (act != null && getBridge() != null && getBridge().getWebView() != null) {
                    act.runOnUiThread(() -> {
                        try {
                            getBridge().getWebView().clearCache(true);
                        } catch (Throwable ignored) {
                            // Ignore
                        }
                    });
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("웹 OTA 초기화 실패: " + e.getMessage());
            }
        });
    }

    private static String normalizeAndValidateOptionalSha256(String raw) throws IOException {
        if (raw == null) return "";
        String s = raw.trim().toLowerCase(Locale.ROOT);
        if (s.isEmpty()) return "";
        if (s.startsWith("sha256:")) {
            s = s.substring("sha256:".length()).trim();
        }
        if (!s.matches("^[0-9a-f]{64}$")) {
            throw new IOException("유효하지 않은 SHA-256 해시 형식입니다.");
        }
        return s;
    }

    @PluginMethod
    public void downloadAndInstallApkUpdate(PluginCall call) {
        final String apkUrl = call.getString("apkUrl", "").trim();
        final String rawSha256 = call.getString("sha256", "");
        final String fileName = call.getString("fileName", "KoraStudio-update.apk").trim();
        final String componentLabel = call.getString("componentName", "통합 네이티브 APK").trim();
        if (!isTrustedHttpsOtaUrl(apkUrl)) {
            call.reject("보안상 신뢰된 HTTPS APK 다운로드 주소만 지원합니다.");
            return;
        }
        final String expectedSha256;
        try {
            expectedSha256 = normalizeAndValidateOptionalSha256(rawSha256);
        } catch (IOException hashErr) {
            call.reject(hashErr.getMessage());
            return;
        }

        if (!updateInProgress.compareAndSet(false, true)) {
            call.reject("이미 다른 업데이트 작업이 진행 중입니다.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            KoraKeepAliveService.acquireTask(getContext(), "ota_apk_download");
            updateActive = true;
            updateStage = "downloading";
            updateComponent = componentLabel.isEmpty() ? "통합 네이티브 APK" : componentLabel;
            updatePercent = 0;
            updateDownloadedBytes = 0L;
            updateTotalBytes = 0L;
            updateMessage = updateComponent + " 다운로드 중...";
            try {
                Context ctx = getContext();
                File updatesDir = new File(ctx.getCacheDir(), "updates");
                if (!updatesDir.exists()) updatesDir.mkdirs();
                String safeName = fileName.replaceAll("[^a-zA-Z0-9._-]", "_");
                if (!safeName.endsWith(".apk")) safeName = safeName + ".apk";
                File apkFile = new File(updatesDir, safeName);

                downloadFileWithProgress(apkUrl, apkFile, 600000, true);
                if (!apkFile.isFile() || apkFile.length() < 1024 * 1024) {
                    throw new IOException("다운로드된 APK 파일이 손상되었거나 크기가 너무 작습니다.");
                }
                if (!expectedSha256.isEmpty()) {
                    String actualHash = sha256HexFile(apkFile, 1024L * 1024L * 1024L);
                    if (!expectedSha256.equalsIgnoreCase(actualHash)) {
                        apkFile.delete();
                        throw new IOException("다운로드된 APK의 SHA-256 무결성 검증에 실패했습니다.");
                    }
                }

                updateStage = "installing";
                updatePercent = 100;
                updateMessage = "안드로이드 설치 화면 실행 중...";

                Activity act = getActivity();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
                    if (act != null) {
                        act.runOnUiThread(() -> {
                            try {
                                Intent permIntent = new Intent(
                                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:" + ctx.getPackageName())
                                );
                                act.startActivity(permIntent);
                            } catch (Throwable ignored) {
                                // Ignore
                            }
                        });
                    }
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("needsInstallPermission", true);
                    ret.put("apkPath", apkFile.getAbsolutePath());
                    call.resolve(ret);
                    return;
                }

                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    apkFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);

                if (act != null) {
                    act.runOnUiThread(() -> {
                        try {
                            act.startActivity(installIntent);
                            JSObject ret = new JSObject();
                            ret.put("ok", true);
                            ret.put("needsInstallPermission", false);
                            ret.put("apkPath", apkFile.getAbsolutePath());
                            call.resolve(ret);
                        } catch (Throwable t) {
                            call.reject("APK 설치 창 실행 실패: " + t.getMessage());
                        }
                    });
                } else {
                    try {
                        ctx.startActivity(installIntent);
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        ret.put("needsInstallPermission", false);
                        ret.put("apkPath", apkFile.getAbsolutePath());
                        call.resolve(ret);
                    } catch (Throwable t) {
                        call.reject("APK 설치 창 실행 실패: " + t.getMessage());
                    }
                }
            } catch (Exception e) {
                call.reject("APK 업데이트 다운로드 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            } finally {
                updateActive = false;
                updateStage = "idle";
                updateInProgress.set(false);
                KoraKeepAliveService.releaseTask("ota_apk_download");
            }
        });
    }

    private void downloadFileWithProgress(String urlStr, File destFile, int timeoutMs) throws IOException {
        downloadFileWithProgress(urlStr, destFile, timeoutMs, false);
    }

    private void downloadFileWithProgress(String urlStr, File destFile, int timeoutMs, boolean requireHttps) throws IOException {
        HttpURLConnection conn = openHttpWithRedirects(urlStr, timeoutMs, requireHttps);
        try {
            long total = conn.getContentLengthLong();
            updateTotalBytes = Math.max(0L, total);
            updateDownloadedBytes = 0L;
            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 OutputStream out = new FileOutputStream(destFile)) {
                byte[] buf = new byte[32768];
                long readSum = 0L;
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                    readSum += n;
                    updateDownloadedBytes = readSum;
                    if (total > 0) {
                        updatePercent = (int) Math.min(99, (readSum * 100L) / total);
                    }
                }
            }
        } finally {
            conn.disconnect();
        }
    }

    @PluginMethod
    public void getRisuOtaStatus(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                File otaDir = new File(getContext().getFilesDir(), "risu_ota");
                File indexFile = new File(otaDir, "index.html");
                File metaFile = new File(otaDir, "kora-risu-meta.json");

                JSObject ret = new JSObject();
                boolean hasOverride = otaDir.isDirectory() && indexFile.isFile();
                ret.put("hasOtaOverride", hasOverride);
                String sha = "";
                String shortSha = "";
                String commitDate = "";
                String commitMessage = "";
                String builtAt = "";

                if (hasOverride && metaFile.isFile()) {
                    String raw = readFileUtf8(metaFile);
                    JSONObject obj = new JSONObject(raw);
                    sha = obj.optString("sha", "");
                    shortSha = obj.optString("shortSha", sha.length() >= 7 ? sha.substring(0, 7) : sha);
                    commitDate = obj.optString("commitDate", "");
                    commitMessage = obj.optString("commitMessage", "");
                    builtAt = obj.optString("builtAt", "");
                }

                ret.put("sha", sha);
                ret.put("shortSha", shortSha);
                ret.put("commitDate", commitDate);
                ret.put("commitMessage", commitMessage);
                ret.put("builtAt", builtAt);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("RisuAI OTA 상태 확인 오류: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void installRisuOtaFromUrl(PluginCall call) {
        final String manifestUrl = call.getString("manifestUrl", "").trim();
        final String currentSha = call.getString("currentSha", "").trim();
        final String currentBuiltAt = call.getString("currentBuiltAt", "").trim();
        final boolean force = safeBool(call, "force", false);

        if (!isTrustedHttpsOtaUrl(manifestUrl)) {
            call.reject("보안상 신뢰된 HTTPS RisuAI 업데이트 매니페스트 URL만 지원합니다.");
            return;
        }
        if (!risuOtaInProgress.compareAndSet(false, true)) {
            call.reject("이미 RisuAI OTA 업데이트가 진행 중입니다.");
            return;
        }

        try {
        IO_EXECUTOR.execute(() -> {
            KoraKeepAliveService.acquireTask(getContext(), "ota_risu_download");
            File zipTemp = null;
            File stagingDir = new File(getContext().getFilesDir(), "risu_ota_staging");
            File targetDir = new File(getContext().getFilesDir(), "risu_ota");
            File backupDir = new File(getContext().getFilesDir(), "risu_ota_prev");

            try {
                String manifestJson = downloadTextWithRedirects(manifestUrl, 20000, true);
                JSONObject manifest = new JSONObject(manifestJson);
                String remoteSha = manifest.optString("sha", "").trim();
                String shortSha = manifest.optString(
                    "shortSha",
                    remoteSha.length() >= 7 ? remoteSha.substring(0, 7) : remoteSha
                );
                String commitDate = manifest.optString("commitDate", "");
                String commitMessage = manifest.optString("commitMessage", "");
                String builtAt = manifest.optString("builtAt", "").trim();
                String bundleUrl = manifest.optString("bundleUrl", "").trim();
                String expectedBundleSha256 = normalizeAndValidateOptionalSha256(manifest.optString("sha256", ""));

                if (bundleUrl.isEmpty()) {
                    // Derive sibling risu-bundle.zip from manifestUrl
                    int slash = manifestUrl.lastIndexOf('/');
                    if (slash > 0) {
                        bundleUrl = manifestUrl.substring(0, slash + 1) + "risu-bundle.zip";
                    }
                }
                if (bundleUrl.isEmpty() || !isTrustedHttpsOtaUrl(bundleUrl)) {
                    call.reject("신뢰된 HTTPS risu-bundle.zip 경로가 아닙니다.");
                    return;
                }

                // Already on latest version? Also check builtAt when available so newly patched bundles for the same upstream SHA apply automatically.
                boolean sameSha = !remoteSha.isEmpty() && !currentSha.isEmpty() && remoteSha.equalsIgnoreCase(currentSha);
                boolean sameBuild = builtAt.isEmpty() || currentBuiltAt.isEmpty() || builtAt.equals(currentBuiltAt);
                if (!force && sameSha && sameBuild) {
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("updated", false);
                    ret.put("upToDate", true);
                    ret.put("sha", remoteSha);
                    ret.put("shortSha", shortSha);
                    ret.put("commitDate", commitDate);
                    ret.put("commitMessage", commitMessage);
                    ret.put("builtAt", builtAt);
                    ret.put("message", "이미 최신 RisuAI 버전입니다.");
                    call.resolve(ret);
                    return;
                }

                // Download zip to cache
                zipTemp = new File(getContext().getCacheDir(), "risu-ota-" + System.currentTimeMillis() + ".zip");
                downloadFileWithRedirects(bundleUrl, zipTemp, 120000, true);
                if (!expectedBundleSha256.isEmpty()) {
                    String actualHash = sha256HexFile(zipTemp, 512L * 1024L * 1024L);
                    if (!expectedBundleSha256.equalsIgnoreCase(actualHash)) {
                        throw new IOException("RisuAI OTA 번들의 SHA-256 무결성 검증에 실패했습니다.");
                    }
                }

                // Clean staging dir and extract zip safely
                deleteDirRecursive(stagingDir);
                if (!stagingDir.mkdirs()) {
                    throw new IOException("임시 업데이트 폴더를 생성할 수 없습니다.");
                }
                unzipSafely(zipTemp, stagingDir);

                File stagedIndex = new File(stagingDir, "index.html");
                if (!stagedIndex.isFile()) {
                    throw new IOException("다운로드된 번들에 index.html이 없습니다.");
                }

                // Write kora-risu-meta.json if not already included in zip
                File stagedMeta = new File(stagingDir, "kora-risu-meta.json");
                if (!stagedMeta.isFile()) {
                    try (FileOutputStream fos = new FileOutputStream(stagedMeta)) {
                        fos.write(manifest.toString(2).getBytes(StandardCharsets.UTF_8));
                    }
                }

                // Atomic-style swap into filesDir/risu_ota
                deleteDirRecursive(backupDir);
                if (targetDir.exists()) {
                    if (!targetDir.renameTo(backupDir)) {
                        deleteDirRecursive(targetDir);
                    }
                }
                if (!stagingDir.renameTo(targetDir)) {
                    if (backupDir.exists()) {
                        backupDir.renameTo(targetDir);
                    }
                    throw new IOException("RisuAI OTA 폴더 교체에 실패했습니다.");
                }
                deleteDirRecursive(backupDir);

                // Clear WebView cache on UI thread so updated assets load immediately
                Activity act = getActivity();
                if (act != null && getBridge() != null && getBridge().getWebView() != null) {
                    act.runOnUiThread(() -> {
                        try {
                            getBridge().getWebView().clearCache(true);
                        } catch (Throwable ignored) {
                            // Ignore
                        }
                    });
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("updated", true);
                ret.put("upToDate", false);
                ret.put("sha", remoteSha);
                ret.put("shortSha", shortSha);
                ret.put("commitDate", commitDate);
                ret.put("commitMessage", commitMessage);
                ret.put("builtAt", builtAt);
                ret.put("message", "RisuAI 최신 버전(" + shortSha + ")을 적용했습니다.");
                call.resolve(ret);
            } catch (Exception e) {
                deleteDirRecursive(stagingDir);
                call.reject("RisuAI OTA 업데이트 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            } finally {
                risuOtaInProgress.set(false);
                if (zipTemp != null && zipTemp.exists()) {
                    zipTemp.delete();
                }
                KoraKeepAliveService.releaseTask("ota_risu_download");
            }
        });
        } catch (Throwable t) {
            risuOtaInProgress.set(false);
            call.reject("RisuAI OTA 실행 예약 실패: " + (t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName()));
        }
    }

    @PluginMethod
    public void resetRisuOta(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                File targetDir = new File(getContext().getFilesDir(), "risu_ota");
                deleteDirRecursive(targetDir);
                Activity act = getActivity();
                if (act != null && getBridge() != null && getBridge().getWebView() != null) {
                    act.runOnUiThread(() -> {
                        try {
                            getBridge().getWebView().clearCache(true);
                        } catch (Throwable ignored) {
                            // Ignore
                        }
                    });
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("OTA 초기화 실패: " + e.getMessage());
            }
        });
    }

    private String readFileUtf8(File file) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
        }
        return out.toString("UTF-8");
    }

    private HttpURLConnection openHttpWithRedirects(String urlStr, int timeoutMs) throws IOException {
        return openHttpWithRedirects(urlStr, timeoutMs, false);
    }

    private HttpURLConnection openHttpWithRedirects(String urlStr, int timeoutMs, boolean requireHttps) throws IOException {
        String current = urlStr;
        for (int hops = 0; hops < 6; hops++) {
            URL parsedCurrent = new URL(current);
            if (requireHttps && !"https".equalsIgnoreCase(parsedCurrent.getProtocol())) {
                throw new IOException("HTTPS가 아닌 리다이렉트가 차단되었습니다: " + parsedCurrent.getProtocol());
            }
            HttpURLConnection conn = (HttpURLConnection) parsedCurrent.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestProperty("User-Agent", "KoraStudio-Android/1.0");
            conn.setRequestProperty("Accept", "*/*");
            int code;
            try {
                code = conn.getResponseCode();
            } catch (IOException ioe) {
                conn.disconnect();
                throw ioe;
            }
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IOException("HTTP " + code + " 리다이렉트 주소 없음");
                }
                URL nextUrl = new URL(parsedCurrent, location);
                if (requireHttps && !"https".equalsIgnoreCase(nextUrl.getProtocol())) {
                    throw new IOException("HTTPS에서 비보안 프로토콜로의 리다이렉트가 차단되었습니다.");
                }
                current = nextUrl.toString();
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new IOException("HTTP " + code);
            }
            return conn;
        }
        throw new IOException("리다이렉트 횟수 초과");
    }

    private String downloadTextWithRedirects(String urlStr, int timeoutMs) throws IOException {
        return downloadTextWithRedirects(urlStr, timeoutMs, false);
    }

    private String downloadTextWithRedirects(String urlStr, int timeoutMs, boolean requireHttps) throws IOException {
        HttpURLConnection conn = openHttpWithRedirects(urlStr, timeoutMs, requireHttps);
        try (InputStream in = new BufferedInputStream(conn.getInputStream())) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            final int maxBytes = 16 * 1024 * 1024;
            while ((n = in.read(buf)) != -1) {
                if (out.size() + n > maxBytes) {
                    throw new IOException("Response exceeds 16MB limit");
                }
                out.write(buf, 0, n);
            }
            return out.toString("UTF-8");
        } finally {
            conn.disconnect();
        }
    }

    private void downloadFileWithRedirects(String urlStr, File destFile, int timeoutMs, boolean requireHttps) throws IOException {
        HttpURLConnection conn = openHttpWithRedirects(urlStr, timeoutMs, requireHttps);
        try (InputStream in = new BufferedInputStream(conn.getInputStream());
             OutputStream out = new FileOutputStream(destFile)) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
        } finally {
            conn.disconnect();
        }
    }

    private void unzipSafely(File zipFile, File destDir) throws IOException {
        RonaArchiveEncoding.unzipSafely(zipFile, destDir);
    }
    private void deleteDirRecursive(File dir) {
        if (dir == null || !dir.exists()) return;
        deleteDirContents(dir);
        dir.delete();
    }

    // ==================== 5b. RONA Modular Vault (`rona_vault/modules/{moduleId}/{version}/`) ====================

    private static String sanitizeVaultModuleSegment(String raw) {
        if (raw == null) return "";
        String cleaned = raw.trim().replaceAll("[^a-zA-Z0-9._+-]", "-").replaceAll("^-+|-+$", "");
        if (cleaned.isEmpty() || ".".equals(cleaned) || "..".equals(cleaned) || cleaned.contains("..")) {
            return "";
        }
        return cleaned.length() > 64 ? cleaned.substring(0, 64) : cleaned;
    }

    private static String readSmallUtf8File(File f, int maxBytes) throws IOException {
        if (f == null || !f.isFile()) return "";
        long len = f.length();
        if (len <= 0L || len > maxBytes) return "";
        byte[] buf = new byte[8192];
        try (FileInputStream fis = new FileInputStream(f);
             ByteArrayOutputStream baos = new ByteArrayOutputStream((int) Math.min(len, 65536L))) {
            int n;
            int total = 0;
            while ((n = fis.read(buf)) != -1) {
                total += n;
                if (total > maxBytes) return "";
                baos.write(buf, 0, n);
            }
            return new String(baos.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static long readModuleVersionInstalledAt(File verDir) {
        if (verDir == null || !verDir.isDirectory()) return 0L;
        File stamp = new File(verDir, ".installed_at");
        if (stamp.isFile()) {
            try {
                String txt = readSmallUtf8File(stamp, 128).trim();
                if (!txt.isEmpty()) {
                    return Long.parseLong(txt);
                }
            } catch (Throwable ignored) {
                // Fall back to directory mtime
            }
        }
        return verDir.lastModified();
    }

    private static File unwrapSingleModuleRoot(File stagingDir) {
        if (stagingDir == null || !stagingDir.isDirectory()) return stagingDir;
        if (new File(stagingDir, "manifest.json").isFile()
                || new File(stagingDir, "rona.json").isFile()
                || new File(stagingDir, "index.html").isFile()) {
            return stagingDir;
        }
        File[] children = stagingDir.listFiles();
        if (children == null) return stagingDir;
        File singleDir = null;
        int count = 0;
        for (File c : children) {
            String name = c.getName();
            if ("__MACOSX".equals(name) || ".nomedia".equals(name)) continue;
            count++;
            if (c.isDirectory()) {
                singleDir = c;
            }
        }
        return (count == 1 && singleDir != null) ? singleDir : stagingDir;
    }

    private static String guessModuleFileMime(String path) {
        String lower = path == null ? "" : path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".txt") || lower.endsWith(".csv") || lower.endsWith(".md")) return "text/plain";
        return "application/octet-stream";
    }

    private static boolean isInlineModuleTextMime(String mime) {
        return "text/css".equals(mime)
            || "application/javascript".equals(mime)
            || "application/json".equals(mime)
            || "image/svg+xml".equals(mime)
            || "text/plain".equals(mime);
    }

    private void collectModuleFilesForJs(
        File rootDir,
        File currentDir,
        String entryRelPath,
        JSObject inlineFiles,
        JSArray bundledPaths
    ) throws IOException {
        File[] children = currentDir.listFiles();
        if (children == null) return;
        String rootPrefix = rootDir.getCanonicalPath() + File.separator;
        final int MAX_INLINE_BYTES = 8 * 1024 * 1024;
        for (File child : children) {
            String name = child.getName();
            if (".nomedia".equals(name) || ".installed_at".equals(name) || "__MACOSX".equals(name)) {
                continue;
            }
            if (child.isDirectory()) {
                collectModuleFilesForJs(rootDir, child, entryRelPath, inlineFiles, bundledPaths);
                continue;
            }
            String canon = child.getCanonicalPath();
            if (!canon.startsWith(rootPrefix)) continue;
            String rel = canon.substring(rootPrefix.length()).replace('\\', '/');
            bundledPaths.put(rel);
            if (rel.equalsIgnoreCase(entryRelPath)) continue;
            String mime = guessModuleFileMime(rel);
            if (isInlineModuleTextMime(mime) && child.length() <= MAX_INLINE_BYTES) {
                String content = readSmallUtf8File(child, MAX_INLINE_BYTES);
                JSObject fileObj = new JSObject();
                fileObj.put("path", rel);
                fileObj.put("mime", mime);
                fileObj.put("content", content);
                inlineFiles.put(rel, fileObj);
            }
        }
    }

    private JSObject buildVaultModuleBundlePayload(String moduleId, String version, File verDir) throws Exception {
        File manifestFile = new File(verDir, "manifest.json");
        if (!manifestFile.isFile()) {
            manifestFile = new File(verDir, "rona.json");
        }
        String manifestRaw = manifestFile.isFile() ? readSmallUtf8File(manifestFile, 512 * 1024) : "{}";
        JSONObject manifestJson = manifestRaw.trim().isEmpty() ? new JSONObject() : new JSONObject(manifestRaw);
        if (manifestJson.optString("id", "").trim().isEmpty()) {
            manifestJson.put("id", moduleId);
        }
        if (manifestJson.optString("version", "").trim().isEmpty()) {
            manifestJson.put("version", version);
        }
        if (manifestJson.optString("name", "").trim().isEmpty()) {
            manifestJson.put("name", moduleId);
        }

        String entryRel = manifestJson.optString("entry", "index.html").trim().replaceFirst("^\\./+", "");
        if (entryRel.isEmpty()) entryRel = "index.html";
        File entryFile = new File(verDir, entryRel).getCanonicalFile();
        String verPrefix = verDir.getCanonicalPath() + File.separator;
        if (!entryFile.getPath().startsWith(verPrefix) || !entryFile.isFile()) {
            entryRel = "index.html";
            entryFile = new File(verDir, "index.html").getCanonicalFile();
        }
        String entryHtml = entryFile.isFile() ? readSmallUtf8File(entryFile, 8 * 1024 * 1024) : "";

        String iconDataUrl = "";
        String iconRef = manifestJson.optString("icon", "").trim().replaceFirst("^\\./+", "");
        File iconFile = null;
        if (!iconRef.isEmpty()) {
            File cand = new File(verDir, iconRef).getCanonicalFile();
            if (cand.getPath().startsWith(verPrefix) && cand.isFile() && cand.length() <= 2 * 1024 * 1024) {
                iconFile = cand;
            }
        }
        if (iconFile == null) {
            for (String defIcon : new String[] { "icon.svg", "icon.png", "icon.webp", "icon.jpg" }) {
                File cand = new File(verDir, defIcon);
                if (cand.isFile() && cand.length() <= 2 * 1024 * 1024) {
                    iconFile = cand;
                    break;
                }
            }
        }
        if (iconFile != null) {
            byte[] iconBytes = new byte[(int) iconFile.length()];
            try (FileInputStream fis = new FileInputStream(iconFile)) {
                int off = 0;
                while (off < iconBytes.length) {
                    int r = fis.read(iconBytes, off, iconBytes.length - off);
                    if (r <= 0) break;
                    off += r;
                }
            }
            String iconMime = guessModuleFileMime(iconFile.getName());
            iconDataUrl = "data:" + iconMime + ";base64," + Base64.encodeToString(iconBytes, Base64.NO_WRAP);
        }

        JSObject inlineFiles = new JSObject();
        JSArray bundledPaths = new JSArray();
        collectModuleFilesForJs(verDir, verDir, entryRel, inlineFiles, bundledPaths);

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("moduleId", moduleId);
        ret.put("version", version);
        ret.put("vaultPath", verDir.getAbsolutePath());
        ret.put("manifestJson", manifestJson.toString());
        ret.put("entryPath", entryRel);
        ret.put("entryHtml", entryHtml);
        ret.put("files", inlineFiles);
        ret.put("bundledPaths", bundledPaths);
        if (!iconDataUrl.isEmpty()) {
            ret.put("iconDataUrl", iconDataUrl);
        }
        return ret;
    }

    private List<File> listSortedModuleVersionDirs(File moduleDir) {
        List<File> list = new ArrayList<>();
        if (moduleDir == null || !moduleDir.isDirectory()) return list;
        File[] children = moduleDir.listFiles();
        if (children == null) return list;
        for (File c : children) {
            if (c.isDirectory() && !c.getName().startsWith(".")) {
                list.add(c);
            }
        }
        Collections.sort(list, (a, b) -> Long.compare(readModuleVersionInstalledAt(b), readModuleVersionInstalledAt(a)));
        return list;
    }

    @PluginMethod
    public void beginRonaModuleZipUpload(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                final String uploadId = "modup_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().substring(0, 8);
                final File tempZip = new File(getContext().getCacheDir(), "rona_mod_chunk_" + uploadId + ".zip");
                try (FileOutputStream fos = new FileOutputStream(tempZip, false)) {
                    fos.flush();
                }
                ronaModuleZipUploadFiles.put(uploadId, tempZip);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("uploadId", uploadId);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("모듈 임시 업로드 세션 생성 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void appendRonaModuleZipChunk(PluginCall call) {
        final String uploadId = call.getString("uploadId", "").trim();
        final String chunkBase64 = call.getString("chunkBase64", "");
        if (uploadId.isEmpty()) {
            call.reject("uploadId가 필요합니다.");
            return;
        }
        final File target = ronaModuleZipUploadFiles.get(uploadId);
        if (target == null) {
            call.reject("유효하지 않은 모듈 업로드 세션입니다.");
            return;
        }
        IO_EXECUTOR.execute(() -> {
            try {
                long totalWritten;
                synchronized (target) {
                    if (chunkBase64 != null && !chunkBase64.isEmpty()) {
                        byte[] bytes = Base64.decode(chunkBase64, Base64.DEFAULT);
                        try (FileOutputStream fos = new FileOutputStream(target, true)) {
                            fos.write(bytes);
                        }
                    }
                    totalWritten = target.length();
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("bytesWritten", totalWritten);
                call.resolve(ret);
            } catch (Exception e) {
                ronaModuleZipUploadFiles.remove(uploadId);
                if (target.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    target.delete();
                }
                call.reject("모듈 청크 기록 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void abortRonaModuleZipUpload(PluginCall call) {
        final String uploadId = call.getString("uploadId", "").trim();
        if (!uploadId.isEmpty()) {
            final File target = ronaModuleZipUploadFiles.remove(uploadId);
            if (target != null && target.exists()) {
                //noinspection ResultOfMethodCallIgnored
                target.delete();
            }
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void installRonaModuleZip(PluginCall call) {
        final String zipUrl = call.getString("zipUrl", "").trim();
        final String uploadId = call.getString("uploadId", "").trim();
        final String zipBase64 = call.getString("zipBase64", "").trim();
        final String fallbackId = call.getString("moduleId", "").trim();
        final String fallbackVer = call.getString("expectedVersion", "").trim();
        final int keepVersions = Math.max(2, call.getInt("keepVersions", 3));

        if (zipUrl.isEmpty() && uploadId.isEmpty() && zipBase64.isEmpty()) {
            call.reject("모듈 ZIP URL 또는 파일 데이터가 필요합니다.");
            return;
        }
        if (!zipUrl.isEmpty() && !isTrustedHttpsOtaUrl(zipUrl)) {
            call.reject("보안상 신뢰된 GitHub HTTPS 모듈 배포 주소만 지원합니다.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            KoraKeepAliveService.acquireTask(getContext(), "ota_module_download");
            File zipTemp = null;
            File stagingDir = new File(getContext().getCacheDir(), "rona_mod_stage_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().substring(0, 6));
            try {
                if (!zipUrl.isEmpty()) {
                    zipTemp = new File(getContext().getCacheDir(), "rona_mod_dl_" + System.currentTimeMillis() + ".zip");
                    downloadFileWithProgress(zipUrl, zipTemp, 120000, true);
                } else if (!uploadId.isEmpty()) {
                    File stagedZip = ronaModuleZipUploadFiles.remove(uploadId);
                    if (stagedZip == null || !stagedZip.isFile() || stagedZip.length() <= 0L) {
                        throw new IOException("청크 업로드된 모듈 ZIP 파일을 찾을 수 없습니다.");
                    }
                    zipTemp = stagedZip;
                } else {
                    zipTemp = new File(getContext().getCacheDir(), "rona_mod_dl_" + System.currentTimeMillis() + ".zip");
                    byte[] decoded = Base64.decode(zipBase64, Base64.DEFAULT);
                    try (FileOutputStream fos = new FileOutputStream(zipTemp)) {
                        fos.write(decoded);
                    }
                }

                if (!stagingDir.mkdirs() && !stagingDir.isDirectory()) {
                    throw new IOException("모듈 임시 압축 해제 폴더를 생성할 수 없습니다.");
                }
                unzipSafely(zipTemp, stagingDir);
                File unwrapped = unwrapSingleModuleRoot(stagingDir);

                File manifestFile = new File(unwrapped, "manifest.json");
                if (!manifestFile.isFile()) {
                    manifestFile = new File(unwrapped, "rona.json");
                }
                JSONObject manifest = new JSONObject();
                if (manifestFile.isFile()) {
                    String raw = readSmallUtf8File(manifestFile, 512 * 1024);
                    if (!raw.trim().isEmpty()) {
                        manifest = new JSONObject(raw);
                    }
                }

                String rawId = manifest.optString("id", "").trim();
                if (rawId.isEmpty()) rawId = !fallbackId.isEmpty() ? fallbackId : manifest.optString("name", "rona-module");
                String moduleId = sanitizeVaultModuleSegment(rawId.toLowerCase(Locale.ROOT));
                if (moduleId.isEmpty()) moduleId = "rona-module-" + System.currentTimeMillis();

                String rawVer = manifest.optString("version", "").trim();
                if (rawVer.isEmpty()) rawVer = !fallbackVer.isEmpty() ? fallbackVer : "1.0.0";
                String cleanVer = sanitizeVaultModuleSegment(rawVer.replaceFirst("^[vV]", ""));
                if (cleanVer.isEmpty()) cleanVer = "1.0.0";

                File modulesRoot = getKoraVaultModulesDir(getContext());
                if (modulesRoot == null) {
                    throw new IOException("rona_vault/modules 저장소를 초기화할 수 없습니다.");
                }
                RonaVaultContract.ensureNoMediaSilent(modulesRoot);

                File moduleDir = new File(modulesRoot, moduleId);
                RonaVaultContract.ensureNoMediaSilent(moduleDir);

                File targetVerDir = new File(moduleDir, cleanVer);
                deleteDirRecursive(targetVerDir);
                if (!unwrapped.renameTo(targetVerDir)) {
                    if (!targetVerDir.mkdirs() && !targetVerDir.isDirectory()) {
                        throw new IOException("모듈 버전 폴더를 생성할 수 없습니다.");
                    }
                    copyDirectoryContents(unwrapped, targetVerDir);
                }
                RonaVaultContract.ensureNoMediaSilent(targetVerDir);

                File installedStamp = new File(targetVerDir, ".installed_at");
                try (FileOutputStream fos = new FileOutputStream(installedStamp)) {
                    fos.write(String.valueOf(System.currentTimeMillis()).getBytes(StandardCharsets.UTF_8));
                }

                List<File> sortedVers = listSortedModuleVersionDirs(moduleDir);
                for (int i = keepVersions; i < sortedVers.size(); i++) {
                    File oldDir = sortedVers.get(i);
                    if (!oldDir.getName().equals(cleanVer)) {
                        deleteDirRecursive(oldDir);
                    }
                }

                List<File> remainingVers = listSortedModuleVersionDirs(moduleDir);
                JSArray verArr = new JSArray();
                for (File vf : remainingVers) {
                    verArr.put(vf.getName());
                }

                JSObject payload = buildVaultModuleBundlePayload(moduleId, cleanVer, targetVerDir);
                payload.put("installedVersions", verArr);
                call.resolve(payload);
            } catch (Exception e) {
                call.reject("모듈 ZIP 설치 실패: " + e.getMessage());
            } finally {
                if (zipTemp != null && zipTemp.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    zipTemp.delete();
                }
                deleteDirRecursive(stagingDir);
                KoraKeepAliveService.releaseTask("ota_module_download");
            }
        });
    }

    private void copyDirectoryContents(File srcDir, File dstDir) throws IOException {
        File[] children = srcDir.listFiles();
        if (children == null) return;
        byte[] buf = new byte[16384];
        for (File child : children) {
            File target = new File(dstDir, child.getName());
            if (child.isDirectory()) {
                if (!target.exists() && !target.mkdirs()) {
                    throw new IOException("하위 폴더 생성 실패: " + target.getName());
                }
                copyDirectoryContents(child, target);
            } else if (child.isFile()) {
                try (FileInputStream fis = new FileInputStream(child);
                     FileOutputStream fos = new FileOutputStream(target)) {
                    int n;
                    while ((n = fis.read(buf)) > 0) {
                        fos.write(buf, 0, n);
                    }
                }
            }
        }
    }

    @PluginMethod
    public void listRonaVaultModules(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                File modulesRoot = getKoraVaultModulesDir(getContext());
                JSArray modulesArr = new JSArray();
                if (modulesRoot != null && modulesRoot.isDirectory()) {
                    RonaVaultContract.ensureNoMediaSilent(modulesRoot);
                    File[] modDirs = modulesRoot.listFiles();
                    if (modDirs != null) {
                        for (File modDir : modDirs) {
                            if (!modDir.isDirectory() || modDir.getName().startsWith(".")) continue;
                            RonaVaultContract.ensureNoMediaSilent(modDir);
                            String moduleId = sanitizeVaultModuleSegment(modDir.getName());
                            if (moduleId.isEmpty()) continue;
                            List<File> verDirs = listSortedModuleVersionDirs(modDir);
                            if (verDirs.isEmpty()) continue;

                            JSArray versionsArr = new JSArray();
                            for (File verDir : verDirs) {
                                RonaVaultContract.ensureNoMediaSilent(verDir);
                                File mf = new File(verDir, "manifest.json");
                                if (!mf.isFile()) mf = new File(verDir, "rona.json");
                                String mRaw = mf.isFile() ? readSmallUtf8File(mf, 512 * 1024) : "{}";
                                JSObject vObj = new JSObject();
                                vObj.put("version", verDir.getName());
                                vObj.put("vaultPath", verDir.getAbsolutePath());
                                vObj.put("installedAtMs", readModuleVersionInstalledAt(verDir));
                                vObj.put("manifestJson", mRaw);
                                versionsArr.put(vObj);
                            }

                            JSObject mObj = new JSObject();
                            mObj.put("moduleId", moduleId);
                            mObj.put("versions", versionsArr);
                            modulesArr.put(mObj);
                        }
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("modules", modulesArr);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("모듈 보관함 목록 조회 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void readRonaVaultModuleBundle(PluginCall call) {
        final String moduleId = sanitizeVaultModuleSegment(call.getString("moduleId", ""));
        final String version = sanitizeVaultModuleSegment(call.getString("version", ""));
        if (moduleId.isEmpty() || version.isEmpty()) {
            call.reject("유효한 moduleId와 version이 필요합니다.");
            return;
        }
        IO_EXECUTOR.execute(() -> {
            try {
                File modulesRoot = getKoraVaultModulesDir(getContext());
                if (modulesRoot == null) {
                    call.reject("rona_vault/modules 경로를 찾을 수 없습니다.");
                    return;
                }
                File verDir = new File(new File(modulesRoot, moduleId), version);
                if (!verDir.isDirectory()) {
                    call.reject("해당 버전이 rona_vault/modules에 존재하지 않습니다: " + moduleId + "@" + version);
                    return;
                }
                RonaVaultContract.ensureNoMediaSilent(verDir);
                JSObject payload = buildVaultModuleBundlePayload(moduleId, version, verDir);
                call.resolve(payload);
            } catch (Exception e) {
                call.reject("모듈 번들 로드 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void deleteRonaVaultModule(PluginCall call) {
        final String moduleId = sanitizeVaultModuleSegment(call.getString("moduleId", ""));
        final String rawVer = call.getString("version", "");
        final String version = (rawVer != null && !rawVer.trim().isEmpty())
            ? sanitizeVaultModuleSegment(rawVer)
            : "";
        if (moduleId.isEmpty()) {
            call.reject("유효한 moduleId가 필요합니다.");
            return;
        }
        IO_EXECUTOR.execute(() -> {
            try {
                File modulesRoot = getKoraVaultModulesDir(getContext());
                boolean deleted = false;
                if (modulesRoot != null && modulesRoot.isDirectory()) {
                    File modDir = new File(modulesRoot, moduleId);
                    if (!version.isEmpty()) {
                        File verDir = new File(modDir, version);
                        if (verDir.exists()) {
                            deleteDirRecursive(verDir);
                            deleted = true;
                        }
                    } else if (modDir.exists()) {
                        deleteDirRecursive(modDir);
                        deleted = true;
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("deleted", deleted);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("모듈 삭제 실패: " + e.getMessage());
            }
        });
    }

    // ==================== 6. App Locale & WebUI Browser ====================

    @PluginMethod
    public void setAppLocale(PluginCall call) {
        Context ctx = getActivity() != null ? getActivity() : getContext();
        if (ctx == null) {
            call.reject("안드로이드 컨텍스트를 찾을 수 없습니다.");
            return;
        }
        String raw = call.getString("language", "ko");
        String norm = raw == null ? "ko" : raw.trim().toLowerCase(java.util.Locale.ROOT);
        final String appLang;
        if (norm.startsWith("en")) appLang = "en";
        else if (norm.startsWith("ja")) appLang = "ja";
        else if (norm.startsWith("zh")) appLang = "zh";
        else if (norm.startsWith("fr")) appLang = "fr";
        else appLang = "ko";

        try {
            SharedPreferences prefs = ctx.getApplicationContext()
                    .getSharedPreferences("kora_locale_sync", Context.MODE_PRIVATE);
            prefs.edit()
                    .putString("app_locale", appLang)
                    .apply();
        } catch (Throwable ignored) {}

        final String targetTag = appLang;
        Runnable applyLocale = () -> {
            try {
                if (Build.VERSION.SDK_INT >= 33) {
                    LocaleManager lm = ctx.getSystemService(LocaleManager.class);
                    if (lm != null) {
                        String cur = lm.getApplicationLocales().toLanguageTags();
                        if (!targetTag.equals(cur)) {
                            lm.setApplicationLocales(LocaleList.forLanguageTags(targetTag));
                        }
                    }
                }
                LocaleListCompat desired = LocaleListCompat.forLanguageTags(targetTag);
                String currentCompat = AppCompatDelegate.getApplicationLocales().toLanguageTags();
                if (!targetTag.equals(currentCompat)) {
                    AppCompatDelegate.setApplicationLocales(desired);
                }
            } catch (Throwable ignored) {}
        };

        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(applyLocale);
        } else {
            applyLocale.run();
        }

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("language", appLang);
        call.resolve(ret);
    }

    @PluginMethod
    public void openWebUiBrowser(PluginCall call) {
        String url = call.getString("url", "");
        String title = call.getString("title", "WebUI 브라우저");
        boolean desktopMode = safeBool(call, "desktopMode", true);
        boolean autoCapture = safeBool(call, "autoCapture", true);
        String comfyUrl = call.getString("comfyUrl", "");
        String forgeUrl = call.getString("forgeUrl", "");
        String customUrl = call.getString("customUrl", "");
        String koreanCsv = call.getString("koreanCsv", "");
        if (url == null || url.trim().isEmpty()) {
            call.reject("접속할 엔드포인트 주소를 입력해 주세요.");
            return;
        }
        Activity activity = getActivity();
        Context ctx = activity != null ? activity : getContext();
        if (ctx == null) {
            call.reject("안드로이드 컨텍스트를 찾을 수 없습니다.");
            return;
        }
        Intent intent = new Intent(ctx, WebUiBrowserActivity.class);
        intent.putExtra(WebUiBrowserActivity.EXTRA_URL, url.trim());
        intent.putExtra(WebUiBrowserActivity.EXTRA_TITLE, title);
        intent.putExtra(WebUiBrowserActivity.EXTRA_DESKTOP_MODE, desktopMode);
        intent.putExtra(WebUiBrowserActivity.EXTRA_AUTO_CAPTURE, autoCapture);
        if (comfyUrl != null && !comfyUrl.trim().isEmpty()) {
            intent.putExtra(WebUiBrowserActivity.EXTRA_COMFY_URL, comfyUrl.trim());
        }
        if (forgeUrl != null && !forgeUrl.trim().isEmpty()) {
            intent.putExtra(WebUiBrowserActivity.EXTRA_FORGE_URL, forgeUrl.trim());
        }
        if (customUrl != null && !customUrl.trim().isEmpty()) {
            intent.putExtra(WebUiBrowserActivity.EXTRA_CUSTOM_URL, customUrl.trim());
        }
        if (koreanCsv != null && !koreanCsv.trim().isEmpty()) {
            // Pass large Korean tag CSVs via cache file to avoid truncating or exceeding Binder limits
            if (koreanCsv.length() > 32_000) {
                try {
                    File csvFile = new File(ctx.getCacheDir(), "kora_webui_korean_tags.csv");
                    try (FileOutputStream fos = new FileOutputStream(csvFile)) {
                        fos.write(koreanCsv.getBytes(StandardCharsets.UTF_8));
                    }
                    intent.putExtra(WebUiBrowserActivity.EXTRA_KOREAN_CSV_FILE, csvFile.getAbsolutePath());
                } catch (Exception ignored) {
                    int cut = koreanCsv.lastIndexOf('\n', 32_000);
                    intent.putExtra(WebUiBrowserActivity.EXTRA_KOREAN_CSV, cut > 0 ? koreanCsv.substring(0, cut) : koreanCsv);
                }
            } else {
                intent.putExtra(WebUiBrowserActivity.EXTRA_KOREAN_CSV, koreanCsv);
            }
        }
        if (activity != null) {
            activity.runOnUiThread(() -> {
                try {
                    activity.startActivity(intent);
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    call.resolve(ret);
                } catch (Throwable e) {
                    call.reject("WebUI 브라우저 실행 실패: " + e.getMessage());
                }
            });
        } else {
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("WebUI 브라우저 실행 실패: " + e.getMessage());
            }
        }
    }

    @PluginMethod
    public void drainCapturedWebUiImages(PluginCall call) {
        final boolean deferDelete = Boolean.TRUE.equals(call.getBoolean("deferDelete", false));
        FILE_SAVE_EXECUTOR.execute(() -> {
            try {
                Context ctx = getContext();
                JSArray imagesArr = new JSArray();
                if (ctx == null) {
                    JSObject ret = new JSObject();
                    ret.put("images", imagesArr);
                    call.resolve(ret);
                    return;
                }
                File queueDir = new File(ctx.getFilesDir(), RonaVaultContract.GALLERY_QUEUE_DIR);
                RonaVaultContract.ensureNoMediaSilent(queueDir);
                File vaultGalleryDir = getKoraVaultGalleryDir(ctx);
                File legacyVaultGalleryDir = getLegacyKoraVaultGalleryDir(ctx);
                if (queueDir.exists() && queueDir.isDirectory()) {
                    File[] metaFiles = queueDir.listFiles((dir, name) -> name.endsWith(".json"));
                    if (metaFiles != null) {
                        Arrays.sort(metaFiles, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
                        long batchBytes = 0L;
                        for (File metaFile : metaFiles) {
                            boolean consumeEntry = true;
                            try {
                                String rawMeta = readFileUtf8(metaFile);
                                JSONObject meta = new JSONObject(rawMeta);
                                String fileName = meta.optString("fileName", "");
                                String vaultFilePath = meta.optString("vaultFilePath", "").trim();
                                File imgFile = null;
                                boolean isVaultFile = false;
                                if (!vaultFilePath.isEmpty()) {
                                    File candVault = new File(vaultFilePath);
                                    if (candVault.exists() && candVault.isFile()
                                            && ((vaultGalleryDir != null && isWithinDirectory(candVault, vaultGalleryDir))
                                                || (legacyVaultGalleryDir != null && isWithinDirectory(candVault, legacyVaultGalleryDir)))) {
                                        imgFile = candVault;
                                        isVaultFile = true;
                                    }
                                }
                                if (imgFile == null && !fileName.isEmpty()) {
                                    imgFile = new File(queueDir, fileName);
                                }
                                if (imgFile != null && imgFile.exists() && imgFile.isFile()) {
                                    long fileSize = imgFile.length();
                                    if (imagesArr.length() > 0 && batchBytes + fileSize > GALLERY_BRIDGE_BATCH_MAX_BYTES) {
                                        consumeEntry = false;
                                        break;
                                    }
                                    String mime = meta.optString("mime", guessMediaMime(fileName));
                                    String idVal = meta.optString("id", "webui-" + System.currentTimeMillis());
                                    String metaHash = meta.optString("contentHash", "").trim().toLowerCase(Locale.ROOT);
                                    String origOrPublicName = meta.optString("origFileName", meta.optString("publicFileName", fileName));
                                    String resolvedNativePath = isVaultFile
                                        ? imgFile.getAbsolutePath()
                                        : meta.optString("publicFilePath", "");
                                    long metaSize = meta.optLong("fileSize", fileSize);
                                    if (RonaGallerySyncStore.isNativeGalleryTombstoned(
                                            ctx, idVal, metaHash, origOrPublicName, metaSize, resolvedNativePath, "")) {
                                        try { imgFile.delete(); } catch (Throwable ignored) {}
                                        continue;
                                    }
                                    boolean isVid = (mime != null && mime.toLowerCase(Locale.ROOT).startsWith("video/"))
                                        || isSupportedGalleryVideoName(fileName);
                                    JSObject item = new JSObject();
                                    item.put("id", idVal);
                                    item.put("queueKey", metaFile.getName());
                                    item.put("prompt", meta.optString("prompt", isVid ? "WebUI 생성 영상" : "WebUI 브라우저에서 생성됨"));
                                    item.put("model", meta.optString("model", "WebUI 브라우저"));
                                    item.put("fileName", meta.optString("origFileName", meta.optString("publicFileName", imgFile.getName())));
                                    item.put("sourceUrl", meta.optString("sourceUrl", ""));
                                    item.put("createdAt", meta.optString("createdAt", ""));
                                    item.put("fileSize", metaSize);
                                    if (isVid) {
                                        File vaultVideo = imgFile;
                                        if (!isVaultFile) {
                                            File vidDir = vaultGalleryDir != null
                                                ? vaultGalleryDir
                                                : new File(ctx.getFilesDir(), "kora_gallery_videos");
                                            ensureNoMediaFile(vidDir, false);
                                            String safeExt = fileName.toLowerCase(Locale.ROOT).endsWith(".webm")
                                                ? "webm"
                                                : fileName.toLowerCase(Locale.ROOT).endsWith(".mov")
                                                    ? "mov"
                                                    : "mp4";
                                            vaultVideo = new File(vidDir, idVal + "." + safeExt);
                                            try (InputStream is = new FileInputStream(imgFile);
                                                 FileOutputStream fos = new FileOutputStream(vaultVideo)) {
                                                byte[] buf = new byte[16384];
                                                int n;
                                                while ((n = is.read(buf)) != -1) fos.write(buf, 0, n);
                                                fos.flush();
                                            }
                                        }
                                        int[] vDims = new int[] { meta.optInt("width", 0), meta.optInt("height", 0) };
                                        double[] vDur = new double[] { 0.0 };
                                        String thumbDataUrl = extractVideoMetadataAndThumb(vaultVideo, vDims, vDur);
                                        item.put("mediaType", "video");
                                        item.put("mimeType", mime != null && !mime.isEmpty() ? mime : guessMediaMime(fileName));
                                        item.put("thumbnailDataUrl", thumbDataUrl);
                                        item.put("dataUrl", thumbDataUrl);
                                        item.put("width", vDims[0] > 0 ? vDims[0] : 720);
                                        item.put("height", vDims[1] > 0 ? vDims[1] : 1280);
                                        if (vDur[0] > 0.0) item.put("durationSec", vDur[0]);
                                        item.put("nativePath", vaultVideo.getAbsolutePath());
                                        if (!metaHash.isEmpty()) item.put("contentHash", metaHash);
                                        batchBytes += thumbDataUrl != null ? thumbDataUrl.length() : 0L;
                                    } else {
                                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                                        try (InputStream is = new FileInputStream(imgFile)) {
                                            byte[] buf = new byte[16384];
                                            int n;
                                            while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
                                        }
                                        byte[] rawBytes = baos.toByteArray();
                                        BitmapFactory.Options bounds = new BitmapFactory.Options();
                                        bounds.inJustDecodeBounds = true;
                                        BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length, bounds);
                                        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
                                            try { imgFile.delete(); } catch (Throwable ignored) {}
                                            continue;
                                        }
                                        String computedHash = !metaHash.isEmpty() ? metaHash : sha256HexBytes(rawBytes);
                                        if (!computedHash.isEmpty() && RonaGallerySyncStore.isNativeGalleryTombstoned(
                                                ctx, idVal, computedHash, origOrPublicName, metaSize, resolvedNativePath, "")) {
                                            try { imgFile.delete(); } catch (Throwable ignored) {}
                                            continue;
                                        }
                                        String b64 = android.util.Base64.encodeToString(
                                            rawBytes,
                                            android.util.Base64.NO_WRAP
                                        );
                                        item.put("mediaType", "image");
                                        item.put("mimeType", mime);
                                        item.put("dataUrl", "data:" + mime + ";base64," + b64);
                                        item.put("width", meta.optInt("width", bounds.outWidth));
                                        item.put("height", meta.optInt("height", bounds.outHeight));
                                        item.put("nativePath", resolvedNativePath);
                                        if (!computedHash.isEmpty()) item.put("contentHash", computedHash);
                                        batchBytes += rawBytes.length;
                                    }
                                    imagesArr.put(item);
                                    if (deferDelete) {
                                        consumeEntry = false;
                                    } else if (!isVaultFile) {
                                        try { imgFile.delete(); } catch (Throwable ignored) {}
                                    }
                                }
                            } catch (Throwable ignored) {
                                // Skip malformed entry cleanly
                            } finally {
                                if (consumeEntry) {
                                    try { metaFile.delete(); } catch (Throwable ignored) {}
                                }
                            }
                        }
                    }
                }
                JSObject ret = new JSObject();
                ret.put("images", imagesArr);
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("WebUI 자동 저장 이미지 동기화 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void ackCapturedWebUiImages(PluginCall call) {
        final JSArray keys = call.getArray("keys");
        FILE_SAVE_EXECUTOR.execute(() -> {
            int deletedCount = 0;
            try {
                Context ctx = getContext();
                if (ctx != null && keys != null) {
                    File queueDir = new File(ctx.getFilesDir(), RonaVaultContract.GALLERY_QUEUE_DIR);
                    if (queueDir.exists() && queueDir.isDirectory()) {
                        String canonicalQueueRoot = queueDir.getCanonicalPath() + File.separator;
                        for (int i = 0; i < keys.length(); i++) {
                            String metaName = keys.optString(i, "").trim();
                            if (metaName.isEmpty() || metaName.contains("/") || metaName.contains("\\") || metaName.contains("..") || !metaName.endsWith(".json")) {
                                continue;
                            }
                            File metaFile = new File(queueDir, metaName).getCanonicalFile();
                            if (!metaFile.getPath().startsWith(canonicalQueueRoot) || !metaFile.isFile()) {
                                continue;
                            }
                            try {
                                String rawMeta = readFileUtf8(metaFile);
                                JSONObject meta = new JSONObject(rawMeta);
                                String vaultFilePath = meta.optString("vaultFilePath", "").trim();
                                String fileName = meta.optString("fileName", "").trim();
                                // Never delete permanent kora_vault/gallery files on queue ack; only clean legacy queue binaries
                                if (vaultFilePath.isEmpty() && !fileName.isEmpty() && !fileName.contains("/") && !fileName.contains("\\") && !fileName.contains("..")) {
                                    File imgFile = new File(queueDir, fileName).getCanonicalFile();
                                    if (imgFile.getPath().startsWith(canonicalQueueRoot) && imgFile.isFile()) {
                                        imgFile.delete();
                                    }
                                }
                            } catch (Throwable ignored) {
                                // Best-effort media cleanup
                            }
                            if (metaFile.delete()) {
                                deletedCount++;
                            }
                        }
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("deletedCount", deletedCount);
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("WebUI 큐 정리 실패: " + e.getMessage());
            }
        });
    }

    private static boolean isSupportedGalleryImageName(String name) {
        if (name == null) return false;
        String lower = name.toLowerCase(Locale.ROOT);
        return (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".webp") || lower.endsWith(".gif"))
            && !lower.startsWith(".");
    }

    private static boolean isSupportedGalleryVideoName(String name) {
        if (name == null) return false;
        String lower = name.toLowerCase(Locale.ROOT);
        return (lower.endsWith(".mp4") || lower.endsWith(".webm") || lower.endsWith(".mov") || lower.endsWith(".m4v"))
            && !lower.startsWith(".");
    }

    private static boolean isSupportedGalleryMediaName(String name) {
        return isSupportedGalleryImageName(name) || isSupportedGalleryVideoName(name);
    }

    private static String guessMediaMime(String name) {
        if (name == null) return "image/png";
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
        if (lower.endsWith(".webm")) return "video/webm";
        if (lower.endsWith(".mov")) return "video/quicktime";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        return "image/png";
    }

    private static String guessImageMime(String name) {
        return guessMediaMime(name);
    }

    private static String extractVideoMetadataAndThumb(File videoFile, int[] outDims, double[] outDurationSec) {
        if (videoFile == null || !videoFile.exists()) return "";
        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            mmr.setDataSource(videoFile.getAbsolutePath());
            String wStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
            String hStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
            String dStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            if (wStr != null) {
                try {
                    int w = Integer.parseInt(wStr.trim());
                    if (w > 0) outDims[0] = w;
                } catch (Exception ignored) {}
            }
            if (hStr != null) {
                try {
                    int h = Integer.parseInt(hStr.trim());
                    if (h > 0) outDims[1] = h;
                } catch (Exception ignored) {}
            }
            if (dStr != null) {
                try {
                    long ms = Long.parseLong(dStr.trim());
                    if (ms > 0L) outDurationSec[0] = Math.round(ms / 100.0) / 10.0;
                } catch (Exception ignored) {}
            }
            Bitmap frame = mmr.getFrameAtTime(100_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
            if (frame == null) {
                frame = mmr.getFrameAtTime(-1L);
            }
            if (frame != null) {
                try {
                    int fw = frame.getWidth();
                    int fh = frame.getHeight();
                    if (outDims[0] <= 0 && fw > 0) outDims[0] = fw;
                    if (outDims[1] <= 0 && fh > 0) outDims[1] = fh;
                    int maxSide = Math.max(fw, fh);
                    Bitmap scaled = frame;
                    if (maxSide > 480) {
                        float scale = 480f / (float) maxSide;
                        scaled = Bitmap.createScaledBitmap(
                            frame,
                            Math.max(48, Math.round(fw * scale)),
                            Math.max(48, Math.round(fh * scale)),
                            true
                        );
                    }
                    try {
                        ByteArrayOutputStream jpgOut = new ByteArrayOutputStream();
                        scaled.compress(Bitmap.CompressFormat.JPEG, 82, jpgOut);
                        String b64 = android.util.Base64.encodeToString(jpgOut.toByteArray(), android.util.Base64.NO_WRAP);
                        return "data:image/jpeg;base64," + b64;
                    } finally {
                        if (scaled != frame) scaled.recycle();
                    }
                } finally {
                    frame.recycle();
                }
            }
        } catch (Throwable ignored) {
            // Ignore metadata/poster extraction errors
        } finally {
            try { mmr.release(); } catch (Throwable ignored) {}
        }
        return "";
    }

    private File ensureLocalVideoFile(Context ctx, ExternalGalleryCandidate cand) throws IOException {
        if (cand.file != null && cand.file.exists() && cand.file.canRead()) {
            return cand.file;
        }
        if (cand.contentUri == null) return null;
        File vidDir = new File(ctx.getFilesDir(), "kora_gallery_videos");
        if (!vidDir.exists()) vidDir.mkdirs();
        String lower = cand.fileName != null ? cand.fileName.toLowerCase(Locale.ROOT) : "";
        String ext = lower.endsWith(".webm") ? "webm" : lower.endsWith(".mov") ? "mov" : "mp4";
        File out = new File(vidDir, cand.id + "." + ext);
        if (out.exists() && out.length() > 0) {
            return out;
        }
        try (InputStream is = ctx.getContentResolver().openInputStream(cand.contentUri);
             FileOutputStream fos = new FileOutputStream(out)) {
            if (is == null) {
                try { out.delete(); } catch (Throwable ignored) {}
                return null;
            }
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) != -1) {
                fos.write(buf, 0, n);
            }
            fos.flush();
        } catch (IOException e) {
            try { out.delete(); } catch (Throwable ignored) {}
            throw e;
        }
        if (out.exists() && out.length() == 0L) {
            try { out.delete(); } catch (Throwable ignored) {}
            return null;
        }
        return out.exists() ? out : null;
    }

    private static final long GALLERY_BRIDGE_BATCH_MAX_BYTES = 12L * 1024L * 1024L;

    private static String sha256HexBytes(byte[] data) {
        if (data == null || data.length == 0) return "";
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] dig = md.digest(data);
            StringBuilder sb = new StringBuilder(dig.length * 2);
            for (byte b : dig) sb.append(String.format(Locale.ROOT, "%02x", b));
            return sb.toString();
        } catch (Throwable ignored) {
            return "";
        }
    }

    private static String sha256HexFile(File f, long maxBytes) {
        if (f == null || !f.isFile() || !f.canRead()) return "";
        long len = f.length();
        if (len <= 0L || len > maxBytes) return "";
        try (InputStream is = new FileInputStream(f)) {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[32768];
            int n;
            while ((n = is.read(buf)) != -1) {
                md.update(buf, 0, n);
            }
            byte[] dig = md.digest();
            StringBuilder sb = new StringBuilder(dig.length * 2);
            for (byte b : dig) sb.append(String.format(Locale.ROOT, "%02x", b));
            return sb.toString();
        } catch (Throwable ignored) {
            return "";
        }
    }

    private static String buildExternalGalleryId(String source, String fileName, long sizeBytes) {
        String key = source + ":" + (fileName != null ? fileName.toLowerCase(Locale.ROOT) : "") + ":" + sizeBytes;
        return "ext-" + source + "-" + Integer.toHexString(key.hashCode()) + "-" + sizeBytes;
    }

    private static String formatIsoUtc(long epochMs) {
        java.text.SimpleDateFormat fmt = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        fmt.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        return fmt.format(new java.util.Date(epochMs > 0 ? epochMs : System.currentTimeMillis()));
    }

    private static final class ExternalGalleryCandidate {
        final String id;
        final String source; // "webui"
        final String fileName;
        final String mime;
        final long modifiedMs;
        final long sizeBytes;
        int width;
        int height;
        final Uri contentUri;
        final File file;

        ExternalGalleryCandidate(
            String id, String source, String fileName, String mime,
            long modifiedMs, long sizeBytes, int width, int height,
            Uri contentUri, File file
        ) {
            this.id = id;
            this.source = source;
            this.fileName = fileName;
            this.mime = mime;
            this.modifiedMs = modifiedMs;
            this.sizeBytes = sizeBytes;
            this.width = width;
            this.height = height;
            this.contentUri = contentUri;
            this.file = file;
        }
    }

    private static final Set<String> GALLERY_SKIP_DIRS = new HashSet<>(Arrays.asList(
        "rpgmaker_games", ".rpgmaker_games", "korapcgames", "koragames", ".koragames", "pc_games", ".pc_games",
        "games", ".games", "app_asar", "nw_pkg", "joiplay", "gamenative", "wine",
        "kora_browser_gallery", "kora_gallery_videos", "risu_ota", "kora_web_ota", "web_ota",
        "risu", "risuai", "kora_fonts", "fonts", "locale", "kora_locale", "locale_fixed",
        "backups", "packs", "cartridges", "characters", "assets", "saves", "shortcuts", "ime",
        "korasaved", "kora_saved", "uploads", "downloads",
        "www", "img", "audio", "js", "plugins", "graphics", "tyrano", "resources", "locales", "streamingassets",
        "models", "llama", "litert", "ditlibs", "npu", "onnx", "qnn", "tags", "cache", "code_cache",
        "temp", "tmp", "thumbnails", "thumbs", "thumb", "preview", "previews",
        "webview", "app_webview", "no_backup", "databases", "shared_prefs", "files_backup"
    ));

    private static boolean isExcludedGalleryMediaPath(String rawPath) {
        if (rawPath == null || rawPath.isEmpty()) return false;
        String norm = "/" + rawPath.toLowerCase(Locale.ROOT).replace('\\', '/').replaceAll("^/+", "");
        return norm.contains("korasaved")
            || norm.contains("kora_saved")
            || norm.contains("korapcgames")
            || norm.contains("koragames")
            || norm.contains("rpgmaker_games")
            || norm.contains("pc_games")
            || norm.contains("/rona_vault/games")
            || norm.contains("/kora_vault/games")
            || norm.contains("/rona_vault/sd_models")
            || norm.contains("/kora_vault/sd_models")
            || norm.contains("/rona_vault/llm_models")
            || norm.contains("/kora_vault/llm_models")
            || norm.contains("/joiplay/")
            || norm.contains("/gamenative/")
            || norm.contains("/app_asar/")
            || norm.contains("/nw_pkg/")
            || norm.contains("/kora_fonts/")
            || norm.contains("/risu_ota/")
            || norm.contains("/kora_web_ota/")
            || norm.contains("/risuai/")
            || norm.contains("/kora_locale/")
            || norm.contains("/locale_fixed/")
            || norm.contains("/www/img/")
            || norm.contains("/img/pictures")
            || norm.contains("/img/characters")
            || norm.contains("/img/faces")
            || norm.contains("/img/tilesets")
            || norm.contains("/img/enemies")
            || norm.contains("/img/battlebacks")
            || norm.contains("/img/parallaxes")
            || norm.contains("/img/system")
            || norm.contains("/img/titles")
            || norm.contains("/img/animations")
            || norm.contains("/img/sv_actors")
            || norm.contains("/img/sv_enemies")
            || norm.contains("/data/fgimage")
            || norm.contains("/data/bgimage")
            || norm.contains("/data/image")
            || norm.contains("/data/others")
            || norm.contains("/graphics/")
            || norm.contains("/streamingassets/")
            || norm.contains("_data/")
            || norm.contains("/resources/app/");
    }

    private Set<String> loadExcludedGameRootsCanonical(Context ctx) {
        Set<String> roots = new HashSet<>();
        try {
            File filesDir = ctx.getFilesDir();
            File downloadsPub = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            File picturesPub = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES);
            File[] staticDirs = new File[] {
                getKoraVaultGamesDir(ctx),
                getLegacyKoraVaultGamesDir(ctx),
                getKoraVaultSdModelsDir(ctx),
                getLegacyKoraVaultSdModelsDir(ctx),
                getKoraVaultLlmModelsDir(ctx),
                getLegacyKoraVaultLlmModelsDir(ctx),
                new File(filesDir, ".rpgmaker_games"),
                new File(filesDir, "rpgmaker_games"),
                new File(filesDir, "risu_ota"),
                new File(filesDir, "kora_web_ota"),
                new File(filesDir, "kora_fonts"),
                new File(downloadsPub, "KoraPcGames"),
                new File(downloadsPub, ".KoraGames"),
                new File(downloadsPub, "KoraGames"),
                new File(downloadsPub, "RisuAI"),
                new File(downloadsPub, "KoraSaved"),
                new File(picturesPub, "KoraSaved")
            };
            for (File d : staticDirs) {
                try {
                    if (d != null) roots.add(d.getCanonicalPath().toLowerCase(Locale.ROOT));
                } catch (Throwable ignored) {}
            }
            JSONArray reg = loadRpgMakerRegistry();
            for (int i = 0; i < reg.length(); i++) {
                JSONObject item = reg.optJSONObject(i);
                if (item == null) continue;
                String[] keys = new String[] { "rootPath", "managedDirPath" };
                for (String key : keys) {
                    String p = item.optString(key, "").trim();
                    if (p.isEmpty()) continue;
                    try {
                        roots.add(new File(p).getCanonicalPath().toLowerCase(Locale.ROOT));
                    } catch (Throwable ignored) {
                        roots.add(p.replace('\\', '/').toLowerCase(Locale.ROOT));
                    }
                }
            }
        } catch (Throwable ignored) {}
        return roots;
    }

    private static boolean isPathUnderAnyCanonicalRoot(String pathOrCanon, Set<String> canonicalRoots) {
        if (pathOrCanon == null || pathOrCanon.isEmpty() || canonicalRoots == null || canonicalRoots.isEmpty()) {
            return false;
        }
        String norm = pathOrCanon.replace('\\', '/').toLowerCase(Locale.ROOT);
        while (norm.length() > 1 && norm.endsWith("/")) {
            norm = norm.substring(0, norm.length() - 1);
        }
        for (String root : canonicalRoots) {
            if (root == null || root.isEmpty()) continue;
            if (norm.equals(root) || norm.startsWith(root + "/")) {
                return true;
            }
        }
        return false;
    }

    private static boolean isFileUnderAnyCanonicalRoot(File file, Set<String> canonicalRoots) {
        if (file == null || canonicalRoots == null || canonicalRoots.isEmpty()) return false;
        try {
            if (isPathUnderAnyCanonicalRoot(file.getCanonicalPath(), canonicalRoots)) return true;
        } catch (Throwable ignored) {}
        return isPathUnderAnyCanonicalRoot(file.getAbsolutePath(), canonicalRoots);
    }

    private static boolean isLikelyGameProjectDir(File dir) {
        if (dir == null || !dir.isDirectory()) return false;
        if (new File(dir, "Game.exe").isFile()
            || new File(dir, "UnityPlayer.dll").isFile()
            || new File(dir, "Game.rgss3a").isFile()
            || new File(dir, "Game.rgss2a").isFile()
            || new File(dir, "Game.rgssad").isFile()
            || new File(dir, "package.json").isFile()
            || new File(dir, "index.html").isFile()
            || new File(dir, "tyrano").isDirectory()
            || new File(dir, "www").isDirectory()
            || new File(new File(dir, "data"), "System.json").isFile()) {
            return true;
        }
        return false;
    }

    private static boolean hasNoMediaInAncestry(File file, File stopRoot) {
        if (file == null) return false;
        File cur = file.isDirectory() ? file : file.getParentFile();
        String stopPath = stopRoot != null ? stopRoot.getAbsolutePath() : null;
        int guard = 0;
        while (cur != null && guard < 12) {
            if (new File(cur, ".nomedia").isFile()) return true;
            if (stopPath != null && cur.getAbsolutePath().equals(stopPath)) break;
            cur = cur.getParentFile();
            guard++;
        }
        return false;
    }

    private static boolean isAllowedGeneratedMediaStorePath(
        String relPathLower,
        String nameLower,
        boolean isOwnedByThisApp,
        Set<String> excludedRoots
    ) {
        String normRel = relPathLower != null ? relPathLower.replace('\\', '/').toLowerCase(Locale.ROOT) : "";
        if (isExcludedGalleryMediaPath(normRel)) return false;
        if (excludedRoots != null && !normRel.isEmpty()) {
            if (isPathUnderAnyCanonicalRoot(normRel, excludedRoots)) return false;
            String extRoot = Environment.getExternalStorageDirectory() != null
                ? Environment.getExternalStorageDirectory().getAbsolutePath().replace('\\', '/').toLowerCase(Locale.ROOT)
                : "/storage/emulated/0";
            if (!normRel.startsWith("/") && isPathUnderAnyCanonicalRoot(extRoot + "/" + normRel, excludedRoots)) {
                return false;
            }
        }
        if (normRel.contains("ronaai") || normRel.contains("korastudio")) {
            return true;
        }
        if (nameLower != null && (
            nameLower.startsWith("webui")
            || nameLower.startsWith("comfyui")
            || nameLower.startsWith("rona_gen")
            || nameLower.startsWith("kora_gen")
        )) {
            return true;
        }
        if (isOwnedByThisApp) {
            // Only accept app-owned MediaStore rows saved inside genuine media album roots,
            // never arbitrary Download/<game>/ or Documents/ or unpacked game directories.
            String trimmed = normRel.replaceAll("^/+", "");
            if (trimmed.equals("pictures/") || trimmed.equals("pictures")
                || trimmed.startsWith("pictures/ronaai")
                || trimmed.startsWith("pictures/korastudio")
                || trimmed.startsWith("dcim/ronaai")
                || trimmed.startsWith("dcim/korastudio")
                || trimmed.equals("movies/") || trimmed.equals("movies")
                || trimmed.startsWith("movies/ronaai")
                || trimmed.startsWith("movies/korastudio")
                || trimmed.startsWith("download/ronaai")
                || trimmed.startsWith("download/korastudio")) {
                return true;
            }
        }
        return false;
    }

    private void collectDirectoryGalleryCandidates(
        File dir,
        String source,
        int depth,
        long minSizeBytes,
        boolean allowNoMedia,
        Map<String, ExternalGalleryCandidate> dedup,
        Set<String> seenCandidatePaths,
        Set<String> seenCandidateNameSizes,
        Set<String> excludedRoots
    ) {
        if (dir == null || !dir.exists() || !dir.isDirectory() || depth > 4) return;
        if (isFileUnderAnyCanonicalRoot(dir, excludedRoots)) return;
        if (isExcludedGalleryMediaPath(dir.getAbsolutePath().toLowerCase(Locale.ROOT))) return;
        if (depth > 0 && ((!allowNoMedia && new File(dir, ".nomedia").isFile()) || isLikelyGameProjectDir(dir))) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (child == null) continue;
            if (child.isDirectory()) {
                String dn = child.getName().toLowerCase(Locale.ROOT);
                if (!dn.startsWith(".") && !GALLERY_SKIP_DIRS.contains(dn)) {
                    collectDirectoryGalleryCandidates(
                        child, source, depth + 1, minSizeBytes, allowNoMedia, dedup,
                        seenCandidatePaths, seenCandidateNameSizes, excludedRoots
                    );
                }
            } else if (child.isFile() && isSupportedGalleryMediaName(child.getName())) {
                String fnLower = child.getName().toLowerCase(Locale.ROOT);
                if (fnLower.contains("thumb") || fnLower.contains("_icon") || fnLower.startsWith("icon_")) {
                    continue;
                }
                long size = child.length();
                if (size < minSizeBytes) continue;
                String canonPath;
                try {
                    canonPath = child.getCanonicalPath().replace('\\', '/').toLowerCase(Locale.ROOT);
                } catch (Throwable ignored) {
                    canonPath = child.getAbsolutePath().replace('\\', '/').toLowerCase(Locale.ROOT);
                }
                String nameSizeKey = fnLower + ":" + size;
                if (seenCandidatePaths.contains(canonPath) || seenCandidateNameSizes.contains(nameSizeKey)) {
                    continue;
                }
                String id = buildExternalGalleryId(source, child.getName(), size);
                if (!dedup.containsKey(id)) {
                    seenCandidatePaths.add(canonPath);
                    seenCandidateNameSizes.add(nameSizeKey);
                    dedup.put(id, new ExternalGalleryCandidate(
                        id, source, child.getName(), guessMediaMime(child.getName()),
                        child.lastModified(), size, 0, 0, null, child
                    ));
                }
            }
        }
    }

    private byte[] readGalleryCandidateBytes(ExternalGalleryCandidate cand, String[] outMime, int[] outDims) throws IOException {
        if (cand == null) return null;
        Context ctx = getContext();
        if (cand.contentUri != null) {
            if (ctx == null) return null;
        } else {
            if (cand.file == null || !cand.file.exists() || !cand.file.isFile() || !cand.file.canRead()) {
                return null;
            }
        }
        byte[] raw;
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (InputStream is = cand.contentUri != null
                ? ctx.getContentResolver().openInputStream(cand.contentUri)
                : new FileInputStream(cand.file)) {
            if (is == null) return null;
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) != -1) {
                baos.write(buf, 0, n);
            }
        }
        raw = baos.toByteArray();
        if (raw.length == 0) return null;

        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(raw, 0, raw.length, bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            return null;
        }
        outDims[0] = bounds.outWidth;
        outDims[1] = bounds.outHeight;
        // Keep original bytes when <= 16MB; downscale huge PNGs (>16MB) to JPEG 92% to protect WebView bridge RAM
        if (raw.length <= 16 * 1024 * 1024) {
            outMime[0] = cand.mime != null && !cand.mime.isEmpty() ? cand.mime : guessImageMime(cand.fileName);
            return raw;
        }
        try {
            int maxSide = Math.max(bounds.outWidth, bounds.outHeight);
            BitmapFactory.Options decOpts = new BitmapFactory.Options();
            decOpts.inSampleSize = maxSide > 2048 ? Math.max(2, maxSide / 2048) : 1;
            Bitmap bmp = BitmapFactory.decodeByteArray(raw, 0, raw.length, decOpts);
            if (bmp == null) {
                outMime[0] = cand.mime != null ? cand.mime : "image/png";
                return raw;
            }
            try {
                outDims[0] = bmp.getWidth();
                outDims[1] = bmp.getHeight();
                ByteArrayOutputStream jpgOut = new ByteArrayOutputStream();
                bmp.compress(Bitmap.CompressFormat.JPEG, 92, jpgOut);
                outMime[0] = "image/jpeg";
                return jpgOut.toByteArray();
            } finally {
                bmp.recycle();
            }
        } catch (Throwable ignored) {
            return null;
        }
    }

    @PluginMethod
    public void scanExternalGalleryImages(PluginCall call) {
        final Set<String> existingIds = new HashSet<>();
        JSArray existingArr = call.getArray("existingIds");
        if (existingArr != null) {
            for (int i = 0; i < existingArr.length(); i++) {
                String id = existingArr.optString(i, "");
                if (!id.isEmpty()) existingIds.add(id);
            }
        }
        final Set<String> existingHashes = new HashSet<>();
        JSArray existingHashesArr = call.getArray("existingHashes");
        if (existingHashesArr != null) {
            for (int i = 0; i < existingHashesArr.length(); i++) {
                String h = existingHashesArr.optString(i, "").trim().toLowerCase(Locale.ROOT);
                if (!h.isEmpty()) existingHashes.add(h);
            }
        }
        final Set<String> existingFileKeys = new HashSet<>();
        JSArray existingFileKeysArr = call.getArray("existingFileKeys");
        if (existingFileKeysArr != null) {
            for (int i = 0; i < existingFileKeysArr.length(); i++) {
                String fk = existingFileKeysArr.optString(i, "").trim();
                if (!fk.isEmpty()) existingFileKeys.add(fk);
            }
        }
        final JSArray existingItemsArr = call.getArray("existingItems");
        final int limit = Math.max(1, Math.min(200, safeInt(call, "limit", 48)));

        FILE_SAVE_EXECUTOR.execute(() -> {
            try {
                Context ctx = getContext();
                if (ctx == null) {
                    JSObject emptyRet = new JSObject();
                    emptyRet.put("images", new JSArray());
                    emptyRet.put("pruneIds", new JSArray());
                    emptyRet.put("scannedCount", 0);
                    emptyRet.put("hasMore", false);
                    call.resolve(emptyRet);
                    return;
                }
                Set<String> tombstoneIds = RonaGallerySyncStore.loadGallerySyncSet(ctx, RonaVaultContract.KEY_TOMBSTONE_IDS);
                Set<String> tombstoneHashes = RonaGallerySyncStore.loadGallerySyncSet(ctx, RonaVaultContract.KEY_TOMBSTONE_HASHES);
                Set<String> tombstoneFileKeys = RonaGallerySyncStore.loadGallerySyncSet(ctx, RonaVaultContract.KEY_TOMBSTONE_FILE_KEYS);

                Map<String, ExternalGalleryCandidate> dedup = new LinkedHashMap<>();
                Set<String> seenCandidatePaths = new HashSet<>();
                Set<String> seenCandidateNameSizes = new HashSet<>();
                Set<String> excludedRoots = loadExcludedGameRootsCanonical(ctx);

                // Scan ONLY RONA's private output vault (rona_vault/gallery + legacy kora_vault/gallery)
                // Never scan public MediaStore or Pictures/RonaAI to keep user device gallery & private vault strictly separated.
                File filesDir = ctx.getFilesDir();
                File vaultGalleryDir = getKoraVaultGalleryDir(ctx);
                File legacyVaultGalleryDir = getLegacyKoraVaultGalleryDir(ctx);

                File[] webuiDirs = new File[] {
                    vaultGalleryDir,
                    legacyVaultGalleryDir
                };
                for (File d : webuiDirs) {
                    collectDirectoryGalleryCandidates(
                        d, "webui", 0, 4096L, true, dedup,
                        seenCandidatePaths, seenCandidateNameSizes, excludedRoots
                    );
                }

                // Purge leaked game-asset entries or vanished private-vault files from IndexedDB ONLY (never touch disk)
                JSArray pruneIdsArr = new JSArray();
                List<File> privateGalleryRoots = Arrays.asList(
                    vaultGalleryDir,
                    legacyVaultGalleryDir,
                    new File(filesDir, "kora_gallery_videos"),
                    new File(filesDir, RonaVaultContract.GALLERY_QUEUE_DIR)
                );
                if (existingItemsArr != null && existingItemsArr.length() > 0) {
                    for (int i = 0; i < existingItemsArr.length(); i++) {
                        try {
                            JSONObject itemObj = existingItemsArr.optJSONObject(i);
                            if (itemObj == null) continue;
                            String itemId = itemObj.optString("id", "").trim();
                            if (itemId.isEmpty()) continue;
                            existingIds.add(itemId);

                            String itemHash = itemObj.optString("contentHash", "").trim().toLowerCase(Locale.ROOT);
                            if (!itemHash.isEmpty()) existingHashes.add(itemHash);
                            String itemFileName = itemObj.optString("fileName", "").trim();
                            long itemFileSize = itemObj.optLong("fileSize", 0L);
                            if (!itemFileName.isEmpty() && itemFileSize > 0L) {
                                existingFileKeys.add(new File(itemFileName).getName().toLowerCase(Locale.ROOT) + ":" + itemFileSize);
                            }
                            String nativePath = itemObj.optString("nativePath", "").trim();
                            if (!nativePath.isEmpty()) {
                                existingFileKeys.add("path:" + nativePath.replace('\\', '/').toLowerCase(Locale.ROOT));
                            }
                            String mediaUri = itemObj.optString("mediaUri", "").trim();
                            if (!mediaUri.isEmpty()) {
                                existingFileKeys.add("uri:" + mediaUri);
                            }

                            // Only inspect auto-scanned external items for game-asset pruning or missing private-vault files
                            if (!itemId.startsWith("ext-webui-")) {
                                continue;
                            }
                            if (dedup.containsKey(itemId)) {
                                continue;
                            }
                            boolean shouldPrune = false;

                            if (!nativePath.isEmpty()) {
                                File nf = new File(nativePath);
                                if (isExcludedGalleryMediaPath(nativePath.toLowerCase(Locale.ROOT))
                                    || isFileUnderAnyCanonicalRoot(nf, excludedRoots)
                                    || (isWithinAllowedGalleryRoots(nf, privateGalleryRoots) && !nf.exists())) {
                                    shouldPrune = true;
                                }
                            }

                            if (shouldPrune) {
                                pruneIdsArr.put(itemId);
                            }
                        } catch (Throwable ignored) {
                            // Never let a single malformed entry break gallery sync
                        }
                    }
                }

                List<ExternalGalleryCandidate> all = new ArrayList<>(dedup.values());
                Collections.sort(all, (a, b) -> Long.compare(b.modifiedMs, a.modifiedMs));

                JSArray imagesArr = new JSArray();
                int remainingNew = 0;
                long batchBytes = 0L;
                for (ExternalGalleryCandidate cand : all) {
                    if (cand == null || cand.id == null) continue;
                    String candNameLower = cand.fileName != null ? cand.fileName.toLowerCase(Locale.ROOT) : "";
                    String candNameSizeKey = (!candNameLower.isEmpty() && cand.sizeBytes > 0L)
                        ? (candNameLower + ":" + cand.sizeBytes)
                        : "";
                    String candPathKey = cand.file != null
                        ? ("path:" + cand.file.getAbsolutePath().replace('\\', '/').toLowerCase(Locale.ROOT))
                        : "";
                    String candUriKey = cand.contentUri != null ? ("uri:" + cand.contentUri.toString()) : "";

                    if (existingIds.contains(cand.id)
                        || tombstoneIds.contains(cand.id)
                        || (!candNameSizeKey.isEmpty() && (existingFileKeys.contains(candNameSizeKey) || tombstoneFileKeys.contains(candNameSizeKey)))
                        || (!candPathKey.isEmpty() && (existingFileKeys.contains(candPathKey) || tombstoneFileKeys.contains(candPathKey)))
                        || (!candUriKey.isEmpty() && (existingFileKeys.contains(candUriKey) || tombstoneFileKeys.contains(candUriKey)))) {
                        continue;
                    }
                    if (imagesArr.length() >= limit || (imagesArr.length() > 0 && batchBytes >= GALLERY_BRIDGE_BATCH_MAX_BYTES)) {
                        remainingNew++;
                        continue;
                    }
                    try {
                        boolean isVid = (cand.mime != null && cand.mime.toLowerCase(Locale.ROOT).startsWith("video/"))
                            || isSupportedGalleryVideoName(cand.fileName);
                        JSObject item = new JSObject();
                        item.put("id", cand.id);
                        item.put("source", cand.source);
                        item.put("fileName", cand.fileName != null ? cand.fileName : "");
                        item.put("mediaUri", cand.contentUri != null ? cand.contentUri.toString() : "");
                        item.put("model", "WebUI 브라우저");
                        item.put("createdAt", formatIsoUtc(cand.modifiedMs));
                        if (cand.sizeBytes > 0L) item.put("fileSize", cand.sizeBytes);
                        if (isVid) {
                            File localVid = ensureLocalVideoFile(ctx, cand);
                            if (localVid == null || !localVid.exists()) continue;
                            int[] vDims = new int[] { cand.width, cand.height };
                            double[] vDur = new double[] { 0.0 };
                            String thumbDataUrl = extractVideoMetadataAndThumb(localVid, vDims, vDur);
                            item.put("mediaType", "video");
                            item.put("mimeType", cand.mime != null && !cand.mime.isEmpty() ? cand.mime : guessMediaMime(cand.fileName));
                            item.put("thumbnailDataUrl", thumbDataUrl);
                            item.put("dataUrl", thumbDataUrl);
                            item.put("prompt", cand.fileName != null ? cand.fileName : "WebUI 생성 영상");
                            item.put("width", vDims[0] > 0 ? vDims[0] : 720);
                            item.put("height", vDims[1] > 0 ? vDims[1] : 1280);
                            if (vDur[0] > 0.0) item.put("durationSec", vDur[0]);
                            item.put("nativePath", localVid.getAbsolutePath());
                            if (cand.sizeBytes <= 0L) item.put("fileSize", localVid.length());
                            batchBytes += thumbDataUrl != null ? thumbDataUrl.length() : 0L;
                        } else {
                            String[] outMime = new String[] { cand.mime };
                            int[] outDims = new int[] { cand.width, cand.height };
                            byte[] bytes = readGalleryCandidateBytes(cand, outMime, outDims);
                            if (bytes == null || bytes.length == 0) continue;
                            String contentHash = sha256HexBytes(bytes);
                            if (!contentHash.isEmpty() && (existingHashes.contains(contentHash) || tombstoneHashes.contains(contentHash))) {
                                continue;
                            }
                            if (!contentHash.isEmpty()) existingHashes.add(contentHash);
                            String b64 = android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP);
                            item.put("mediaType", "image");
                            item.put("mimeType", outMime[0]);
                            item.put("dataUrl", "data:" + outMime[0] + ";base64," + b64);
                            item.put("prompt", cand.fileName != null ? cand.fileName : "WebUI 생성 이미지");
                            item.put("width", outDims[0] > 0 ? outDims[0] : 1024);
                            item.put("height", outDims[1] > 0 ? outDims[1] : 1024);
                            item.put("nativePath", cand.file != null ? cand.file.getAbsolutePath() : "");
                            if (!contentHash.isEmpty()) item.put("contentHash", contentHash);
                            batchBytes += bytes.length;
                        }
                        existingIds.add(cand.id);
                        if (!candNameSizeKey.isEmpty()) existingFileKeys.add(candNameSizeKey);
                        if (!candPathKey.isEmpty()) existingFileKeys.add(candPathKey);
                        if (!candUriKey.isEmpty()) existingFileKeys.add(candUriKey);
                        imagesArr.put(item);
                    } catch (Throwable ignored) {
                        // Skip unreadable or OOM-prone media cleanly
                    }
                }

                JSObject ret = new JSObject();
                ret.put("images", imagesArr);
                ret.put("pruneIds", pruneIdsArr);
                ret.put("scannedCount", all.size());
                ret.put("hasMore", remainingNew > 0);
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("외부 갤러리 스캔 실패: " + e.getMessage());
            }
        });
    }

    private boolean isWithinAllowedGalleryRoots(File file, List<File> roots) {
        if (file == null) return false;
        try {
            String target = file.getCanonicalPath();
            for (File root : roots) {
                if (root == null) continue;
                String r = root.getCanonicalPath();
                if (target.equals(r) || target.startsWith(r + File.separator)) {
                    return true;
                }
            }
        } catch (Exception ignored) {
            // Ignore
        }
        return false;
    }

    private int deleteMatchingGalleryFilesInDir(
        File dir,
        String source,
        int depth,
        boolean allowNoMedia,
        Set<String> targetIds,
        Set<String> targetFileNames,
        Set<String> targetHashes,
        Set<String> targetFileKeys,
        List<String> deletedPublicPaths,
        Set<String> excludedRoots
    ) {
        if (dir == null || !dir.exists() || !dir.isDirectory() || depth > 4) return 0;
        if (isFileUnderAnyCanonicalRoot(dir, excludedRoots)) return 0;
        if (isExcludedGalleryMediaPath(dir.getAbsolutePath())) return 0;
        if ((!allowNoMedia && new File(dir, ".nomedia").exists()) || isLikelyGameProjectDir(dir)) return 0;
        File[] children = dir.listFiles();
        if (children == null) return 0;
        int deleted = 0;
        for (File child : children) {
            if (child == null) continue;
            if (child.isDirectory()) {
                String dn = child.getName().toLowerCase(Locale.ROOT);
                if (!dn.startsWith(".")
                        && !GALLERY_SKIP_DIRS.contains(dn)
                        && !isFileUnderAnyCanonicalRoot(child, excludedRoots)
                        && !isExcludedGalleryMediaPath(child.getAbsolutePath())
                        && (allowNoMedia || !new File(child, ".nomedia").exists())
                        && !isLikelyGameProjectDir(child)) {
                    deleted += deleteMatchingGalleryFilesInDir(
                        child, source, depth + 1, allowNoMedia, targetIds, targetFileNames,
                        targetHashes, targetFileKeys, deletedPublicPaths, excludedRoots
                    );
                }
            } else if (child.isFile() && isSupportedGalleryMediaName(child.getName())) {
                if (isFileUnderAnyCanonicalRoot(child, excludedRoots)
                        || isExcludedGalleryMediaPath(child.getAbsolutePath())) {
                    continue;
                }
                long size = child.length();
                String id = buildExternalGalleryId(source, child.getName(), size);
                String nameLower = child.getName().toLowerCase(Locale.ROOT);
                String nameSizeKey = size > 0L ? (nameLower + ":" + size) : "";
                String pathKey = "path:" + child.getAbsolutePath().replace('\\', '/').toLowerCase(Locale.ROOT);
                String fileHash = "";
                boolean matched = targetIds.contains(id)
                    || (!nameSizeKey.isEmpty() && targetFileKeys.contains(nameSizeKey))
                    || targetFileKeys.contains(pathKey);
                if (!matched && !targetHashes.isEmpty()) {
                    fileHash = sha256HexFile(child, 32L * 1024L * 1024L);
                    if (!fileHash.isEmpty() && targetHashes.contains(fileHash)) {
                        matched = true;
                    }
                }
                if (matched) {
                    if (fileHash.isEmpty()) {
                        fileHash = sha256HexFile(child, 32L * 1024L * 1024L);
                    }
                    if (!fileHash.isEmpty()) targetHashes.add(fileHash);
                    if (!nameSizeKey.isEmpty()) targetFileKeys.add(nameSizeKey);
                    targetFileKeys.add(pathKey);
                    String abs = child.getAbsolutePath();
                    if (child.delete()) {
                        deleted++;
                        deletedPublicPaths.add(abs);
                    }
                }
            }
        }
        return deleted;
    }

    @PluginMethod
    public void deleteExternalGalleryImages(PluginCall call) {
        final JSArray itemsArr = call.getArray("items");
        if (itemsArr == null || itemsArr.length() == 0) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("deletedFiles", 0);
            ret.put("deletedMediaRows", 0);
            call.resolve(ret);
            return;
        }

        IO_EXECUTOR.execute(() -> {
            int deletedFiles = 0;
            int deletedMediaRows = 0;
            try {
                Context ctx = getContext();
                if (ctx == null) {
                    call.reject("안드로이드 컨텍스트를 찾을 수 없습니다.");
                    return;
                }
                Set<String> targetIds = new HashSet<>();
                Set<String> targetIdsLower = new HashSet<>();
                Set<String> targetNativePaths = new HashSet<>();
                Set<String> targetMediaUris = new HashSet<>();
                Set<String> targetHashes = new HashSet<>();
                Set<String> targetFileKeys = new HashSet<>();

                for (int i = 0; i < itemsArr.length(); i++) {
                    JSONObject obj = itemsArr.optJSONObject(i);
                    if (obj == null) continue;
                    String id = obj.optString("id", "").trim();
                    String fileName = obj.optString("fileName", "").trim();
                    String nativePath = obj.optString("nativePath", "").trim();
                    String mediaUri = obj.optString("mediaUri", "").trim();
                    String contentHash = obj.optString("contentHash", "").trim().toLowerCase(Locale.ROOT);
                    long fileSize = obj.optLong("fileSize", 0L);
                    if (!id.isEmpty()) {
                        targetIds.add(id);
                        targetIdsLower.add(id.toLowerCase(Locale.ROOT));
                    }
                    if (!contentHash.isEmpty()) targetHashes.add(contentHash);
                    if (!fileName.isEmpty()) {
                        String baseLower = new File(fileName).getName().toLowerCase(Locale.ROOT);
                        if (fileSize > 0L) targetFileKeys.add(baseLower + ":" + fileSize);
                    }
                    if (!nativePath.isEmpty()) {
                        targetNativePaths.add(nativePath);
                        String baseLower = new File(nativePath).getName().toLowerCase(Locale.ROOT);
                        targetFileKeys.add("path:" + nativePath.replace('\\', '/').toLowerCase(Locale.ROOT));
                        if (fileSize > 0L) targetFileKeys.add(baseLower + ":" + fileSize);
                    }
                    if (!mediaUri.isEmpty()) {
                        targetMediaUris.add(mediaUri);
                        targetFileKeys.add("uri:" + mediaUri);
                    }
                }

                File filesDir = ctx.getFilesDir();
                File vaultGalleryDir = getKoraVaultGalleryDir(ctx);
                File legacyVaultGalleryDir = getLegacyKoraVaultGalleryDir(ctx);
                File vidCacheDir = new File(filesDir, "kora_gallery_videos");
                File queueDir = new File(filesDir, RonaVaultContract.GALLERY_QUEUE_DIR);

                // Strictly delete ONLY from RONA's private vaults / internal gallery dirs.
                // Never delete user-downloaded copies in public Pictures/RonaAI or Movies/RonaAI, nor MediaStore rows.
                List<File> allowedRoots = Arrays.asList(
                    vaultGalleryDir,
                    legacyVaultGalleryDir,
                    vidCacheDir,
                    queueDir
                );

                Set<String> excludedRoots = loadExcludedGameRootsCanonical(ctx);
                List<String> deletedVaultPaths = new ArrayList<>();

                // 1. Delete exact nativePaths within RONA private gallery vault roots (never touching public albums or game dirs)
                for (String path : targetNativePaths) {
                    try {
                        File f = new File(path);
                        if (isExcludedGalleryMediaPath(path.toLowerCase(Locale.ROOT))
                            || isFileUnderAnyCanonicalRoot(f, excludedRoots)) {
                            continue;
                        }
                        if (isWithinAllowedGalleryRoots(f, allowedRoots)) {
                            if (f.exists() && f.isFile()) {
                                long len = f.length();
                                if (len > 0L) {
                                    targetFileKeys.add(f.getName().toLowerCase(Locale.ROOT) + ":" + len);
                                }
                                targetFileKeys.add("path:" + f.getAbsolutePath().replace('\\', '/').toLowerCase(Locale.ROOT));
                                String fHash = sha256HexFile(f, 32L * 1024L * 1024L);
                                if (!fHash.isEmpty()) targetHashes.add(fHash);
                                if (f.delete()) {
                                    deletedFiles++;
                                }
                            }
                            deletedVaultPaths.add(f.getAbsolutePath());
                        }
                    } catch (Throwable ignored) {
                        // Ignore
                    }
                }

                // 2. Delete matching files in private WebUI vault and internal cache/queue dirs
                File[] webuiDirs = new File[] {
                    vaultGalleryDir,
                    legacyVaultGalleryDir
                };
                for (File d : webuiDirs) {
                    deletedFiles += deleteMatchingGalleryFilesInDir(
                        d, "webui", 0, true, targetIds, Collections.emptySet(),
                        targetHashes, targetFileKeys, deletedVaultPaths, excludedRoots
                    );
                }

                if (vidCacheDir.exists() && vidCacheDir.isDirectory()) {
                    File[] vFiles = vidCacheDir.listFiles();
                    if (vFiles != null) {
                        for (File vf : vFiles) {
                            String vNameLower = vf.getName().toLowerCase(Locale.ROOT);
                            String baseId = vNameLower.replaceFirst("\\.[^.]+$", "");
                            String nameSizeKey = vf.length() > 0L ? (vNameLower + ":" + vf.length()) : "";
                            String pathKey = "path:" + vf.getAbsolutePath().replace('\\', '/').toLowerCase(Locale.ROOT);
                            if (targetIdsLower.contains(baseId)
                                    || targetFileKeys.contains(pathKey)
                                    || (!nameSizeKey.isEmpty() && targetFileKeys.contains(nameSizeKey))) {
                                String fHash = sha256HexFile(vf, 32L * 1024L * 1024L);
                                if (!fHash.isEmpty()) targetHashes.add(fHash);
                                if (vf.length() > 0L) targetFileKeys.add(vNameLower + ":" + vf.length());
                                if (vf.delete()) deletedFiles++;
                            }
                        }
                    }
                }

                if (queueDir.exists() && queueDir.isDirectory()) {
                    File[] qFiles = queueDir.listFiles();
                    if (qFiles != null) {
                        for (File qf : qFiles) {
                            String qNameLower = qf.getName().toLowerCase(Locale.ROOT);
                            String baseId = qNameLower.replaceFirst("\\.[^.]+$", "");
                            String pathKey = "path:" + qf.getAbsolutePath().replace('\\', '/').toLowerCase(Locale.ROOT);
                            String nameSizeKey = qf.length() > 0L ? (qNameLower + ":" + qf.length()) : "";
                            if (targetIdsLower.contains(baseId)
                                    || targetFileKeys.contains(pathKey)
                                    || (!nameSizeKey.isEmpty() && targetFileKeys.contains(nameSizeKey))) {
                                if (!qNameLower.endsWith(".json")) {
                                    String fHash = sha256HexFile(qf, 32L * 1024L * 1024L);
                                    if (!fHash.isEmpty()) targetHashes.add(fHash);
                                    if (qf.length() > 0L) targetFileKeys.add(qNameLower + ":" + qf.length());
                                }
                                if (qf.delete()) deletedFiles++;
                            }
                        }
                    }
                }

                // Persist native tombstones so deleted items never resurrect in KORA Unified Gallery
                RonaGallerySyncStore.recordNativeGalleryTombstones(ctx, targetIds, targetHashes, targetFileKeys);

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("deletedFiles", deletedFiles);
                ret.put("deletedMediaRows", deletedMediaRows);
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("원본 이미지 삭제 실패: " + e.getMessage());
            }
        });
    }

    private String normalizeGalleryLocalFilePath(String rawPath) {
        if (rawPath == null) return "";
        String trimmed = rawPath.trim();
        if (trimmed.isEmpty()) return "";
        if (trimmed.startsWith("file://")) {
            try {
                Uri parsed = Uri.parse(trimmed);
                String decoded = parsed != null ? parsed.getPath() : null;
                if (decoded != null && !decoded.trim().isEmpty()) {
                    return decoded.trim();
                }
            } catch (Throwable ignored) {
                return "";
            }
        }
        int capIdx = trimmed.indexOf("/_capacitor_file_");
        if (capIdx >= 0) {
            String after = trimmed.substring(capIdx + "/_capacitor_file_".length());
            int qIdx = after.indexOf('?');
            if (qIdx >= 0) after = after.substring(0, qIdx);
            int hIdx = after.indexOf('#');
            if (hIdx >= 0) after = after.substring(0, hIdx);
            try {
                String decoded = Uri.decode(after);
                if (decoded != null && !decoded.trim().isEmpty()) {
                    return decoded.startsWith("/") ? decoded.trim() : ("/" + decoded.trim());
                }
            } catch (Throwable ignored) {
                return "";
            }
        }
        return trimmed;
    }

    private File resolveAllowedGalleryReadFile(Context ctx, String rawPath) {
        if (ctx == null || rawPath == null || rawPath.trim().isEmpty()) return null;
        try {
            String normalizedPath = normalizeGalleryLocalFilePath(rawPath);
            if (normalizedPath.isEmpty()) return null;
            File target = new File(normalizedPath).getCanonicalFile();
            if (!target.exists() || !target.isFile()) return null;
            List<File> allowedRoots = new ArrayList<>();
            File filesDir = ctx.getFilesDir();
            if (filesDir != null) {
                allowedRoots.add(new File(filesDir, "kora_gallery_videos"));
                allowedRoots.add(new File(filesDir, "rona_generated_videos"));
                allowedRoots.add(new File(filesDir, "rona_generated_images"));
                allowedRoots.add(new File(filesDir, "results"));
                allowedRoots.add(new File(filesDir, RonaVaultContract.GALLERY_QUEUE_DIR));
            }
            File cacheDir = ctx.getCacheDir();
            if (cacheDir != null) {
                allowedRoots.add(new File(cacheDir, "sd_output"));
                allowedRoots.add(cacheDir);
            }
            File extCacheDir = ctx.getExternalCacheDir();
            if (extCacheDir != null) {
                allowedRoots.add(extCacheDir);
            }
            File vaultGalleryDir = getKoraVaultGalleryDir(ctx);
            if (vaultGalleryDir != null) {
                allowedRoots.add(vaultGalleryDir);
            }
            File legacyVaultGalleryDir = getLegacyKoraVaultGalleryDir(ctx);
            if (legacyVaultGalleryDir != null) {
                allowedRoots.add(legacyVaultGalleryDir);
            }
            File vaultRoot = getKoraVaultRoot(ctx);
            if (vaultRoot != null) {
                allowedRoots.add(vaultRoot);
            }
            File extFiles = ctx.getExternalFilesDir(null);
            if (extFiles != null) {
                allowedRoots.add(extFiles);
            }
            for (String pubDir : new String[] {
                Environment.DIRECTORY_PICTURES,
                Environment.DIRECTORY_MOVIES,
                Environment.DIRECTORY_DCIM,
                Environment.DIRECTORY_DOWNLOADS
            }) {
                File pubRoot = Environment.getExternalStoragePublicDirectory(pubDir);
                if (pubRoot != null) {
                    allowedRoots.add(new File(pubRoot, "RonaAI"));
                    allowedRoots.add(new File(pubRoot, "KoraStudio"));
                    allowedRoots.add(new File(pubRoot, "KoraSaved"));
                }
            }
            String targetPath = target.getPath();
            for (File root : allowedRoots) {
                if (root == null) continue;
                String rootPath = root.getCanonicalPath();
                if (targetPath.equals(rootPath) || targetPath.startsWith(rootPath + File.separator)) {
                    return target;
                }
            }
        } catch (Throwable ignored) {
            return null;
        }
        return null;
    }

    private static long copyStreamToOutput(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[32768];
        long total = 0L;
        int n;
        while ((n = in.read(buf)) != -1) {
            out.write(buf, 0, n);
            total += n;
        }
        out.flush();
        return total;
    }

    @PluginMethod
    public void saveGalleryImagesToDevice(PluginCall call) {
        final JSArray itemsArr = call.getArray("items");
        if (itemsArr == null || itemsArr.length() == 0) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("savedCount", 0);
            call.resolve(ret);
            return;
        }

        IO_EXECUTOR.execute(() -> {
            int savedCount = 0;
            int failedCount = 0;
            String lastFailureCode = "";
            String lastFailureMessage = "";
            try {
                Context ctx = getContext();
                List<String> legacyScanPaths = new ArrayList<>();
                List<String> legacyScanMimes = new ArrayList<>();

                for (int i = 0; i < itemsArr.length(); i++) {
                    JSONObject obj = itemsArr.optJSONObject(i);
                    if (obj == null) {
                        failedCount++;
                        lastFailureCode = "INVALID_ITEM";
                        lastFailureMessage = "저장 대상 항목 정보가 올바르지 않습니다.";
                        continue;
                    }
                    String dataUrl = obj.optString("dataUrl", "").trim();
                    String fileName = obj.optString("fileName", "").trim();
                    String nativePath = obj.optString("nativePath", "").trim();
                    String mediaUri = obj.optString("mediaUri", "").trim();
                    String explicitMime = obj.optString("mimeType", "").trim().toLowerCase(Locale.ROOT);

                    String header = "";
                    boolean isVideoItem = explicitMime.startsWith("video/")
                        || dataUrl.toLowerCase(Locale.ROOT).startsWith("data:video/")
                        || isSupportedGalleryVideoName(fileName)
                        || isSupportedGalleryVideoName(nativePath);

                    // 1) Always prioritize local file path (nativePath, or file:/// / _capacitor_file_ URL)
                    File allowedSrcFile = !nativePath.isEmpty()
                        ? resolveAllowedGalleryReadFile(ctx, nativePath)
                        : null;
                    if (allowedSrcFile == null && !mediaUri.isEmpty() && mediaUri.toLowerCase(Locale.ROOT).startsWith("file://")) {
                        allowedSrcFile = resolveAllowedGalleryReadFile(ctx, mediaUri);
                    }
                    if (allowedSrcFile == null && !dataUrl.isEmpty() && (dataUrl.startsWith("file://") || dataUrl.contains("/_capacitor_file_"))) {
                        allowedSrcFile = resolveAllowedGalleryReadFile(ctx, dataUrl);
                    }

                    // 2) Next, resolve content:// mediaUri directly via ContentResolver
                    Uri safeMediaUri = null;
                    if (allowedSrcFile == null && !mediaUri.isEmpty()) {
                        try {
                            Uri parsedUri = Uri.parse(mediaUri);
                            String scheme = parsedUri != null && parsedUri.getScheme() != null
                                ? parsedUri.getScheme().toLowerCase(Locale.ROOT)
                                : "";
                            if ("content".equals(scheme)) {
                                safeMediaUri = parsedUri;
                            }
                        } catch (Throwable ignored) {
                            safeMediaUri = null;
                        }
                    }

                    // 3) Safe fallback to Base64 data: URL decoding
                    byte[] decodedDataUrlBytes = null;
                    if (allowedSrcFile == null && safeMediaUri == null) {
                        if (dataUrl.toLowerCase(Locale.ROOT).startsWith("data:")) {
                            int commaIdx = dataUrl.indexOf(',');
                            if (commaIdx > 0 && commaIdx < dataUrl.length() - 1) {
                                header = dataUrl.substring(0, commaIdx).toLowerCase(Locale.ROOT);
                                String b64 = dataUrl.substring(commaIdx + 1).trim();
                                try {
                                    decodedDataUrlBytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
                                } catch (IllegalArgumentException badB64) {
                                    decodedDataUrlBytes = null;
                                    lastFailureCode = "INVALID_BASE64";
                                    lastFailureMessage = "이미지 데이터 디코딩에 실패했습니다.";
                                }
                            } else {
                                lastFailureCode = "INVALID_DATA_URL";
                                lastFailureMessage = "이미지 데이터 형식이 올바르지 않습니다.";
                            }
                        }
                        if (decodedDataUrlBytes == null || decodedDataUrlBytes.length == 0) {
                            failedCount++;
                            if (lastFailureCode.isEmpty()) {
                                if (!nativePath.isEmpty()) {
                                    File rawCheck = new File(normalizeGalleryLocalFilePath(nativePath));
                                    if (!rawCheck.exists() || !rawCheck.isFile()) {
                                        lastFailureCode = "SOURCE_FILE_NOT_FOUND";
                                        lastFailureMessage = "원본 미디어 파일을 찾을 수 없습니다.";
                                    } else {
                                        lastFailureCode = "SOURCE_PATH_NOT_ALLOWED";
                                        lastFailureMessage = "허용되지 않은 저장 경로의 파일입니다.";
                                    }
                                } else if (!mediaUri.isEmpty()) {
                                    lastFailureCode = "UNSUPPORTED_MEDIA_URI";
                                    lastFailureMessage = "지원하지 않는 미디어 URI 형식입니다.";
                                } else if (!dataUrl.isEmpty()) {
                                    lastFailureCode = "NON_DATA_URL_SOURCE";
                                    lastFailureMessage = "직접 저장할 수 없는 URL 형식입니다.";
                                } else {
                                    lastFailureCode = "EMPTY_SOURCE";
                                    lastFailureMessage = "저장할 원본 경로 또는 이미지 데이터가 비어 있습니다.";
                                }
                            }
                            continue;
                        }
                    }

                    String probedMime = explicitMime;
                    if (probedMime.isEmpty() && safeMediaUri != null) {
                        try {
                            String resolvedType = ctx.getContentResolver().getType(safeMediaUri);
                            if (resolvedType != null) {
                                probedMime = resolvedType.trim().toLowerCase(Locale.ROOT);
                            }
                        } catch (Throwable ignored) {}
                    }
                    String nameForExt = !fileName.isEmpty()
                        ? fileName.toLowerCase(Locale.ROOT)
                        : (allowedSrcFile != null ? allowedSrcFile.getName().toLowerCase(Locale.ROOT) : "");

                    String mime = !probedMime.isEmpty() ? probedMime : "image/png";
                    String ext = "png";
                    if (isVideoItem || header.contains("video/") || mime.startsWith("video/")) {
                        if (mime.contains("webm") || header.contains("video/webm") || nameForExt.endsWith(".webm")) {
                            mime = "video/webm";
                            ext = "webm";
                        } else if (mime.contains("quicktime") || header.contains("video/quicktime") || nameForExt.endsWith(".mov")) {
                            mime = "video/quicktime";
                            ext = "mov";
                        } else {
                            mime = "video/mp4";
                            ext = "mp4";
                        }
                    } else if (header.contains("image/gif") || mime.contains("gif") || nameForExt.endsWith(".gif")) {
                        mime = "image/gif";
                        ext = "gif";
                    } else if (header.contains("image/jpeg") || header.contains("image/jpg") || mime.contains("jpeg") || nameForExt.endsWith(".jpg") || nameForExt.endsWith(".jpeg")) {
                        mime = "image/jpeg";
                        ext = "jpg";
                    } else if (header.contains("image/webp") || mime.contains("webp") || nameForExt.endsWith(".webp")) {
                        mime = "image/webp";
                        ext = "webp";
                    }

                    String safeName = fileName.replaceAll("[^a-zA-Z0-9._-]", "_");
                    if (safeName.isEmpty()) {
                        safeName = "rona_" + System.currentTimeMillis() + "_" + i + "." + ext;
                    } else if (!safeName.contains(".")) {
                        safeName = safeName + "." + ext;
                    }

                    boolean saveAsVideo = mime.startsWith("video/");
                    boolean itemSaved = false;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        ContentValues cv = new ContentValues();
                        if (saveAsVideo) {
                            cv.put(MediaStore.Video.Media.DISPLAY_NAME, safeName);
                            cv.put(MediaStore.Video.Media.MIME_TYPE, mime);
                            cv.put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/RonaAI");
                            cv.put(MediaStore.Video.Media.IS_PENDING, 1);
                        } else {
                            cv.put(MediaStore.Images.Media.DISPLAY_NAME, safeName);
                            cv.put(MediaStore.Images.Media.MIME_TYPE, mime);
                            cv.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/RonaAI");
                            cv.put(MediaStore.Images.Media.IS_PENDING, 1);
                        }
                        Uri tableUri = saveAsVideo
                            ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                            : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                        Uri uri = ctx.getContentResolver().insert(tableUri, cv);
                        if (uri != null) {
                            boolean wroteAny = false;
                            try (OutputStream os = ctx.getContentResolver().openOutputStream(uri)) {
                                if (os != null) {
                                    if (allowedSrcFile != null) {
                                        try (InputStream is = new BufferedInputStream(new FileInputStream(allowedSrcFile), 32768)) {
                                            wroteAny = copyStreamToOutput(is, os) > 0L;
                                        }
                                    } else if (safeMediaUri != null) {
                                        try (InputStream is = ctx.getContentResolver().openInputStream(safeMediaUri)) {
                                            if (is != null) {
                                                wroteAny = copyStreamToOutput(is, os) > 0L;
                                            }
                                        }
                                    } else if (decodedDataUrlBytes != null) {
                                        os.write(decodedDataUrlBytes);
                                        os.flush();
                                        wroteAny = decodedDataUrlBytes.length > 0;
                                    }
                                }
                            } catch (Throwable writeErr) {
                                wroteAny = false;
                                lastFailureCode = safeMediaUri != null ? "CONTENT_URI_READ_FAILED" : "STREAM_WRITE_FAILED";
                                lastFailureMessage = "파일을 기기 갤러리로 복사하지 못했습니다: " + writeErr.getMessage();
                            }
                            if (wroteAny) {
                                ContentValues doneCv = new ContentValues();
                                doneCv.put(saveAsVideo ? MediaStore.Video.Media.IS_PENDING : MediaStore.Images.Media.IS_PENDING, 0);
                                ctx.getContentResolver().update(uri, doneCv, null, null);
                                savedCount++;
                                itemSaved = true;
                            } else {
                                try {
                                    ctx.getContentResolver().delete(uri, null, null);
                                } catch (Throwable ignored) {}
                                if (lastFailureCode.isEmpty()) {
                                    lastFailureCode = "EMPTY_WRITE";
                                    lastFailureMessage = "미디어 데이터를 쓰지 못했습니다.";
                                }
                            }
                        } else {
                            lastFailureCode = "MEDIASTORE_INSERT_FAILED";
                            lastFailureMessage = "기기 갤러리 항목을 생성하지 못했습니다.";
                        }
                    } else {
                        File dir = new File(
                            Environment.getExternalStoragePublicDirectory(
                                saveAsVideo ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES
                            ),
                            "RonaAI"
                        );
                        if (!dir.exists()) dir.mkdirs();
                        File out = new File(dir, safeName);
                        if (out.exists()) {
                            out = new File(dir, System.currentTimeMillis() + "_" + safeName);
                        }
                        boolean wroteAny = false;
                        try (FileOutputStream fos = new FileOutputStream(out)) {
                            if (allowedSrcFile != null) {
                                try (InputStream is = new BufferedInputStream(new FileInputStream(allowedSrcFile), 32768)) {
                                    wroteAny = copyStreamToOutput(is, fos) > 0L;
                                }
                            } else if (safeMediaUri != null) {
                                try (InputStream is = ctx.getContentResolver().openInputStream(safeMediaUri)) {
                                    if (is != null) {
                                        wroteAny = copyStreamToOutput(is, fos) > 0L;
                                    }
                                }
                            } else if (decodedDataUrlBytes != null) {
                                fos.write(decodedDataUrlBytes);
                                fos.flush();
                                wroteAny = decodedDataUrlBytes.length > 0;
                            }
                        } catch (Throwable writeErr) {
                            wroteAny = false;
                            lastFailureCode = safeMediaUri != null ? "CONTENT_URI_READ_FAILED" : "FILE_WRITE_FAILED";
                            lastFailureMessage = "저장소에 파일을 기록하지 못했습니다: " + writeErr.getMessage();
                        }
                        if (wroteAny) {
                            legacyScanPaths.add(out.getAbsolutePath());
                            legacyScanMimes.add(mime);
                            savedCount++;
                            itemSaved = true;
                        } else {
                            out.delete();
                            if (lastFailureCode.isEmpty()) {
                                lastFailureCode = "EMPTY_WRITE";
                                lastFailureMessage = "미디어 데이터를 쓰지 못했습니다.";
                            }
                        }
                    }
                    if (!itemSaved) {
                        failedCount++;
                    }
                }

                if (!legacyScanPaths.isEmpty()) {
                    MediaScannerConnection.scanFile(
                        ctx.getApplicationContext(),
                        legacyScanPaths.toArray(new String[0]),
                        legacyScanMimes.toArray(new String[0]),
                        null
                    );
                }

                JSObject ret = new JSObject();
                ret.put("ok", savedCount > 0 || failedCount == 0);
                ret.put("savedCount", savedCount);
                ret.put("failedCount", failedCount);
                if (!lastFailureCode.isEmpty()) {
                    ret.put("errorCode", lastFailureCode);
                    ret.put("errorMessage", lastFailureMessage);
                }
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("기기 갤러리 저장 실패: " + e.getMessage());
            }
        });
    }

    // ==================== 7. RPG Maker MV / MZ Native Player & Game Manager ====================

    private File getRpgMakerRegistryFile() {
        return new File(getContext().getFilesDir(), "rpgmaker_registry.json");
    }

    private void ensureNoMediaFile(File dir, boolean triggerMediaScan) {
        if (dir == null || !dir.isDirectory()) return;
        File nomedia = new File(dir, ".nomedia");
        try {
            if (!nomedia.exists()) {
                nomedia.createNewFile();
            }
        } catch (Throwable ignored) {
            // Best-effort sentinel creation
        }
        if (triggerMediaScan) {
            Context ctx = getContext();
            if (ctx != null) {
                Context appCtx = ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx;
                try {
                    MediaScannerConnection.scanFile(
                        appCtx,
                        new String[] { nomedia.getAbsolutePath(), dir.getAbsolutePath() },
                        null,
                        null
                    );
                } catch (Throwable ignored) {
                    // Ignore scanner errors on restricted storage states
                }
            }
        }
    }

    private File getKoraVaultRoot(Context ctx) {
        return RonaVaultContract.getKoraVaultRoot(ctx != null ? ctx : getContext());
    }

    private File getKoraVaultGalleryDir(Context ctx) {
        return RonaVaultContract.getKoraVaultSubDir(
            ctx != null ? ctx : getContext(),
            RonaVaultContract.KORA_VAULT_GALLERY_SUBDIR
        );
    }

    private File getKoraVaultGamesDir(Context ctx) {
        return RonaVaultContract.getKoraVaultSubDir(
            ctx != null ? ctx : getContext(),
            RonaVaultContract.KORA_VAULT_GAMES_SUBDIR
        );
    }

    private File getKoraVaultSdModelsDir(Context ctx) {
        return RonaVaultContract.getKoraVaultSubDir(
            ctx != null ? ctx : getContext(),
            RonaVaultContract.KORA_VAULT_SD_MODELS_SUBDIR
        );
    }

    private File getKoraVaultLlmModelsDir(Context ctx) {
        return RonaVaultContract.getKoraVaultSubDir(
            ctx != null ? ctx : getContext(),
            RonaVaultContract.KORA_VAULT_LLM_MODELS_SUBDIR
        );
    }

    private File getKoraVaultModulesDir(Context ctx) {
        return RonaVaultContract.getKoraVaultSubDir(
            ctx != null ? ctx : getContext(),
            RonaVaultContract.KORA_VAULT_MODULES_SUBDIR
        );
    }

    private File getLegacyKoraVaultGalleryDir(Context ctx) {
        return RonaVaultContract.getLegacyKoraVaultSubDir(
            ctx != null ? ctx : getContext(),
            RonaVaultContract.KORA_VAULT_GALLERY_SUBDIR
        );
    }

    private File getLegacyKoraVaultGamesDir(Context ctx) {
        return RonaVaultContract.getLegacyKoraVaultSubDir(
            ctx != null ? ctx : getContext(),
            RonaVaultContract.KORA_VAULT_GAMES_SUBDIR
        );
    }

    private File getLegacyKoraVaultSdModelsDir(Context ctx) {
        return RonaVaultContract.getLegacyKoraVaultSubDir(
            ctx != null ? ctx : getContext(),
            RonaVaultContract.KORA_VAULT_SD_MODELS_SUBDIR
        );
    }

    private File getLegacyKoraVaultLlmModelsDir(Context ctx) {
        return RonaVaultContract.getLegacyKoraVaultSubDir(
            ctx != null ? ctx : getContext(),
            RonaVaultContract.KORA_VAULT_LLM_MODELS_SUBDIR
        );
    }

    private static boolean isWithinDirectory(File target, File root) {
        if (target == null || root == null) return false;
        try {
            String t = target.getCanonicalPath();
            String r = root.getCanonicalPath();
            return t.equals(r) || t.startsWith(r + File.separator);
        } catch (Throwable ignored) {
            return false;
        }
    }

    private File getRpgMakerManagedGamesDir() {
        File vaultGames = getKoraVaultGamesDir(getContext());
        if (vaultGames != null) {
            ensureNoMediaFile(vaultGames, false);
            return vaultGames;
        }
        File dir = new File(getContext().getFilesDir(), ".rpgmaker_games");
        if (!dir.exists()) dir.mkdirs();
        ensureNoMediaFile(dir, false);
        return dir;
    }

    private File getLegacyDotRpgMakerManagedGamesDir() {
        return new File(getContext().getFilesDir(), ".rpgmaker_games");
    }

    private File getLegacyRpgMakerManagedGamesDir() {
        return new File(getContext().getFilesDir(), "rpgmaker_games");
    }

    /**
     * External PC game runtime (GameNative) runs as a separate Android app (different UID) and cannot access
     * KORA's private /Android/data/com.korastudio.app/files/ or dot-prefixed hidden directories via SAF pickers.
     * Keep PC (.exe) managed games in Download/KoraPcGames/<gameId> (non-dot public folder) with mandatory
     * .nomedia at root and each game folder so Android Gallery/MediaStore never index game assets.
     */
    private File getPcManagedGamesDir() {
        File dir = new File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
            "KoraPcGames"
        );
        if (!dir.exists()) dir.mkdirs();
        ensureNoMediaFile(dir, false);
        return dir;
    }

    private File getLegacyHiddenPcManagedGamesDir() {
        return new File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
            ".KoraGames"
        );
    }

    private File getLegacyPcManagedGamesDir() {
        return new File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
            "KoraGames"
        );
    }

    private static String replacePathPrefix(String path, String oldPrefix, String newPrefix) {
        if (path == null || path.isEmpty() || oldPrefix == null || oldPrefix.isEmpty()) return path;
        if (path.equals(oldPrefix)) return newPrefix;
        if (path.startsWith(oldPrefix + File.separator)) {
            return newPrefix + path.substring(oldPrefix.length());
        }
        return path;
    }

    private void migrateLegacyPcGameRootToPublic(File legacyRoot, File targetBase) {
        if (legacyRoot == null || !legacyRoot.isDirectory() || targetBase == null) return;
        try {
            ensureNoMediaFile(legacyRoot, false);
            File[] legacyChildren = legacyRoot.listFiles();
            if (legacyChildren != null) {
                for (File child : legacyChildren) {
                    if (child.isDirectory()) {
                        ensureNoMediaFile(child, false);
                    }
                }
            }

            String legacyBaseCanon = legacyRoot.getCanonicalPath();
            synchronized (this) {
                JSONArray reg = loadRpgMakerRegistry();
                boolean regChanged = false;
                for (int i = 0; i < reg.length(); i++) {
                    JSONObject item = reg.optJSONObject(i);
                    if (item == null || !item.optBoolean("managedCopy", false)) continue;
                    String managedDirStr = item.optString("managedDirPath", "");
                    if (managedDirStr.isEmpty()) continue;
                    File oldGameDir = new File(managedDirStr);
                    if (!oldGameDir.isDirectory()) continue;
                    String oldCanon = oldGameDir.getCanonicalPath();
                    if (!oldCanon.startsWith(legacyBaseCanon + File.separator)) continue;

                    File newGameDir = new File(targetBase, oldGameDir.getName());
                    if (!newGameDir.exists() && oldGameDir.renameTo(newGameDir)) {
                        ensureNoMediaFile(newGameDir, false);
                        String newCanon = newGameDir.getCanonicalPath();
                        item.put("managedDirPath", newCanon);
                        item.put("rootPath", replacePathPrefix(item.optString("rootPath", ""), oldCanon, newCanon));
                        item.put("exePath", replacePathPrefix(item.optString("exePath", ""), oldCanon, newCanon));
                        JSONArray cands = item.optJSONArray("pcExeCandidates");
                        if (cands != null) {
                            JSONArray nextCands = new JSONArray();
                            for (int j = 0; j < cands.length(); j++) {
                                nextCands.put(replacePathPrefix(cands.optString(j, ""), oldCanon, newCanon));
                            }
                            item.put("pcExeCandidates", nextCands);
                        }
                        regChanged = true;
                    }
                }
                if (regChanged) {
                    saveRpgMakerRegistry(reg);
                }
            }

            for (String subName : new String[] { "shortcuts", "fonts" }) {
                File sub = new File(legacyRoot, subName);
                if (sub.isDirectory()) {
                    deleteDirRecursive(sub);
                }
            }

            File[] remaining = legacyRoot.listFiles();
            boolean hasUserFiles = false;
            if (remaining != null) {
                for (File rem : remaining) {
                    String n = rem.getName();
                    if (!".nomedia".equals(n) && !"ime".equals(n)) {
                        hasUserFiles = true;
                        break;
                    }
                }
            }
            if (!hasUserFiles) {
                deleteDirRecursive(legacyRoot);
            }
        } catch (Throwable ignored) {
            // Non-fatal migration fallback
        }
    }

    private void ensureManagedGameDirsHiddenFromMediaStore() {
        synchronized (gameDirMigrationLock) {
            try {
                Context ctx = getContext();
                // 1. Protect private RONA Vault root & subdirs (gallery, sd_models, llm_models, games) + legacy kora_vault with .nomedia (no MediaScanner)
                if (ctx != null) {
                    ensureNoMediaFile(getKoraVaultRoot(ctx), false);
                    ensureNoMediaFile(getKoraVaultGalleryDir(ctx), false);
                    ensureNoMediaFile(getKoraVaultLlmModelsDir(ctx), false);
                    ensureNoMediaFile(getKoraVaultModulesDir(ctx), false);
                    File vaultSdModels = getKoraVaultSdModelsDir(ctx);
                    if (vaultSdModels != null) {
                        ensureNoMediaFile(vaultSdModels, false);
                        for (String sdSub : new String[] { "checkpoints", "loras", "vae", "encoders", "upscalers" }) {
                            File subDir = new File(vaultSdModels, sdSub);
                            if (!subDir.exists()) {
                                //noinspection ResultOfMethodCallIgnored
                                subDir.mkdirs();
                            }
                            ensureNoMediaFile(subDir, false);
                        }
                    }
                    File vaultGames = getKoraVaultGamesDir(ctx);
                    if (vaultGames != null && vaultGames.isDirectory()) {
                        ensureNoMediaFile(vaultGames, false);
                        File[] gameChildren = vaultGames.listFiles();
                        if (gameChildren != null) {
                            for (File child : gameChildren) {
                                if (child.isDirectory()) {
                                    ensureNoMediaFile(child, false);
                                }
                            }
                        }
                    }
                    File legacyVaultGames = getLegacyKoraVaultGamesDir(ctx);
                    if (legacyVaultGames != null && legacyVaultGames.isDirectory()) {
                        ensureNoMediaFile(legacyVaultGames, false);
                        File[] legacyGameChildren = legacyVaultGames.listFiles();
                        if (legacyGameChildren != null) {
                            for (File child : legacyGameChildren) {
                                if (child.isDirectory()) {
                                    ensureNoMediaFile(child, false);
                                }
                            }
                        }
                    }
                    File filesDir = ctx.getFilesDir();
                    if (filesDir != null) {
                        for (String internalSub : new String[] { "results", RonaVaultContract.GALLERY_QUEUE_DIR, "kora_gallery_videos" }) {
                            File sub = new File(filesDir, internalSub);
                            if (sub.isDirectory()) {
                                ensureNoMediaFile(sub, false);
                            }
                        }
                    }
                }

                // 2. Protect legacy private internal managed game dirs (.rpgmaker_games & rpgmaker_games)
                File legacyDotInternal = getLegacyDotRpgMakerManagedGamesDir();
                if (legacyDotInternal.isDirectory()) {
                    ensureNoMediaFile(legacyDotInternal, false);
                    File[] children = legacyDotInternal.listFiles();
                    if (children != null) {
                        for (File child : children) {
                            if (child.isDirectory()) ensureNoMediaFile(child, false);
                        }
                    }
                }
                File legacyInternal = getLegacyRpgMakerManagedGamesDir();
                if (legacyInternal.isDirectory()) {
                    ensureNoMediaFile(legacyInternal, false);
                    File[] children = legacyInternal.listFiles();
                    if (children != null) {
                        for (File child : children) {
                            if (child.isDirectory()) ensureNoMediaFile(child, false);
                        }
                    }
                }

                // 3. Ensure .nomedia on every existing legacy game path registered in rpgmaker_registry.json
                JSONArray existingReg = loadRpgMakerRegistry();
                for (int i = 0; i < existingReg.length(); i++) {
                    JSONObject item = existingReg.optJSONObject(i);
                    if (item == null) continue;
                    for (String k : new String[] { "managedDirPath", "rootPath" }) {
                        String p = item.optString(k, "").trim();
                        if (!p.isEmpty()) {
                            File gd = new File(p);
                            if (gd.isDirectory()) {
                                ensureNoMediaFile(gd, false);
                            }
                        }
                    }
                }

                // 4. Protect public GameNative-compatible PC game dir (Download/KoraPcGames) & subdirs with .nomedia
                File pcGamesRoot = getPcManagedGamesDir();
                if (pcGamesRoot.isDirectory()) {
                    ensureNoMediaFile(pcGamesRoot, false);
                    File[] children = pcGamesRoot.listFiles();
                    if (children != null) {
                        for (File child : children) {
                            if (child.isDirectory()) {
                                ensureNoMediaFile(child, false);
                            }
                        }
                    }
                }

                // 5. Migrate legacy Download/.KoraGames & Download/KoraGames to Download/KoraPcGames
                migrateLegacyPcGameRootToPublic(getLegacyHiddenPcManagedGamesDir(), pcGamesRoot);
                migrateLegacyPcGameRootToPublic(getLegacyPcManagedGamesDir(), pcGamesRoot);
            } catch (Throwable ignored) {
                // Non-fatal: will retry on next load or game list refresh
            }
        }
    }

    private synchronized JSONArray loadRpgMakerRegistry() {
        File regFile = getRpgMakerRegistryFile();
        if (!regFile.isFile()) return new JSONArray();
        try {
            return new JSONArray(readFileUtf8(regFile));
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    private synchronized void saveRpgMakerRegistry(JSONArray arr) throws IOException {
        File regFile = getRpgMakerRegistryFile();
        try (FileOutputStream fos = new FileOutputStream(regFile, false)) {
            fos.write(arr.toString().getBytes(StandardCharsets.UTF_8));
            fos.flush();
        }
    }

    private String readHeadText(File file, int maxBytes) {
        if (file == null || !file.isFile()) return "";
        try (InputStream is = new FileInputStream(file)) {
            byte[] buf = new byte[Math.min(Math.max(1024, maxBytes), 131072)];
            int total = 0;
            while (total < buf.length) {
                int n = is.read(buf, total, buf.length - total);
                if (n <= 0) break;
                total += n;
            }
            return new String(buf, 0, total, StandardCharsets.UTF_8);
        } catch (Exception ignored) {
            return "";
        }
    }

    private File findGameEntryHtml(File gameRoot) {
        if (gameRoot == null || !gameRoot.isDirectory()) return null;
        File idx = findChildIgnoreCase(gameRoot, "index.html");
        if (idx != null && idx.isFile()) return idx;
        File[] children = gameRoot.listFiles();
        if (children == null) return null;
        List<File> htmls = new ArrayList<>();
        for (File child : children) {
            if (!child.isFile()) continue;
            String n = child.getName().toLowerCase(Locale.ROOT);
            if (!n.endsWith(".html") && !n.endsWith(".htm")) continue;
            if (n.startsWith("readme") || n.startsWith("manual") || n.startsWith("license")
                    || n.startsWith("changelog") || n.startsWith("credits")) {
                continue;
            }
            htmls.add(child);
        }
        if (htmls.size() == 1) return htmls.get(0);
        for (File h : htmls) {
            String n = h.getName().toLowerCase(Locale.ROOT);
            if ("game.html".equals(n) || "play.html".equals(n) || "start.html".equals(n)) {
                return h;
            }
        }
        return null;
    }

    private boolean dirHasExtensionMatch(File dir, String[] suffixes) {
        if (dir == null || !dir.isDirectory()) return false;
        File[] children = dir.listFiles();
        if (children == null) return false;
        for (File child : children) {
            if (!child.isFile()) continue;
            String n = child.getName().toLowerCase(Locale.ROOT);
            for (String sfx : suffixes) {
                if (n.endsWith(sfx)) return true;
            }
        }
        return false;
    }

    private String detectRpgMakerEngine(File gameRoot) {
        if (gameRoot == null || !gameRoot.isDirectory()) return null;
        File entryHtml = findGameEntryHtml(gameRoot);
        if (entryHtml == null) {
            return null;
        }
        // 1. RPG Maker MZ / MV
        File jsDir = findChildIgnoreCase(gameRoot, "js");
        if (jsDir != null && jsDir.isDirectory()) {
            if (findChildIgnoreCase(jsDir, "rmmz_core.js") != null || findChildIgnoreCase(jsDir, "rmmz_managers.js") != null) return "MZ";
            if (findChildIgnoreCase(jsDir, "rpg_core.js") != null || findChildIgnoreCase(jsDir, "rpg_managers.js") != null) return "MV";
            File dataDir = findChildIgnoreCase(gameRoot, "data");
            if (dataDir != null && dataDir.isDirectory() && findChildIgnoreCase(dataDir, "System.json") != null
                    && findChildIgnoreCase(jsDir, "main.js") != null) {
                return findChildIgnoreCase(jsDir, "libs") != null ? "MV" : "MZ";
            }
        }
        // 2. TyranoScript / TyranoBuilder (PC .exe NW.js / Electron or Web export)
        File tyranoDir = findChildIgnoreCase(gameRoot, "tyrano");
        if (tyranoDir != null && tyranoDir.isDirectory()) {
            return "TYRANO";
        }
        File dataDir = findChildIgnoreCase(gameRoot, "data");
        if (dataDir != null && dataDir.isDirectory()) {
            File sysDir = findChildIgnoreCase(dataDir, "system");
            if (sysDir != null && sysDir.isDirectory() && findChildIgnoreCase(sysDir, "Config.tjs") != null) {
                return "TYRANO";
            }
        }

        String htmlHead = readHeadText(entryHtml, 65536);

        // 3. Unity WebGL (`Build/` with loader/wasm/data/unityweb or `TemplateData/` or `createUnityInstance`)
        File buildDir = findChildIgnoreCase(gameRoot, "Build");
        File templateDataDir = findChildIgnoreCase(gameRoot, "TemplateData");
        boolean unityBuildMatch = dirHasExtensionMatch(buildDir, new String[] {
            ".loader.js", ".framework.js", ".framework.js.gz", ".framework.js.br",
            ".wasm", ".wasm.gz", ".wasm.br", ".data", ".data.gz", ".data.br", ".unityweb"
        });
        if (unityBuildMatch
                || (templateDataDir != null && templateDataDir.isDirectory())
                || htmlHead.contains("createUnityInstance")
                || htmlHead.contains("UnityLoader")) {
            return "UNITY";
        }

        // 4. Godot Web Export (`.pck` + `.wasm`/Engine)
        boolean hasPck = dirHasExtensionMatch(gameRoot, new String[] { ".pck" });
        boolean hasWasm = dirHasExtensionMatch(gameRoot, new String[] { ".wasm" });
        if (hasPck || (hasWasm && (htmlHead.contains("new Engine(") || htmlHead.contains("GODOT_CONFIG")))) {
            return "GODOT";
        }

        // 5. Ren'Py Web Export
        if (findChildIgnoreCase(gameRoot, "renpy-pre.js") != null
                || findChildIgnoreCase(gameRoot, "renpy.wasm") != null
                || findChildIgnoreCase(gameRoot, "renpy.js") != null
                || (findChildIgnoreCase(gameRoot, "game.zip") != null && htmlHead.toLowerCase(Locale.ROOT).contains("renpy"))) {
            return "RENPY";
        }

        // 6. Construct 2 / 3 HTML5 Export
        File scriptsDir = findChildIgnoreCase(gameRoot, "scripts");
        if (findChildIgnoreCase(gameRoot, "c3runtime.js") != null
                || findChildIgnoreCase(gameRoot, "c2runtime.js") != null
                || (scriptsDir != null && (findChildIgnoreCase(scriptsDir, "c3runtime.js") != null
                    || findChildIgnoreCase(scriptsDir, "c3main.js") != null))) {
            return "CONSTRUCT";
        }

        // 7. GameMaker HTML5 Export
        File gmDir = findChildIgnoreCase(gameRoot, "html5game");
        if (gmDir != null && gmDir.isDirectory()) {
            return "GAMEMAKER";
        }

        // 8. Twine Interactive Fiction (standalone or folder `.html`)
        if (htmlHead.toLowerCase(Locale.ROOT).contains("<tw-storydata")) {
            return "TWINE";
        }

        // 9. Generic NW.js / Electron / GDevelop / GB Studio / Phaser / PixiJS / Bitsy HTML5 Builds
        boolean hasPkg = findChildIgnoreCase(gameRoot, "package.json") != null;
        boolean hasAssets = (dataDir != null && dataDir.isDirectory())
            || (jsDir != null && jsDir.isDirectory())
            || (scriptsDir != null && scriptsDir.isDirectory())
            || (findChildIgnoreCase(gameRoot, "assets") != null)
            || (findChildIgnoreCase(gameRoot, "rom") != null)
            || (findChildIgnoreCase(gameRoot, "engine") != null)
            || (findChildIgnoreCase(gameRoot, "media") != null)
            || (findChildIgnoreCase(gameRoot, "images") != null);
        String dirName = gameRoot.getName().toLowerCase(Locale.ROOT);
        boolean isKnownContainer = "app".equals(dirName) || "www".equals(dirName) || "app_asar".equals(dirName);
        String htmlLower = htmlHead.toLowerCase(Locale.ROOT);
        if (hasPkg || (isKnownContainer && hasAssets) || (hasAssets && (htmlLower.contains("<canvas") || htmlLower.contains("<script")))) {
            return "HTML5";
        }
        return null;
    }

    private File findChildIgnoreCase(File parent, String targetName) {
        if (parent == null || !parent.isDirectory()) return null;
        File exact = new File(parent, targetName);
        if (exact.exists()) return exact;
        File[] children = parent.listFiles();
        if (children == null) return null;
        for (File child : children) {
            if (child.getName().equalsIgnoreCase(targetName)) {
                return child;
            }
        }
        return null;
    }

    private File findElectronAsar(File baseDir, int maxDepth) {
        if (baseDir == null || !baseDir.isDirectory() || maxDepth < 0) return null;
        File direct = findChildIgnoreCase(baseDir, "app.asar");
        if (direct != null && direct.isFile()) return direct;
        File resDir = findChildIgnoreCase(baseDir, "resources");
        if (resDir != null && resDir.isDirectory()) {
            File inRes = findChildIgnoreCase(resDir, "app.asar");
            if (inRes != null && inRes.isFile()) return inRes;
        }
        if (maxDepth == 0) return null;
        File[] children = baseDir.listFiles();
        if (children == null) return null;
        for (File child : children) {
            if (!child.isDirectory() || child.getName().startsWith(".")) continue;
            File found = findElectronAsar(child, maxDepth - 1);
            if (found != null) return found;
        }
        return null;
    }

    private File findPackageNw(File baseDir, int maxDepth) {
        if (baseDir == null || !baseDir.isDirectory() || maxDepth < 0) return null;
        File direct = findChildIgnoreCase(baseDir, "package.nw");
        if (direct != null && direct.isFile()) return direct;
        if (maxDepth == 0) return null;
        File[] children = baseDir.listFiles();
        if (children == null) return null;
        for (File child : children) {
            if (!child.isDirectory() || child.getName().startsWith(".")) continue;
            File found = findPackageNw(child, maxDepth - 1);
            if (found != null) return found;
        }
        return null;
    }

    private void extractZipFile(File zipFile, File destDir) throws IOException {
        RonaArchiveEncoding.extractZipFile(zipFile, destDir);
    }
    private void copyDirectoryRecursive(File src, File dst) throws IOException {
        if (src == null || !src.isDirectory()) return;
        dst.mkdirs();
        File[] children = src.listFiles();
        if (children == null) return;
        byte[] buf = new byte[65536];
        for (File child : children) {
            File target = new File(dst, child.getName());
            if (child.isDirectory()) {
                copyDirectoryRecursive(child, target);
            } else if (child.isFile()) {
                try (InputStream is = new FileInputStream(child);
                     FileOutputStream fos = new FileOutputStream(target)) {
                    int n;
                    while ((n = is.read(buf)) > 0) fos.write(buf, 0, n);
                }
            }
        }
    }

    /**
     * Unpacks an Electron `resources/app.asar` (used by packaged TyranoBuilder / HTML5 PC .exe games)
     * into `destDir` so Kora's WebView can run the embedded game natively without a PC emulator.
     */
    private File extractElectronAsar(File asarFile, File destDir) throws IOException {
        if (asarFile == null || !asarFile.isFile()) return null;
        destDir.mkdirs();
        File canonicalDest = destDir.getCanonicalFile();
        String destPrefix = canonicalDest.getPath() + File.separator;

        try (java.io.RandomAccessFile raf = new java.io.RandomAccessFile(asarFile, "r")) {
            if (raf.length() < 16) return null;
            byte[] headerMeta = new byte[16];
            raf.readFully(headerMeta);
            int headerSizeField = readUint32Le(headerMeta, 4);
            int jsonLen = readUint32Le(headerMeta, 12);
            if (jsonLen <= 0 || jsonLen > 256 * 1024 * 1024) return null;
            long baseOffset = 8L + (headerSizeField & 0xFFFFFFFFL);
            if (baseOffset > raf.length()) return null;

            byte[] jsonBytes = new byte[jsonLen];
            raf.readFully(jsonBytes);
            JSONObject root = new JSONObject(new String(jsonBytes, StandardCharsets.UTF_8));
            byte[] buf = new byte[65536];
            long[] counters = new long[] { 0L, 0L };
            extractAsarNode(raf, root, "", baseOffset, canonicalDest, destPrefix, buf, counters);
        } catch (org.json.JSONException je) {
            throw new IOException("ASAR 헤더 파싱 실패: " + je.getMessage());
        }

        // Also copy sibling `app.asar.unpacked` assets if present
        File unpackedDir = new File(asarFile.getParentFile(), asarFile.getName() + ".unpacked");
        if (unpackedDir.isDirectory()) {
            copyDirectoryRecursive(unpackedDir, destDir);
        }
        return destDir;
    }

    private void extractAsarNode(
        java.io.RandomAccessFile raf,
        JSONObject node,
        String relPrefix,
        long baseOffset,
        File canonicalDest,
        String destPrefix,
        byte[] buf,
        long[] counters
    ) throws IOException {
        final long MAX_ASAR_ENTRIES = 100_000L;
        final long MAX_ASAR_BYTES = 16L * 1024L * 1024L * 1024L;
        JSONObject files = node.optJSONObject("files");
        if (files == null) return;
        java.util.Iterator<String> keys = files.keys();
        while (keys.hasNext()) {
            String name = keys.next();
            if (name == null || name.isEmpty() || name.contains("..") || name.contains("/") || name.contains("\\")) {
                continue;
            }
            JSONObject child = files.optJSONObject(name);
            if (child == null) continue;
            if (++counters[0] > MAX_ASAR_ENTRIES) {
                throw new IOException("ASAR 항목 수가 허용 상한을 초과했습니다.");
            }
            String childRel = relPrefix.isEmpty() ? name : (relPrefix + "/" + name);
            if (child.has("files")) {
                File dirOut = new File(canonicalDest, childRel).getCanonicalFile();
                if (dirOut.getPath().startsWith(destPrefix)) {
                    dirOut.mkdirs();
                    extractAsarNode(raf, child, childRel, baseOffset, canonicalDest, destPrefix, buf, counters);
                }
            } else if (!child.optBoolean("unpacked", false) && child.has("offset") && child.has("size")) {
                long offsetVal;
                try {
                    offsetVal = Long.parseLong(String.valueOf(child.opt("offset")));
                } catch (Exception ignored) {
                    continue;
                }
                long sizeVal = child.optLong("size", 0L);
                if (offsetVal < 0 || sizeVal < 0 || baseOffset + offsetVal < baseOffset || baseOffset + offsetVal + sizeVal > raf.length()) continue;
                if (counters[1] + sizeVal > MAX_ASAR_BYTES) {
                    throw new IOException("ASAR 압축 해제 용량이 허용 상한(16GB)을 초과했습니다.");
                }
                File outFile = new File(canonicalDest, childRel).getCanonicalFile();
                if (!outFile.getPath().startsWith(destPrefix)) continue;
                File parent = outFile.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                raf.seek(baseOffset + offsetVal);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    long remaining = sizeVal;
                    while (remaining > 0) {
                        int toRead = (int) Math.min(buf.length, remaining);
                        int n = raf.read(buf, 0, toRead);
                        if (n <= 0) break;
                        counters[1] += n;
                        if (counters[1] > MAX_ASAR_BYTES) {
                            throw new IOException("ASAR 압축 해제 용량이 허용 상한(16GB)을 초과했습니다.");
                        }
                        fos.write(buf, 0, n);
                        remaining -= n;
                    }
                }
            }
        }
    }

    private File findRpgMakerGameRoot(File baseDir, int maxDepth) {
        if (baseDir == null || !baseDir.isDirectory() || maxDepth < 0) return null;
        String selfEngine = detectRpgMakerEngine(baseDir);
        // Prefer specific known engines (MZ, MV, TYRANO) immediately
        if (selfEngine != null && !"HTML5".equals(selfEngine)) {
            return baseDir;
        }
        // Fast path for RPG Maker MV outer folder (`www/index.html`) — check BEFORE accepting outer generic HTML5!
        File wwwDir = findChildIgnoreCase(baseDir, "www");
        if (wwwDir != null && wwwDir.isDirectory() && detectRpgMakerEngine(wwwDir) != null) {
            return wwwDir;
        }
        // Fast path for unpacked Electron TyranoBuilder / HTML5 PC builds (`resources/app/index.html`)
        File resDir = findChildIgnoreCase(baseDir, "resources");
        if (resDir != null && resDir.isDirectory()) {
            File appDir = findChildIgnoreCase(resDir, "app");
            if (appDir != null && appDir.isDirectory() && detectRpgMakerEngine(appDir) != null) {
                return appDir;
            }
        }
        if (selfEngine != null) {
            return baseDir;
        }
        if (maxDepth == 0) return null;
        File[] children = baseDir.listFiles();
        if (children == null) return null;
        for (File child : children) {
            if (!child.isDirectory() || child.getName().startsWith(".")) continue;
            File found = findRpgMakerGameRoot(child, maxDepth - 1);
            if (found != null) return found;
        }
        return null;
    }

    private String encodeThumbnailDataUrl(File imageFile) {
        if (imageFile == null || !imageFile.isFile() || imageFile.length() <= 0) return "";
        try {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(imageFile.getAbsolutePath(), opts);
            if (opts.outWidth <= 0 || opts.outHeight <= 0) return "";
            int maxDim = 420;
            int sample = 1;
            while ((opts.outWidth / sample) > maxDim * 2 || (opts.outHeight / sample) > maxDim * 2) {
                sample *= 2;
            }
            BitmapFactory.Options decOpts = new BitmapFactory.Options();
            decOpts.inSampleSize = sample;
            Bitmap bmp = BitmapFactory.decodeFile(imageFile.getAbsolutePath(), decOpts);
            if (bmp == null) return "";
            int w = bmp.getWidth();
            int h = bmp.getHeight();
            Bitmap scaled = bmp;
            if (w > maxDim || h > maxDim) {
                float ratio = Math.min((float) maxDim / w, (float) maxDim / h);
                scaled = Bitmap.createScaledBitmap(bmp, Math.max(1, Math.round(w * ratio)), Math.max(1, Math.round(h * ratio)), true);
                if (scaled != bmp) bmp.recycle();
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            scaled.compress(Bitmap.CompressFormat.JPEG, 80, baos);
            scaled.recycle();
            String b64 = android.util.Base64.encodeToString(baos.toByteArray(), android.util.Base64.NO_WRAP);
            return "data:image/jpeg;base64," + b64;
        } catch (Throwable ignored) {
            return "";
        }
    }

    private String findFirstImageInDir(File dir, String preferPrefix) {
        if (dir == null || !dir.isDirectory()) return "";
        File[] files = dir.listFiles();
        if (files == null) return "";
        if (preferPrefix != null && !preferPrefix.isEmpty()) {
            for (File f : files) {
                String n = f.getName().toLowerCase(Locale.ROOT);
                if (f.isFile() && n.startsWith(preferPrefix) && (n.endsWith(".png") || n.endsWith(".webp") || n.endsWith(".jpg") || n.endsWith(".jpeg"))) {
                    String dataUrl = encodeThumbnailDataUrl(f);
                    if (!dataUrl.isEmpty()) return dataUrl;
                }
            }
        }
        for (File f : files) {
            String n = f.getName().toLowerCase(Locale.ROOT);
            if (f.isFile() && (n.endsWith(".png") || n.endsWith(".webp") || n.endsWith(".jpg") || n.endsWith(".jpeg"))) {
                String dataUrl = encodeThumbnailDataUrl(f);
                if (!dataUrl.isEmpty()) return dataUrl;
            }
        }
        return "";
    }

    private String extractRpgMakerCover(File gameRoot, String title1Name) {
        File imgDir = findChildIgnoreCase(gameRoot, "img");
        if (imgDir != null && imgDir.isDirectory()) {
            File titles1 = findChildIgnoreCase(imgDir, "titles1");
            if (titles1 != null && titles1.isDirectory()) {
                if (title1Name != null && !title1Name.trim().isEmpty()) {
                    String[] exts = new String[] { ".png", ".webp", ".jpg", ".jpeg" };
                    for (String ext : exts) {
                        File cand = findChildIgnoreCase(titles1, title1Name.trim() + ext);
                        if (cand != null && cand.isFile()) {
                            String dataUrl = encodeThumbnailDataUrl(cand);
                            if (!dataUrl.isEmpty()) return dataUrl;
                        }
                    }
                }
                String firstTitle = findFirstImageInDir(titles1, "");
                if (!firstTitle.isEmpty()) return firstTitle;
            }
        }
        // TyranoScript / Visual Novel cover paths (`data/bgimage/title*`, `data/bgimage/*`, `data/image/*`)
        File dataDir = findChildIgnoreCase(gameRoot, "data");
        if (dataDir != null && dataDir.isDirectory()) {
            File bgDir = findChildIgnoreCase(dataDir, "bgimage");
            String bgCover = findFirstImageInDir(bgDir, "title");
            if (!bgCover.isEmpty()) return bgCover;
            File dImgDir = findChildIgnoreCase(dataDir, "image");
            String imgCover = findFirstImageInDir(dImgDir, "title");
            if (!imgCover.isEmpty()) return imgCover;
        }
        File iconDir = findChildIgnoreCase(gameRoot, "icon");
        if (iconDir != null && iconDir.isDirectory()) {
            File iconPng = findChildIgnoreCase(iconDir, "icon.png");
            if (iconPng != null && iconPng.isFile()) {
                return encodeThumbnailDataUrl(iconPng);
            }
        }
        File iconsDir = findChildIgnoreCase(gameRoot, "icons");
        if (iconsDir != null && iconsDir.isDirectory()) {
            for (String icName : new String[] { "icon-512.png", "icon-256.png", "icon-128.png" }) {
                File f = findChildIgnoreCase(iconsDir, icName);
                if (f != null && f.isFile()) return encodeThumbnailDataUrl(f);
            }
        }
        File templateDir = findChildIgnoreCase(gameRoot, "TemplateData");
        if (templateDir != null && templateDir.isDirectory()) {
            for (String tdName : new String[] { "unity-logo-dark.png", "unity-logo-light.png", "favicon.ico" }) {
                File f = findChildIgnoreCase(templateDir, tdName);
                if (f != null && f.isFile() && !tdName.endsWith(".ico")) return encodeThumbnailDataUrl(f);
            }
        }
        for (String splashName : new String[] { "web-presplash.jpg", "web-presplash.png", "web-icon.png", "icon.png" }) {
            File f = findChildIgnoreCase(gameRoot, splashName);
            if (f != null && f.isFile()) return encodeThumbnailDataUrl(f);
        }
        File[] rootFiles = gameRoot.listFiles();
        if (rootFiles != null) {
            for (File f : rootFiles) {
                if (f.isFile() && f.getName().toLowerCase(Locale.ROOT).endsWith(".icon.png")) {
                    return encodeThumbnailDataUrl(f);
                }
            }
        }
        return "";
    }

    private JSONObject inspectAndBuildRpgGameJson(String gameId, File gameRoot, String fallbackName, boolean managedCopy, String managedDirPath) {
        String engine = detectRpgMakerEngine(gameRoot);
        if (engine == null) return null;

        File entryHtml = findGameEntryHtml(gameRoot);
        String entryFileName = entryHtml != null ? entryHtml.getName() : "index.html";
        String gameTitle = fallbackName != null ? fallbackName.trim() : "";
        String locale = "";
        String title1Name = "";
        File dataDir = findChildIgnoreCase(gameRoot, "data");
        if ("MV".equals(engine) || "MZ".equals(engine)) {
            if (dataDir != null && dataDir.isDirectory()) {
                File sysFile = findChildIgnoreCase(dataDir, "System.json");
                if (sysFile != null && sysFile.isFile()) {
                    try {
                        String raw = readFileUtf8(sysFile);
                        if (raw.startsWith("\uFEFF")) raw = raw.substring(1);
                        JSONObject sys = new JSONObject(raw);
                        String t = sys.optString("gameTitle", "").trim();
                        if (!t.isEmpty()) gameTitle = t;
                        locale = sys.optString("locale", "").trim();
                        title1Name = sys.optString("title1Name", "").trim();
                    } catch (Exception ignored) {
                        // Use fallback title
                    }
                }
            }
        } else {
            // TyranoScript `data/system/Config.tjs` title
            if (dataDir != null && dataDir.isDirectory()) {
                File sysDir = findChildIgnoreCase(dataDir, "system");
                File cfgFile = sysDir != null ? findChildIgnoreCase(sysDir, "Config.tjs") : null;
                if (cfgFile != null && cfgFile.isFile()) {
                    try {
                        String tjs = readFileUtf8(cfgFile);
                        java.util.regex.Matcher m = java.util.regex.Pattern
                            .compile("System\\.title\\s*=\\s*[\"']([^\"']+)[\"']")
                            .matcher(tjs);
                        if (m.find() && m.group(1) != null && !m.group(1).trim().isEmpty()) {
                            gameTitle = m.group(1).trim();
                        }
                    } catch (Exception ignored) {}
                }
            }
            // Twine `<tw-storydata name="...">` or entry HTML `<title>` or package.json productName/name
            if ("TWINE".equals(engine) && entryHtml != null) {
                try {
                    String htmlSnippet = readHeadText(entryHtml, 32768);
                    java.util.regex.Matcher tm = java.util.regex.Pattern
                        .compile("<tw-storydata[^>]+name=[\"']([^\"']+)[\"']", java.util.regex.Pattern.CASE_INSENSITIVE)
                        .matcher(htmlSnippet);
                    if (tm.find() && tm.group(1) != null && !tm.group(1).trim().isEmpty()) {
                        gameTitle = tm.group(1).trim();
                    }
                } catch (Exception ignored) {}
            }
            if ((gameTitle.isEmpty() || gameTitle.equals(fallbackName != null ? fallbackName.trim() : "")) && entryHtml != null) {
                try {
                    String html = readHeadText(entryHtml, 32768);
                    java.util.regex.Matcher m = java.util.regex.Pattern
                        .compile("<title[^>]*>([^<]+)</title>", java.util.regex.Pattern.CASE_INSENSITIVE)
                        .matcher(html);
                    if (m.find() && m.group(1) != null) {
                        String t = m.group(1).trim();
                        if (!t.isEmpty() && !t.equalsIgnoreCase("Loading") && !t.equalsIgnoreCase("TyranoScript")
                                && !t.equalsIgnoreCase("Ren'Py Web") && !t.equalsIgnoreCase("Unity WebGL Player")) {
                            gameTitle = t;
                        }
                    }
                } catch (Exception ignored) {}
            }
            File pkgFile = findChildIgnoreCase(gameRoot, "package.json");
            if (pkgFile != null && pkgFile.isFile() && (gameTitle.isEmpty() || gameTitle.equals(fallbackName != null ? fallbackName.trim() : ""))) {
                try {
                    JSONObject pkg = new JSONObject(readFileUtf8(pkgFile));
                    String t = pkg.optString("productName", pkg.optString("name", "")).trim();
                    if (!t.isEmpty()) gameTitle = t;
                } catch (Exception ignored) {}
            }
        }
        if (gameTitle.isEmpty()) {
            File displayDir = gameRoot;
            String n = displayDir.getName().toLowerCase(Locale.ROOT);
            if (("www".equals(n) || "app".equals(n) || "app_asar".equals(n)) && displayDir.getParentFile() != null) {
                displayDir = displayDir.getParentFile();
                if ("resources".equalsIgnoreCase(displayDir.getName()) && displayDir.getParentFile() != null) {
                    displayDir = displayDir.getParentFile();
                }
            }
            gameTitle = displayDir.getName();
        }
        String coverDataUrl = extractRpgMakerCover(gameRoot, title1Name);

        JSONObject obj = new JSONObject();
        try {
            obj.put("id", gameId);
            obj.put("title", gameTitle);
            obj.put("engine", engine);
            obj.put("locale", locale);
            obj.put("rootPath", gameRoot.getCanonicalPath());
            obj.put("managedCopy", managedCopy);
            obj.put("managedDirPath", managedDirPath != null ? managedDirPath : "");
            obj.put("coverDataUrl", coverDataUrl);
            obj.put("launchUrl", "/rpgmaker/" + gameId + "/" + entryFileName);
            obj.put("addedAt", System.currentTimeMillis());
            obj.put("exists", true);
        } catch (Exception ignored) {
            // ignore
        }
        return obj;
    }

    // ==================== Windows PC Game Detection & GameNative Runtime Integration ====================

    private static final String[] PC_RUNTIME_PACKAGES = new String[] {
        "app.gamenative",
        "app.gamenative.gold"
    };
    private static final String PC_RUNTIME_RELEASES_URL =
        "https://github.com/utkarshdalal/GameNative/releases";
    private static final String PC_RUNTIME_RECOMMENDED_VER = "GameNative";
    private static final String PC_RUNTIME_DOWNLOAD_URL =
        "https://github.com/utkarshdalal/GameNative/releases/latest";
    private static final int PC_RUNTIME_APPROX_SIZE_MB = 120;
    private static final long PC_RUNTIME_CACHE_TTL_MS = 10L * 60L * 1000L;
    private static volatile long sPcRuntimeCacheTs = 0L;
    private static volatile String sPcRuntimeCachedUrl = PC_RUNTIME_DOWNLOAD_URL;
    private static volatile String sPcRuntimeCachedVer = PC_RUNTIME_RECOMMENDED_VER;
    private static volatile int sPcRuntimeCachedSizeMb = PC_RUNTIME_APPROX_SIZE_MB;

    private static final class PcRuntimeReleaseMeta {
        final String downloadUrl;
        final String recommendedVersion;
        final int approxSizeMb;
        PcRuntimeReleaseMeta(String downloadUrl, String recommendedVersion, int approxSizeMb) {
            this.downloadUrl = downloadUrl;
            this.recommendedVersion = recommendedVersion;
            this.approxSizeMb = approxSizeMb;
        }
    }

    private static long parseIsoTimestampMs(String iso) {
        if (iso == null || iso.trim().isEmpty()) return 0L;
        try {
            return java.time.Instant.parse(iso.trim()).toEpochMilli();
        } catch (Throwable ignored) {
            return 0L;
        }
    }

    private static PcRuntimeReleaseMeta resolveLatestPcRuntimeRelease() {
        long now = System.currentTimeMillis();
        if (sPcRuntimeCacheTs > 0L && (now - sPcRuntimeCacheTs) < PC_RUNTIME_CACHE_TTL_MS) {
            return new PcRuntimeReleaseMeta(sPcRuntimeCachedUrl, sPcRuntimeCachedVer, sPcRuntimeCachedSizeMb);
        }
        String resolvedUrl = PC_RUNTIME_DOWNLOAD_URL;
        String resolvedVer = PC_RUNTIME_RECOMMENDED_VER;
        int resolvedSizeMb = PC_RUNTIME_APPROX_SIZE_MB;
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL("https://api.github.com/repos/utkarshdalal/GameNative/releases?per_page=15").openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(4000);
            conn.setReadTimeout(4000);
            conn.setRequestProperty("Accept", "application/vnd.github+json");
            conn.setRequestProperty("User-Agent", "KoraStudio-Android");
            if (conn.getResponseCode() == 200) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                try (InputStream is = conn.getInputStream()) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = is.read(buf)) > 0) {
                        baos.write(buf, 0, n);
                    }
                }
                JSONArray releases = new JSONArray(new String(baos.toByteArray(), StandardCharsets.UTF_8));
                long bestTs = -1L;
                boolean bestIsStable = false;
                for (int i = 0; i < releases.length(); i++) {
                    JSONObject rel = releases.optJSONObject(i);
                    if (rel == null || rel.optBoolean("draft", false)) continue;
                    boolean isPre = rel.optBoolean("prerelease", false);
                    JSONArray assets = rel.optJSONArray("assets");
                    if (assets == null) continue;
                    JSONObject pickedApk = null;
                    for (int j = 0; j < assets.length(); j++) {
                        JSONObject a = assets.optJSONObject(j);
                        if (a == null) continue;
                        String aName = a.optString("name", "");
                        String aNameLower = aName.toLowerCase(Locale.ROOT);
                        String aUrl = a.optString("browser_download_url", "");
                        if (aNameLower.endsWith(".apk") && !aUrl.isEmpty()) {
                            if (pickedApk == null || (!aNameLower.contains("xr") && !aNameLower.contains("gold"))) {
                                pickedApk = a;
                                if (!aNameLower.contains("xr") && !aNameLower.contains("gold")) {
                                    break;
                                }
                            }
                        }
                    }
                    if (pickedApk == null) continue;
                    long ts = parseIsoTimestampMs(rel.optString("published_at", rel.optString("created_at", "")));
                    boolean isStable = !isPre;
                    if (bestTs < 0L || (isStable && !bestIsStable) || (isStable == bestIsStable && ts > bestTs)) {
                        bestTs = ts;
                        bestIsStable = isStable;
                        resolvedUrl = pickedApk.optString("browser_download_url", PC_RUNTIME_DOWNLOAD_URL);
                        String apkName = pickedApk.optString("name", "");
                        String tag = rel.optString("tag_name", "").trim();
                        String label = !apkName.isEmpty()
                            ? apkName.replaceFirst("(?i)\\.apk$", "").replace('-', ' ').replace('_', ' ')
                            : (!tag.isEmpty() ? ("GameNative " + tag) : PC_RUNTIME_RECOMMENDED_VER);
                        if (isPre && !label.toLowerCase(Locale.ROOT).contains("pre") && !label.toLowerCase(Locale.ROOT).contains("alpha")) {
                            label = label + " (Pre-release)";
                        }
                        resolvedVer = label;
                        long bytes = pickedApk.optLong("size", 0L);
                        resolvedSizeMb = bytes > 0L ? Math.max(1, (int) Math.round(bytes / (1024.0 * 1024.0))) : PC_RUNTIME_APPROX_SIZE_MB;
                    }
                }
            }
        } catch (Throwable ignored) {
            // Keep default fallback constants on offline or GitHub API limit
        } finally {
            if (conn != null) {
                try { conn.disconnect(); } catch (Throwable ignored) {}
            }
        }
        sPcRuntimeCachedUrl = resolvedUrl;
        sPcRuntimeCachedVer = resolvedVer;
        sPcRuntimeCachedSizeMb = resolvedSizeMb;
        sPcRuntimeCacheTs = now;
        return new PcRuntimeReleaseMeta(resolvedUrl, resolvedVer, resolvedSizeMb);
    }

    private static boolean isIgnoredUtilityExe(String lowerName) {
        return lowerName.startsWith("unins")
            || lowerName.startsWith("uninstall")
            || lowerName.startsWith("unitycrashhandler")
            || lowerName.startsWith("crashreport")
            || lowerName.startsWith("vc_redist")
            || lowerName.startsWith("vcredist")
            || lowerName.startsWith("dxsetup")
            || lowerName.startsWith("dotnet")
            || lowerName.startsWith("directx")
            || lowerName.startsWith("ue4prereq")
            || lowerName.startsWith("ueprereq")
            || lowerName.equals("notification_helper.exe")
            || lowerName.equals("nacl64.exe")
            || lowerName.equals("chromedriver.exe");
    }

    private List<File> collectPcExeCandidates(File rootDir, int maxDepth) {
        List<File> found = new ArrayList<>();
        collectPcExeRecursive(rootDir, 0, maxDepth, found);
        if (found.size() <= 1) return found;
        final String rootNameLower = rootDir != null ? rootDir.getName().toLowerCase(Locale.ROOT) : "";
        final String rootPrefix = rootDir != null ? rootDir.getAbsolutePath() : "";
        java.util.Collections.sort(found, (a, b) -> {
            int depthA = countRelativeDepth(rootPrefix, a.getAbsolutePath());
            int depthB = countRelativeDepth(rootPrefix, b.getAbsolutePath());
            if (depthA != depthB) return Integer.compare(depthA, depthB);
            boolean shipA = a.getName().toLowerCase(Locale.ROOT).endsWith("-shipping.exe");
            boolean shipB = b.getName().toLowerCase(Locale.ROOT).endsWith("-shipping.exe");
            if (shipA != shipB) return shipA ? -1 : 1;
            boolean matchA = !rootNameLower.isEmpty() && a.getName().toLowerCase(Locale.ROOT).contains(rootNameLower);
            boolean matchB = !rootNameLower.isEmpty() && b.getName().toLowerCase(Locale.ROOT).contains(rootNameLower);
            if (matchA != matchB) return matchA ? -1 : 1;
            return Long.compare(b.length(), a.length());
        });
        if (found.size() > 20) {
            return new ArrayList<>(found.subList(0, 20));
        }
        return found;
    }

    private int countRelativeDepth(String rootPath, String filePath) {
        if (rootPath == null || filePath == null || !filePath.startsWith(rootPath)) return 99;
        String rel = filePath.substring(rootPath.length());
        int count = 0;
        for (int i = 0; i < rel.length(); i++) {
            if (rel.charAt(i) == File.separatorChar) count++;
        }
        return count;
    }

    private void collectPcExeRecursive(File dir, int depth, int maxDepth, List<File> out) {
        if (dir == null || !dir.isDirectory() || depth > maxDepth || out.size() >= 60) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (child.isFile()) {
                String lower = child.getName().toLowerCase(Locale.ROOT);
                if (lower.endsWith(".exe") && !isIgnoredUtilityExe(lower)) {
                    out.add(child);
                }
            }
        }
        if (depth >= maxDepth) return;
        for (File child : children) {
            if (child.isDirectory() && !child.getName().startsWith(".")) {
                collectPcExeRecursive(child, depth + 1, maxDepth, out);
            }
        }
    }

    private String detectWindowsPcEngine(File dir, List<File> exeFiles) {
        if (dir == null || !dir.isDirectory() || exeFiles == null || exeFiles.isEmpty()) return null;
        if (findChildIgnoreCase(dir, "UnityPlayer.dll") != null) {
            return "WIN_UNITY";
        }
        File[] children = dir.listFiles();
        if (children != null) {
            for (File child : children) {
                String lower = child.getName().toLowerCase(Locale.ROOT);
                if (child.isDirectory() && lower.endsWith("_data")) {
                    return "WIN_UNITY";
                }
                if (child.isFile()) {
                    if (lower.startsWith("rgss") && lower.endsWith(".dll")) return "WIN_RGSS";
                    if (lower.endsWith(".rgss3a") || lower.endsWith(".rgss2a") || lower.endsWith(".rgssad")) return "WIN_RGSS";
                    if (lower.endsWith(".xp3")) return "WIN_KIRIKIRI";
                }
            }
        }
        File engBin = new File(dir, "Engine/Binaries/Win64");
        if (engBin.isDirectory()) return "WIN_UNREAL";
        for (File exe : exeFiles) {
            if (exe.getName().toLowerCase(Locale.ROOT).endsWith("-shipping.exe")) {
                return "WIN_UNREAL";
            }
        }
        if (findChildIgnoreCase(dir, "Data.wolf") != null
                || new File(dir, "Data/BasicData/Game.dat").isFile()) {
            return "WIN_WOLF";
        }
        File renpyDir = findChildIgnoreCase(dir, "renpy");
        File gameDir = findChildIgnoreCase(dir, "game");
        if (renpyDir != null && renpyDir.isDirectory() && gameDir != null && gameDir.isDirectory()) {
            return "WIN_RENPY";
        }
        return "WIN_EXE";
    }

    private File findWindowsPcGameRoot(File baseDir, List<File> outExes) {
        if (baseDir == null || !baseDir.isDirectory()) return null;
        List<File> directExes = collectPcExeCandidates(baseDir, 1);
        String directEngine = detectWindowsPcEngine(baseDir, directExes);
        if (directEngine != null && !"WIN_EXE".equals(directEngine)) {
            outExes.addAll(collectPcExeCandidates(baseDir, 3));
            return baseDir;
        }
        // Check 1-level child folders for known PC engine root (e.g. extracted ZIP top folder)
        File[] children = baseDir.listFiles();
        if (children != null) {
            for (File child : children) {
                if (!child.isDirectory() || child.getName().startsWith(".")) continue;
                List<File> childExes = collectPcExeCandidates(child, 2);
                String childEng = detectWindowsPcEngine(child, childExes);
                if (childEng != null && (!"WIN_EXE".equals(childEng) || directExes.isEmpty())) {
                    outExes.addAll(collectPcExeCandidates(child, 3));
                    return child;
                }
            }
        }
        List<File> deepExes = collectPcExeCandidates(baseDir, 3);
        if (!deepExes.isEmpty()) {
            outExes.addAll(deepExes);
            return baseDir;
        }
        return null;
    }

    private String extractPcGameCover(File gameRoot) {
        String[] dirNames = new String[] { "", "img", "images", "assets" };
        String[] prefixes = new String[] { "cover", "banner", "header", "title", "icon", "logo" };
        for (String sub : dirNames) {
            File dir = sub.isEmpty() ? gameRoot : findChildIgnoreCase(gameRoot, sub);
            if (dir == null || !dir.isDirectory()) continue;
            for (String pref : prefixes) {
                File[] files = dir.listFiles();
                if (files == null) continue;
                for (File f : files) {
                    if (!f.isFile()) continue;
                    String n = f.getName().toLowerCase(Locale.ROOT);
                    if (n.startsWith(pref) && (n.endsWith(".png") || n.endsWith(".jpg") || n.endsWith(".jpeg") || n.endsWith(".webp"))) {
                        String dataUrl = encodeThumbnailDataUrl(f);
                        if (!dataUrl.isEmpty()) return dataUrl;
                    }
                }
            }
        }
        return "";
    }

    private JSONObject inspectAndBuildPcGameJson(
        String gameId,
        File gameRoot,
        String fallbackName,
        List<File> exeFiles,
        boolean managedCopy,
        String managedDirPath
    ) {
        if (gameRoot == null || exeFiles == null || exeFiles.isEmpty()) return null;
        String engine = detectWindowsPcEngine(gameRoot, exeFiles);
        if (engine == null) engine = "WIN_EXE";
        File primaryExe = exeFiles.get(0);
        String primaryPath;
        try {
            primaryPath = primaryExe.getCanonicalPath();
        } catch (Exception e) {
            primaryPath = primaryExe.getAbsolutePath();
        }
        String title = fallbackName != null ? fallbackName.trim() : "";
        if (title.isEmpty()) {
            String baseName = primaryExe.getName().replaceFirst("(?i)\\.exe$", "");
            title = !gameRoot.getName().isEmpty() ? gameRoot.getName() : baseName;
        }
        JSONArray candArr = new JSONArray();
        for (File exe : exeFiles) {
            try {
                candArr.put(exe.getCanonicalPath());
            } catch (Exception e) {
                candArr.put(exe.getAbsolutePath());
            }
        }
        JSONObject obj = new JSONObject();
        try {
            obj.put("id", gameId);
            obj.put("title", title);
            obj.put("engine", engine);
            obj.put("locale", "");
            obj.put("rootPath", gameRoot.getCanonicalPath());
            obj.put("managedCopy", managedCopy);
            obj.put("managedDirPath", managedDirPath != null ? managedDirPath : "");
            obj.put("coverDataUrl", extractPcGameCover(gameRoot));
            obj.put("launchUrl", "");
            obj.put("exePath", primaryPath);
            obj.put("pcExeCandidates", candArr);
            obj.put("pcContainerId", 1);
            obj.put("pcScreenSize", "1280x720");
            obj.put("pcOverrideContainerConfig", false);
            obj.put("pcExecArgs", "");
            obj.put("addedAt", System.currentTimeMillis());
            obj.put("exists", true);
        } catch (Exception ignored) {
            // ignore
        }
        return obj;
    }

    private synchronized JSONObject upsertRpgMakerGame(JSONObject entry) throws IOException {
        JSONArray reg = loadRpgMakerRegistry();
        String newRoot = entry.optString("rootPath", "");
        String newId = entry.optString("id", "");
        for (int i = 0; i < reg.length(); i++) {
            JSONObject existing = reg.optJSONObject(i);
            if (existing == null) continue;
            if (!newRoot.isEmpty() && newRoot.equals(existing.optString("rootPath", ""))) {
                // Keep existing gameId so save data stays linked!
                try {
                    String keepId = existing.optString("id", newId);
                    entry.put("id", keepId);
                    String curLaunch = entry.optString("launchUrl", "");
                    if (!curLaunch.isEmpty()) {
                        int lastSlash = curLaunch.lastIndexOf('/');
                        String entryPage = (lastSlash >= 0 && lastSlash + 1 < curLaunch.length())
                            ? curLaunch.substring(lastSlash + 1)
                            : "index.html";
                        entry.put("launchUrl", "/rpgmaker/" + keepId + "/" + entryPage);
                    }
                    if (entry.optString("engine", "").startsWith("WIN_")) {
                        if (!existing.optString("exePath", "").isEmpty()) {
                            entry.put("exePath", existing.optString("exePath"));
                        }
                        if (existing.optInt("pcContainerId", 0) > 0) {
                            entry.put("pcContainerId", existing.optInt("pcContainerId", 1));
                        }
                        if (!existing.optString("pcScreenSize", "").isEmpty()) {
                            entry.put("pcScreenSize", existing.optString("pcScreenSize"));
                        }
                        if (existing.has("pcOverrideContainerConfig")) {
                            entry.put("pcOverrideContainerConfig", existing.optBoolean("pcOverrideContainerConfig", false));
                        }
                        if (!existing.optString("pcLaunchMode", "").isEmpty()) {
                            entry.put("pcLaunchMode", existing.optString("pcLaunchMode"));
                        }
                        if (!existing.optString("pcExecArgs", "").isEmpty()) {
                            entry.put("pcExecArgs", existing.optString("pcExecArgs"));
                        }
                    }
                    reg.put(i, entry);
                    saveRpgMakerRegistry(reg);
                    return entry;
                } catch (Exception ignored) {
                    // ignore
                }
            }
        }
        reg.put(entry);
        saveRpgMakerRegistry(reg);
        return entry;
    }

    private String resolveTreeUriToPath(Uri treeUri) {
        if (treeUri == null) return null;
        try {
            String docId = DocumentsContract.getTreeDocumentId(treeUri);
            if (docId == null) return null;
            String[] parts = docId.split(":", 2);
            if (parts.length == 2) {
                if ("primary".equalsIgnoreCase(parts[0])) {
                    return Environment.getExternalStorageDirectory().getAbsolutePath()
                        + (parts[1].isEmpty() ? "" : ("/" + parts[1]));
                }
                File sd = new File("/storage/" + parts[0] + "/" + parts[1]);
                if (sd.exists()) return sd.getAbsolutePath();
            } else if ("primary".equalsIgnoreCase(docId)) {
                return Environment.getExternalStorageDirectory().getAbsolutePath();
            }
        } catch (Exception ignored) {
            // ignore
        }
        return null;
    }

    private volatile String pendingZipCharset = "auto";
    private volatile String pendingMojibakeCharset = "MS932";
    private volatile boolean pendingMojibakeDryRun = true;

    private static final long MAX_RPG_GAME_ARCHIVE_BYTES = RonaArchiveEncoding.MAX_RPG_GAME_ARCHIVE_BYTES;
    private static final long MAX_RPG_GAME_EXTRACTED_BYTES = RonaArchiveEncoding.MAX_RPG_GAME_EXTRACTED_BYTES;
    private static final long MAX_MEDIA_VAULT_ARCHIVE_BYTES = RonaArchiveEncoding.MAX_MEDIA_VAULT_ARCHIVE_BYTES;
    private static int readUint32Le(byte[] b, int off) {
        return RonaArchiveEncoding.readUint32Le(b, off);
    }
    private final RonaArchiveEncoding.UriMetaResolver archiveUriMetaResolver = new RonaArchiveEncoding.UriMetaResolver() {
        @Override
        public File resolveDirectFile(Context ctx, Uri uri) {
            String resolved = resolveRealPathFromUri(ctx, uri, queryDisplayName(ctx, uri));
            return (resolved != null && !resolved.isEmpty()) ? new File(resolved) : null;
        }
        @Override
        public long queryDisplaySize(Context ctx, Uri uri) {
            return KoraOnDevicePlugin.this.queryDisplaySize(ctx, uri);
        }
    };
    private static Charset[] buildZipCandidateCharsets(String preferredCharset) {
        return RonaArchiveEncoding.buildZipCandidateCharsets(preferredCharset);
    }
    private void unzipRpgMakerStream(Context ctx, Uri uri, File destDir, String preferredCharset) throws IOException {
        RonaArchiveEncoding.unzipRpgMakerStream(ctx, uri, destDir, preferredCharset, archiveUriMetaResolver);
    }
    private void unzipArchiveStreamWithLimit(Context ctx, Uri uri, File destDir, String preferredCharset, long maxArchiveBytes, String label) throws IOException {
        RonaArchiveEncoding.unzipArchiveStreamWithLimit(ctx, uri, destDir, preferredCharset, maxArchiveBytes, label, archiveUriMetaResolver);
    }
    @PluginMethod
    public void pickRpgMakerFolder(PluginCall call) {
        if (!hasAllFilesAccess()) {
            call.reject("외부 폴더의 게임을 직접 실행하려면 먼저 '모든 파일 접근 권한'을 허용해 주세요. (또는 ZIP 가져오기 사용)");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickRpgMakerFolder");
    }

    @ActivityCallback
    private void handlePickRpgMakerFolder(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("폴더 선택이 취소되었습니다.");
            return;
        }
        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("선택된 폴더 URI가 비어 있습니다.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            try {
                String realPath = resolveTreeUriToPath(treeUri);
                if (realPath == null || realPath.trim().isEmpty()) {
                    call.reject("선택한 폴더의 실제 저장소 경로를 확인할 수 없습니다. 내부 저장소의 폴더를 선택하거나 ZIP으로 가져와 주세요.");
                    return;
                }
                File pickedDir = new File(realPath);
                if (!pickedDir.isDirectory() || !pickedDir.canRead()) {
                    call.reject("폴더에 접근할 수 없습니다: " + realPath + " (모든 파일 접근 권한을 확인해 주세요)");
                    return;
                }
                File gameRoot = findRpgMakerGameRoot(pickedDir, 4);
                String gameId = "rm_" + System.currentTimeMillis() + "_" + Math.abs(pickedDir.getAbsolutePath().hashCode() % 10000);
                boolean managedCopy = false;
                String managedDirPath = "";
                if (gameRoot == null) {
                    // Check for packed Electron `resources/app.asar` (e.g. TyranoBuilder v2 PC .exe builds)
                    File asarFile = findElectronAsar(pickedDir, 3);
                    if (asarFile != null) {
                        File extractDir = new File(getRpgMakerManagedGamesDir(), gameId);
                        if (!extractDir.exists()) extractDir.mkdirs();
                        ensureNoMediaFile(extractDir, false);
                        extractElectronAsar(asarFile, extractDir);
                        gameRoot = findRpgMakerGameRoot(extractDir, 3);
                        if (gameRoot != null) {
                            managedCopy = true;
                            managedDirPath = extractDir.getAbsolutePath();
                        } else {
                            deleteDirRecursive(extractDir);
                        }
                    }
                }
                if (gameRoot == null) {
                    // Check for packed NW.js `package.nw` archive
                    File pkgNwFile = findPackageNw(pickedDir, 2);
                    if (pkgNwFile != null) {
                        File extractDir = new File(getRpgMakerManagedGamesDir(), gameId);
                        if (!extractDir.exists()) extractDir.mkdirs();
                        ensureNoMediaFile(extractDir, false);
                        extractZipFile(pkgNwFile, extractDir);
                        gameRoot = findRpgMakerGameRoot(extractDir, 3);
                        if (gameRoot != null) {
                            managedCopy = true;
                            managedDirPath = extractDir.getAbsolutePath();
                        } else {
                            deleteDirRecursive(extractDir);
                        }
                    }
                }
                if (gameRoot == null) {
                    // Check for Windows PC (.exe) build for optional native PC runtime launch
                    List<File> pcExes = new ArrayList<>();
                    File pcRoot = findWindowsPcGameRoot(pickedDir, pcExes);
                    if (pcRoot != null && !pcExes.isEmpty()) {
                        JSONObject pcBuilt = inspectAndBuildPcGameJson(
                            gameId, pcRoot, pickedDir.getName(), pcExes, false, ""
                        );
                        if (pcBuilt != null) {
                            JSONObject saved = upsertRpgMakerGame(pcBuilt);
                            call.resolve(new JSObject(saved.toString()));
                            return;
                        }
                    }
                    call.reject("선택한 폴더에서 지원되는 게임(웹/WASM 또는 PC .exe)을 찾지 못했습니다.");
                    return;
                }
                ensureNoMediaFile(gameRoot, false);
                JSONObject built = inspectAndBuildRpgGameJson(gameId, gameRoot, pickedDir.getName(), managedCopy, managedDirPath);
                if (built == null) {
                    call.reject("게임 메타데이터 분석에 실패했습니다.");
                    return;
                }
                JSONObject saved = upsertRpgMakerGame(built);
                call.resolve(new JSObject(saved.toString()));
            } catch (Throwable e) {
                call.reject("게임 폴더 등록 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void importRpgMakerZip(PluginCall call) {
        pendingZipCharset = call.getString("charset", "auto");
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "application/zip", "application/x-zip-compressed", "application/octet-stream" });
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "handleImportRpgMakerZip");
    }

    @ActivityCallback
    private void handleImportRpgMakerZip(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("ZIP 선택이 취소되었습니다.");
            return;
        }
        Uri uri = result.getData().getData();
        if (uri == null) {
            call.reject("선택된 파일 URI가 비어 있습니다.");
            return;
        }

        final String chosenCharset = pendingZipCharset;
        IO_EXECUTOR.execute(() -> {
            String gameId = "rm_" + System.currentTimeMillis();
            File extractDir = new File(getRpgMakerManagedGamesDir(), gameId);
            try {
                String displayName = queryDisplayName(getContext(), uri);
                String fallbackTitle = displayName != null
                    ? displayName.replaceFirst("(?i)\\.zip$", "")
                    : "Game";

                if (!extractDir.exists()) extractDir.mkdirs();
                ensureNoMediaFile(extractDir, false);
                unzipRpgMakerStream(getContext(), uri, extractDir, chosenCharset);

                File gameRoot = findRpgMakerGameRoot(extractDir, 4);
                if (gameRoot == null) {
                    File asarFile = findElectronAsar(extractDir, 4);
                    if (asarFile != null) {
                        File asarOut = new File(extractDir, "app_asar");
                        extractElectronAsar(asarFile, asarOut);
                        gameRoot = findRpgMakerGameRoot(asarOut, 3);
                    }
                }
                if (gameRoot == null) {
                    File pkgNwFile = findPackageNw(extractDir, 3);
                    if (pkgNwFile != null) {
                        File nwOut = new File(extractDir, "nw_pkg");
                        extractZipFile(pkgNwFile, nwOut);
                        gameRoot = findRpgMakerGameRoot(nwOut, 3);
                    }
                }
                if (gameRoot == null) {
                    List<File> pcExes = new ArrayList<>();
                    File pcRoot = findWindowsPcGameRoot(extractDir, pcExes);
                    if (pcRoot != null && !pcExes.isEmpty()) {
                        // PC external runtime (GameNative) cannot read KORA's private filesDir or dot-prefixed folders;
                        // relocate to Download/KoraPcGames/<gameId> with .nomedia so Gallery/Players never index game assets.
                        File publicGamesBase = getPcManagedGamesDir();
                        ensureNoMediaFile(publicGamesBase, false);
                        File publicDest = new File(publicGamesBase, gameId);
                        boolean relocated = extractDir.renameTo(publicDest);
                        if (!relocated) {
                            try {
                                if (!publicDest.exists()) publicDest.mkdirs();
                                ensureNoMediaFile(publicDest, false);
                                copyDirectoryRecursive(extractDir, publicDest);
                                relocated = true;
                            } catch (IOException copyErr) {
                                deleteDirRecursive(publicDest);
                                if (!publicDest.exists()) publicDest.mkdirs();
                                ensureNoMediaFile(publicDest, false);
                                unzipRpgMakerStream(getContext(), uri, publicDest, chosenCharset);
                                relocated = true;
                            }
                        }
                        ensureNoMediaFile(publicDest, false);
                        deleteDirRecursive(extractDir);
                        pcExes.clear();
                        pcRoot = findWindowsPcGameRoot(publicDest, pcExes);
                        if (pcRoot != null && !pcExes.isEmpty()) {
                            if (!pcRoot.equals(publicDest)) {
                                ensureNoMediaFile(pcRoot, false);
                            }
                            try {
                                File imeDir = stageWineImeBridge();
                                writePcGameLauncherBatch(pcRoot, pcExes.get(0), "", imeDir);
                            } catch (Throwable ignored) {
                                // Non-fatal: bridge launcher can also be created on launch
                            }
                            JSONObject pcBuilt = inspectAndBuildPcGameJson(
                                gameId, pcRoot, fallbackTitle, pcExes, true, publicDest.getAbsolutePath()
                            );
                            if (pcBuilt != null) {
                                JSONObject saved = upsertRpgMakerGame(pcBuilt);
                                call.resolve(new JSObject(saved.toString()));
                                return;
                            }
                        }
                        deleteDirRecursive(publicDest);
                        call.reject("PC 게임 폴더(Download/KoraPcGames)에 게임을 배치하지 못했습니다. '모든 파일 접근 권한'을 확인하거나 압축을 풀어 폴더 추가를 사용해 주세요.");
                        return;
                    }
                    deleteDirRecursive(extractDir);
                    call.reject("ZIP 압축 안에 지원되는 게임(웹/WASM 또는 PC .exe)이 없습니다.");
                    return;
                }
                ensureNoMediaFile(extractDir, false);
                ensureNoMediaFile(gameRoot, false);
                JSONObject built = inspectAndBuildRpgGameJson(gameId, gameRoot, fallbackTitle, true, extractDir.getAbsolutePath());
                if (built == null) {
                    deleteDirRecursive(extractDir);
                    call.reject("게임 구조를 인식하지 못했습니다.");
                    return;
                }
                JSONObject saved = upsertRpgMakerGame(built);
                call.resolve(new JSObject(saved.toString()));
            } catch (Throwable e) {
                deleteDirRecursive(extractDir);
                call.reject("ZIP 게임 가져오기 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void registerRpgMakerGamePath(PluginCall call) {
        String rawPath = call.getString("path", "");
        if (rawPath == null || rawPath.trim().isEmpty()) {
            call.reject("게임 폴더 경로를 입력해 주세요.");
            return;
        }
        IO_EXECUTOR.execute(() -> {
            try {
                File dir = new File(rawPath.trim());
                if (!dir.exists() || !dir.isDirectory() || !dir.canRead()) {
                    call.reject("폴더에 접근할 수 없습니다: " + rawPath.trim());
                    return;
                }
                File gameRoot = findRpgMakerGameRoot(dir, 4);
                String gameId = "rm_" + System.currentTimeMillis() + "_" + Math.abs(dir.getAbsolutePath().hashCode() % 10000);
                boolean managedCopy = false;
                String managedDirPath = "";
                if (gameRoot == null) {
                    File asarFile = findElectronAsar(dir, 3);
                    if (asarFile != null) {
                        File extractDir = new File(getRpgMakerManagedGamesDir(), gameId);
                        if (!extractDir.exists()) extractDir.mkdirs();
                        ensureNoMediaFile(extractDir, false);
                        extractElectronAsar(asarFile, extractDir);
                        gameRoot = findRpgMakerGameRoot(extractDir, 3);
                        if (gameRoot != null) {
                            managedCopy = true;
                            managedDirPath = extractDir.getAbsolutePath();
                        } else {
                            deleteDirRecursive(extractDir);
                        }
                    }
                }
                if (gameRoot == null) {
                    File pkgNwFile = findPackageNw(dir, 2);
                    if (pkgNwFile != null) {
                        File extractDir = new File(getRpgMakerManagedGamesDir(), gameId);
                        if (!extractDir.exists()) extractDir.mkdirs();
                        ensureNoMediaFile(extractDir, false);
                        extractZipFile(pkgNwFile, extractDir);
                        gameRoot = findRpgMakerGameRoot(extractDir, 3);
                        if (gameRoot != null) {
                            managedCopy = true;
                            managedDirPath = extractDir.getAbsolutePath();
                        } else {
                            deleteDirRecursive(extractDir);
                        }
                    }
                }
                if (gameRoot == null) {
                    List<File> pcExes = new ArrayList<>();
                    File pcRoot = findWindowsPcGameRoot(dir, pcExes);
                    if (pcRoot != null && !pcExes.isEmpty()) {
                        JSONObject pcBuilt = inspectAndBuildPcGameJson(
                            gameId, pcRoot, dir.getName(), pcExes, false, ""
                        );
                        if (pcBuilt != null) {
                            JSONObject saved = upsertRpgMakerGame(pcBuilt);
                            call.resolve(new JSObject(saved.toString()));
                            return;
                        }
                    }
                    call.reject("해당 경로에서 지원되는 게임(웹/WASM 또는 PC .exe)을 찾지 못했습니다.");
                    return;
                }
                ensureNoMediaFile(gameRoot, false);
                JSONObject built = inspectAndBuildRpgGameJson(gameId, gameRoot, dir.getName(), managedCopy, managedDirPath);
                if (built == null) {
                    call.reject("게임 구조를 분석할 수 없습니다.");
                    return;
                }
                JSONObject saved = upsertRpgMakerGame(built);
                call.resolve(new JSObject(saved.toString()));
            } catch (Throwable e) {
                call.reject("경로 등록 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void scanRpgMakerGames(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                List<File> roots = new ArrayList<>();
                File ext = Environment.getExternalStorageDirectory();
                if (ext != null && ext.exists()) {
                    roots.add(new File(ext, "Download"));
                    roots.add(new File(ext, "Games"));
                    roots.add(new File(ext, "RPGMaker"));
                    roots.add(new File(ext, "JoiPlay"));
                    roots.add(new File(ext, "RonaAI"));
                    roots.add(new File(ext, "KoraStudio"));
                    roots.add(new File(ext, "Documents"));
                }
                File vaultGamesDir = getKoraVaultGamesDir(getContext());
                if (vaultGamesDir != null && vaultGamesDir.exists()) {
                    roots.add(vaultGamesDir);
                }
                File legacyVaultGamesDir = getLegacyKoraVaultGamesDir(getContext());
                if (legacyVaultGamesDir != null && legacyVaultGamesDir.exists()) {
                    roots.add(legacyVaultGamesDir);
                }

                JSArray scannedArr = new JSArray();
                Set<String> foundRoots = new HashSet<>();
                for (File root : roots) {
                    if (root.exists() && root.isDirectory() && root.canRead()) {
                        scannedArr.put(root.getAbsolutePath());
                        scanRpgMakerRecursive(root, 0, 3, foundRoots);
                    }
                }

                int addedCount = 0;
                JSONArray reg = loadRpgMakerRegistry();
                Set<String> existingPaths = new HashSet<>();
                for (int i = 0; i < reg.length(); i++) {
                    JSONObject item = reg.optJSONObject(i);
                    if (item != null) existingPaths.add(item.optString("rootPath", ""));
                }

                for (String canonicalPath : foundRoots) {
                    if (existingPaths.contains(canonicalPath)) continue;
                    File gameRoot = new File(canonicalPath);
                    String gameId = "rm_" + System.currentTimeMillis() + "_" + Math.abs(canonicalPath.hashCode() % 100000);
                    JSONObject built = inspectAndBuildRpgGameJson(gameId, gameRoot, "", false, "");
                    if (built != null) {
                        upsertRpgMakerGame(built);
                        existingPaths.add(canonicalPath);
                        addedCount++;
                    }
                }

                JSObject ret = new JSObject();
                ret.put("games", new JSArray(loadRpgMakerRegistry().toString()));
                ret.put("scannedRoots", scannedArr);
                ret.put("hasAllFilesAccess", hasAllFilesAccess());
                ret.put("addedCount", addedCount);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("게임 자동 스캔 실패: " + e.getMessage());
            }
        });
    }

    private void scanRpgMakerRecursive(File dir, int depth, int maxDepth, Set<String> foundRoots) {
        if (depth > maxDepth || dir == null || !dir.isDirectory()) return;
        String engine = detectRpgMakerEngine(dir);
        if (engine != null) {
            try {
                foundRoots.add(dir.getCanonicalPath());
            } catch (Exception e) {
                foundRoots.add(dir.getAbsolutePath());
            }
            return; // Don't recurse inside an already-found game root
        }
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (!child.isDirectory()) continue;
            String n = child.getName();
            if (n.startsWith(".") || n.equalsIgnoreCase("Android") || n.equalsIgnoreCase("node_modules")) continue;
            scanRpgMakerRecursive(child, depth + 1, maxDepth, foundRoots);
        }
    }

    @PluginMethod
    public void listRpgMakerGames(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                ensureManagedGameDirsHiddenFromMediaStore();
                JSONArray reg = loadRpgMakerRegistry();
                JSArray out = new JSArray();
                for (int i = 0; i < reg.length(); i++) {
                    JSONObject item = reg.optJSONObject(i);
                    if (item == null) continue;
                    String rp = item.optString("rootPath", "");
                    boolean exists = !rp.isEmpty() && new File(rp).isDirectory();
                    item.put("exists", exists);
                    out.put(new JSObject(item.toString()));
                }
                JSObject ret = new JSObject();
                ret.put("games", out);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("게임 목록 조회 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void deleteRpgMakerGame(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || id.trim().isEmpty()) {
            call.reject("삭제할 게임 ID가 필요합니다.");
            return;
        }
        IO_EXECUTOR.execute(() -> {
            try {
                boolean removed = false;
                File dirToDelete = null;
                Context ctx = getContext();
                synchronized (this) {
                    JSONArray reg = loadRpgMakerRegistry();
                    JSONArray next = new JSONArray();
                    for (int i = 0; i < reg.length(); i++) {
                        JSONObject item = reg.optJSONObject(i);
                        if (item == null) continue;
                        if (id.equals(item.optString("id", ""))) {
                            removed = true;
                            if (item.optBoolean("managedCopy", false)) {
                                String managedDir = item.optString("managedDirPath", "");
                                if (!managedDir.isEmpty() && ctx != null) {
                                    File f = new File(managedDir);
                                    File vaultGamesRoot = getKoraVaultGamesDir(ctx).getCanonicalFile();
                                    File legacyVaultGamesDir = getLegacyKoraVaultGamesDir(ctx);
                                    File legacyVaultGamesRoot = legacyVaultGamesDir != null ? legacyVaultGamesDir.getCanonicalFile() : null;
                                    File legacyDotManagedRoot = getLegacyDotRpgMakerManagedGamesDir().getCanonicalFile();
                                    File legacyManagedRoot = getLegacyRpgMakerManagedGamesDir().getCanonicalFile();
                                    File publicGamesRoot = getPcManagedGamesDir().getCanonicalFile();
                                    File legacyHiddenPublicGamesRoot = getLegacyHiddenPcManagedGamesDir().getCanonicalFile();
                                    File legacyPublicGamesRoot = getLegacyPcManagedGamesDir().getCanonicalFile();
                                    String fp = f.getCanonicalPath();
                                    boolean isPublicPcManaged = fp.startsWith(publicGamesRoot.getPath() + File.separator)
                                        || fp.startsWith(legacyHiddenPublicGamesRoot.getPath() + File.separator)
                                        || fp.startsWith(legacyPublicGamesRoot.getPath() + File.separator);
                                    if (fp.startsWith(vaultGamesRoot.getPath() + File.separator)
                                            || (legacyVaultGamesRoot != null && fp.startsWith(legacyVaultGamesRoot.getPath() + File.separator))
                                            || fp.startsWith(legacyDotManagedRoot.getPath() + File.separator)
                                            || fp.startsWith(legacyManagedRoot.getPath() + File.separator)
                                            || isPublicPcManaged) {
                                        dirToDelete = f;
                                    }
                                }
                            }
                        } else {
                            next.put(item);
                        }
                    }
                    saveRpgMakerRegistry(next);
                }
                if (dirToDelete != null) {
                    deleteDirRecursive(dirToDelete);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("removed", removed);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("게임 제거 실패: " + e.getMessage());
            }
        });
    }

    // ==================== 8. Standalone Locale Emulator Config & Mojibake Filename Repair ====================

    @PluginMethod
    public void saveLocaleConfig(PluginCall call) {
        String configJson = call.getString("configJson", "");
        if (configJson == null || configJson.trim().isEmpty()) {
            call.reject("로케일 설정 JSON이 비어 있습니다.");
            return;
        }
        IO_EXECUTOR.execute(() -> {
            try {
                // Validate JSON syntax before persisting
                new JSONObject(configJson);
                File cfgFile = new File(getContext().getFilesDir(), "locale_config.json");
                try (FileOutputStream fos = new FileOutputStream(cfgFile, false)) {
                    fos.write(configJson.getBytes(StandardCharsets.UTF_8));
                    fos.flush();
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("로케일 설정 저장 실패: " + e.getMessage());
            }
        });
    }

    private void repairMojibakeRecursive(File dir, Charset targetCharset, boolean dryRun, int[] stats, JSONArray samples) {
        RonaArchiveEncoding.repairMojibakeRecursive(dir, targetCharset, dryRun, stats, samples);
    }
    private void executeMojibakeRepair(PluginCall call, File dir, String sourceCharsetName, boolean dryRun) {
        IO_EXECUTOR.execute(() -> {
            try {
                if (dir == null || !dir.isDirectory() || !dir.canRead()) {
                    call.reject("폴더에 접근할 수 없습니다. 모든 파일 접근 권한을 확인해 주세요.");
                    return;
                }
                Charset cs = Charset.forName(
                    (sourceCharsetName == null || sourceCharsetName.isEmpty()) ? "MS932" : sourceCharsetName
                );
                int[] stats = new int[] { 0, 0 }; // [scanned, repaired]
                JSArray samples = new JSArray();
                repairMojibakeRecursive(dir, cs, dryRun, stats, samples);

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("folderPath", dir.getAbsolutePath());
                ret.put("scannedCount", stats[0]);
                ret.put("repairedCount", stats[1]);
                ret.put("samples", samples);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("파일명 깨짐 복구 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void pickAndRepairMojibakeFolder(PluginCall call) {
        if (!hasAllFilesAccess()) {
            call.reject("폴더 파일명을 복구하려면 먼저 '모든 파일 접근 권한'을 허용해 주세요.");
            return;
        }
        pendingMojibakeCharset = call.getString("sourceCharset", "MS932");
        pendingMojibakeDryRun = safeBool(call, "dryRun", true);
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickMojibakeFolder");
    }

    @ActivityCallback
    private void handlePickMojibakeFolder(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("폴더 선택이 취소되었습니다.");
            return;
        }
        Uri treeUri = result.getData().getData();
        String realPath = resolveTreeUriToPath(treeUri);
        if (realPath == null || realPath.isEmpty()) {
            call.reject("선택한 폴더의 실제 저장소 경로를 확인할 수 없습니다.");
            return;
        }
        executeMojibakeRepair(call, new File(realPath), pendingMojibakeCharset, pendingMojibakeDryRun);
    }

    @PluginMethod
    public void repairMojibakeFolder(PluginCall call) {
        String path = call.getString("path", "");
        String cs = call.getString("sourceCharset", "MS932");
        boolean dryRun = safeBool(call, "dryRun", false);
        if (path == null || path.trim().isEmpty()) {
            call.reject("복구할 폴더 경로를 입력해 주세요.");
            return;
        }
        executeMojibakeRepair(call, new File(path.trim()), cs, dryRun);
    }

    @PluginMethod
    public void setScreenOrientation(PluginCall call) {
        String orientation = call.getString("orientation", call.getString("mode", "auto"));
        Activity activity = getActivity();
        if (activity == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
            return;
        }
        int requested;
        if ("landscape".equalsIgnoreCase(orientation)) {
            requested = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        } else if ("portrait".equalsIgnoreCase(orientation)) {
            requested = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT;
        } else {
            requested = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
        }
        activity.runOnUiThread(() -> {
            try {
                activity.setRequestedOrientation(requested);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("orientation", orientation);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("화면 방향 전환 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void setImmersiveMode(PluginCall call) {
        boolean enabled = call.getData().has("enabled")
            ? safeBool(call, "enabled", false)
            : safeBool(call, "immersive", false);
        Activity activity = getActivity();
        if (activity == null || activity.getWindow() == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                android.view.Window win = activity.getWindow();
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
                    android.view.WindowManager.LayoutParams lp = win.getAttributes();
                    lp.layoutInDisplayCutoutMode = enabled
                        ? android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                        : android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
                    win.setAttributes(lp);
                }
                androidx.core.view.WindowInsetsControllerCompat controller =
                    androidx.core.view.WindowCompat.getInsetsController(win, win.getDecorView());
                if (controller != null) {
                    if (enabled) {
                        controller.setSystemBarsBehavior(
                            androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                        );
                        controller.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars());
                    } else {
                        controller.show(androidx.core.view.WindowInsetsCompat.Type.systemBars());
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("enabled", enabled);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("전체화면 모드 전환 실패: " + e.getMessage());
            }
        });
    }

    private static final class ResolvedPcRuntime {
        final String packageName;
        final String versionName;
        final String displayName;
        final boolean directLaunchSupported;

        ResolvedPcRuntime(
            String packageName,
            String versionName,
            String displayName,
            boolean directLaunchSupported
        ) {
            this.packageName = packageName;
            this.versionName = versionName;
            this.displayName = displayName;
            this.directLaunchSupported = directLaunchSupported;
        }
    }

    private ResolvedPcRuntime resolveInstalledPcRuntime(String preferredPkg) {
        PackageManager pm = getContext().getPackageManager();
        List<String> candidates = new ArrayList<>();
        if (preferredPkg != null && !preferredPkg.trim().isEmpty()) {
            candidates.add(preferredPkg.trim());
        }
        for (String p : PC_RUNTIME_PACKAGES) {
            if (!candidates.contains(p)) candidates.add(p);
        }
        for (String pkg : candidates) {
            try {
                PackageInfo info = pm.getPackageInfo(pkg, 0);
                String ver = info.versionName != null ? info.versionName : "";
                CharSequence labelCs = info.applicationInfo != null ? info.applicationInfo.loadLabel(pm) : pkg;
                String displayName = labelCs != null ? labelCs.toString() : pkg;
                Intent launchCheck = new Intent("app.gamenative.LAUNCH_GAME");
                launchCheck.setPackage(pkg);
                List<ResolveInfo> resolved = pm.queryIntentActivities(launchCheck, 0);
                boolean directSupported = resolved != null && !resolved.isEmpty();
                return new ResolvedPcRuntime(pkg, ver, displayName, directSupported);
            } catch (PackageManager.NameNotFoundException ignored) {
                // try next candidate package
            } catch (Throwable ignored) {
                // package query error
            }
        }
        return null;
    }

    private static String androidPathToWineDosPath(String absPath) {
        if (absPath == null) return "";
        String norm = absPath.replace('\\', '/').trim();
        File extRoot = Environment.getExternalStorageDirectory();
        String extPrefix = extRoot != null ? extRoot.getAbsolutePath().replace('\\', '/') : "/storage/emulated/0";
        String downloadPrefix = extPrefix + "/Download";
        if (norm.equalsIgnoreCase(downloadPrefix) || norm.toLowerCase(Locale.ROOT).startsWith(downloadPrefix.toLowerCase(Locale.ROOT) + "/")) {
            String rel = norm.length() > downloadPrefix.length() ? norm.substring(downloadPrefix.length() + 1) : "";
            return "D:\\" + rel.replace('/', '\\');
        }
        return "Z:" + norm.replace('/', '\\');
    }

    @PluginMethod
    public void getPcRuntimeStatus(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                ResolvedPcRuntime rt = resolveInstalledPcRuntime(null);
                PcRuntimeReleaseMeta latestMeta = resolveLatestPcRuntimeRelease();
                File pcGamesRoot = getPcManagedGamesDir();
                File imeDir = new File(pcGamesRoot, "ime");
                JSObject ret = new JSObject();
                ret.put("installed", rt != null);
                ret.put("packageName", rt != null ? rt.packageName : "");
                ret.put("versionName", rt != null ? rt.versionName : "");
                ret.put("displayName", rt != null ? rt.displayName : "GameNative (미설치)");
                ret.put("directLaunchSupported", rt != null && rt.directLaunchSupported);
                ret.put("downloadUrl", latestMeta.downloadUrl);
                ret.put("releasesUrl", PC_RUNTIME_RELEASES_URL);
                ret.put("recommendedVersion", latestMeta.recommendedVersion);
                ret.put("approxSizeMb", latestMeta.approxSizeMb);
                ret.put("imeOverlayGranted", hasPcImeOverlayPermission());
                ret.put("pcGamesRootPath", pcGamesRoot.getAbsolutePath());
                ret.put("imeBridgeDirPath", imeDir.getAbsolutePath());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("PC 런타임 상태 조회 실패: " + e.getMessage());
            }
        });
    }

    private boolean hasPcImeOverlayPermission() {
        Context ctx = getContext();
        if (ctx == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        try {
            return Settings.canDrawOverlays(ctx);
        } catch (Throwable ignored) {
            return false;
        }
    }

    @PluginMethod
    public void requestPcImeOverlayPermission(PluginCall call) {
        if (hasPcImeOverlayPermission()) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            ret.put("openedSettings", false);
            call.resolve(ret);
            return;
        }
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Android 컨텍스트를 찾을 수 없습니다.");
            return;
        }
        Intent intent = new Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:" + ctx.getPackageName())
        );
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Activity act = getActivity();
        Runnable launcher = () -> {
            try {
                if (act != null) {
                    act.startActivity(intent);
                } else {
                    ctx.startActivity(intent);
                }
                JSObject ret = new JSObject();
                ret.put("granted", false);
                ret.put("openedSettings", true);
                call.resolve(ret);
            } catch (Throwable primaryErr) {
                try {
                    Intent fallback = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION);
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    if (act != null) act.startActivity(fallback);
                    else ctx.startActivity(fallback);
                    JSObject ret = new JSObject();
                    ret.put("granted", false);
                    ret.put("openedSettings", true);
                    call.resolve(ret);
                } catch (Throwable t) {
                    call.reject("다른 앱 위에 표시 권한 설정 열기 실패: " + t.getMessage());
                }
            }
        };
        if (act != null) {
            act.runOnUiThread(launcher);
        } else {
            launcher.run();
        }
    }

    private boolean startPcImeOverlayService(Context ctx, File imeDir, String token) {
        if (ctx == null || !hasPcImeOverlayPermission() || imeDir == null) return false;
        try {
            Intent ov = new Intent(ctx, KoraPcImeOverlayService.class);
            ov.setAction(KoraPcImeOverlayService.ACTION_START);
            ov.putExtra(KoraPcImeOverlayService.EXTRA_IME_DIR, imeDir.getAbsolutePath());
            ov.putExtra(KoraPcImeOverlayService.EXTRA_IME_TOKEN, token != null ? token : "");
            ctx.startService(ov);
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    @PluginMethod
    public void startPcImeOverlay(PluginCall call) {
        final boolean stopOnly = safeBool(call, "stop", false);
        final Activity act = getActivity();
        final Context ctx = act != null ? act : getContext();
        if (ctx == null) {
            call.reject("Android 컨텍스트를 찾을 수 없습니다.");
            return;
        }
        if (stopOnly) {
            Runnable stopTask = () -> {
                try {
                    Intent ov = new Intent(ctx, KoraPcImeOverlayService.class);
                    ov.setAction(KoraPcImeOverlayService.ACTION_STOP);
                    ctx.startService(ov);
                } catch (Throwable ignored) {
                    // Ignore stop failure
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("active", false);
                call.resolve(ret);
            };
            if (act != null) act.runOnUiThread(stopTask);
            else stopTask.run();
            return;
        }
        if (!hasPcImeOverlayPermission()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("active", false);
            ret.put("permissionNeeded", true);
            call.resolve(ret);
            return;
        }
        IO_EXECUTOR.execute(() -> {
            final File imeDir = stageWineImeBridge();
            final String imeDirPath = imeDir != null ? imeDir.getAbsolutePath() : "";
            Runnable startTask = () -> {
                boolean active = startPcImeOverlayService(ctx, imeDir, "");
                JSObject ret = new JSObject();
                ret.put("ok", active);
                ret.put("active", active);
                ret.put("imeBridgeDirPath", imeDirPath);
                call.resolve(ret);
            };
            if (act != null) act.runOnUiThread(startTask);
            else startTask.run();
        });
    }

    @PluginMethod
    public void openPcRuntimeApp(PluginCall call) {
        final String prefPkg = call.getString("packageName", "");
        final boolean startOverlay = safeBool(call, "startOverlay", false);
        final ResolvedPcRuntime rt = resolveInstalledPcRuntime(prefPkg);
        if (rt == null) {
            call.reject("GameNative 앱이 설치되어 있지 않습니다.");
            return;
        }
        final Intent launch = getContext().getPackageManager().getLaunchIntentForPackage(rt.packageName);
        if (launch == null) {
            call.reject("GameNative 실행 인텐트를 찾을 수 없습니다.");
            return;
        }
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        final Activity act = getActivity();
        final Context ctx = act != null ? act : getContext();
        IO_EXECUTOR.execute(() -> {
            final File imeDir = startOverlay ? stageWineImeBridge() : null;
            Runnable runLaunch = () -> {
                try {
                    if (startOverlay && imeDir != null) {
                        startPcImeOverlayService(ctx, imeDir, "");
                    }
                    ctx.startActivity(launch);
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    call.resolve(ret);
                } catch (Throwable t) {
                    call.reject("GameNative 실행 실패: " + t.getMessage());
                }
            };
            if (act != null) {
                act.runOnUiThread(runLaunch);
            } else {
                runLaunch.run();
            }
        });
    }

    @PluginMethod
    public void uninstallPcRuntime(PluginCall call) {
        String pkg = call.getString("packageName", "");
        ResolvedPcRuntime rt = resolveInstalledPcRuntime(pkg);
        String targetPkg = (pkg != null && !pkg.trim().isEmpty())
            ? pkg.trim()
            : (rt != null ? rt.packageName : "");
        if (targetPkg.isEmpty()) {
            call.reject("제거할 PC 런타임 패키지를 찾을 수 없습니다.");
            return;
        }
        Intent delIntent = new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + targetPkg));
        delIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Activity act = getActivity();
        if (act != null) {
            act.runOnUiThread(() -> {
                try {
                    act.startActivity(delIntent);
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    call.resolve(ret);
                } catch (Throwable t) {
                    call.reject("PC 런타임 제거 화면 실행 실패: " + t.getMessage());
                }
            });
        } else {
            try {
                getContext().startActivity(delIntent);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Throwable t) {
                call.reject("PC 런타임 제거 화면 실행 실패: " + t.getMessage());
            }
        }
    }

    private static byte[] readAllBytesBounded(File file, int maxBytes) throws IOException {
        try (FileInputStream fis = new FileInputStream(file);
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int total = 0;
            int r;
            while ((r = fis.read(buf)) > 0) {
                int take = Math.min(r, maxBytes - total);
                if (take > 0) {
                    baos.write(buf, 0, take);
                    total += take;
                }
                if (total >= maxBytes) break;
            }
            return baos.toByteArray();
        }
    }

    private boolean extractAssetBinaryIfChanged(Context ctx, String assetName, File outFile) {
        byte[] assetBytes;
        try (InputStream is = ctx.getAssets().open(assetName);
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) > 0) {
                baos.write(buf, 0, n);
            }
            assetBytes = baos.toByteArray();
        } catch (Throwable assetMissing) {
            return outFile.isFile() && outFile.length() > 1024;
        }
        if (assetBytes.length < 1024) return false;

        boolean needsWrite = !outFile.isFile() || outFile.length() != assetBytes.length;
        if (!needsWrite) {
            try {
                byte[] disk = readAllBytesBounded(outFile, assetBytes.length + 1);
                if (disk.length != assetBytes.length) {
                    needsWrite = true;
                } else {
                    for (int i = 0; i < assetBytes.length; i++) {
                        if (disk[i] != assetBytes[i]) {
                            needsWrite = true;
                            break;
                        }
                    }
                }
            } catch (Throwable ignored) {
                needsWrite = true;
            }
        }
        if (needsWrite) {
            try (FileOutputStream fos = new FileOutputStream(outFile, false)) {
                fos.write(assetBytes);
            } catch (Throwable ignored) {
                // Existing exe may already be running inside an open Wine session
            }
        }
        return outFile.isFile() && outFile.length() > 1024;
    }

    private File stageWineImeBridge() {
        try {
            File imeDir = new File(getPcManagedGamesDir(), "ime");
            if (!imeDir.exists()) imeDir.mkdirs();
            ensureNoMediaFile(imeDir, false);

            // Clean up any queued payloads or old cheat/heartbeat files before starting a new bridge session
            File[] existing = imeDir.listFiles();
            if (existing != null) {
                for (File f : existing) {
                    if (f == null || !f.isFile()) continue;
                    String name = f.getName();
                    boolean isStaleMsg = name.startsWith("msg_") && (name.endsWith(".bin") || name.endsWith(".tmp"));
                    boolean isStaleIpc = name.startsWith("cheat_cmd.") || name.startsWith("cheat_res.") || name.startsWith("bridge_status.");
                    if (isStaleMsg || isStaleIpc) {
                        //noinspection ResultOfMethodCallIgnored
                        f.delete();
                    }
                }
            }

            Context ctx = getContext();
            if (ctx == null) return imeDir;

            boolean has64 = extractAssetBinaryIfChanged(ctx, "kora_ime_bridge64.exe", new File(imeDir, "kora_ime_bridge64.exe"));
            boolean has32 = extractAssetBinaryIfChanged(ctx, "kora_ime_bridge.exe", new File(imeDir, "kora_ime_bridge.exe"));
            return (has64 || has32) ? imeDir : null;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static String sanitizeBatchLiteral(String value) {
        if (value == null) return "";
        return value.replaceAll("[\\r\\n\\x00\"&|<>^!]", "").replace("%", "%%");
    }

    private static String sanitizeBatchExecArgs(String value) {
        if (value == null) return "";
        return value.replaceAll("[\\r\\n\\x00&|<>^%!\"]", " ").trim();
    }

    private File writePcGameLauncherBatch(
        File gameRoot,
        File exeFile,
        String execArgs,
        File imeDir
    ) throws IOException {
        File canonExeFile = exeFile.getCanonicalFile();
        File parentDir = canonExeFile.getParentFile();
        File targetDir = (parentDir != null && parentDir.isDirectory()) ? parentDir : gameRoot;
        File batFile = new File(targetDir, "kora_launch.bat");
        String trimmedArgs = sanitizeBatchExecArgs(execArgs);
        String safeExeName = sanitizeBatchLiteral(canonExeFile.getName());
        if (safeExeName.isEmpty()) {
            throw new IOException("실행 파일 이름이 올바르지 않습니다.");
        }

        StringBuilder bat = new StringBuilder(1792);
        bat.append("@echo off\r\n");
        bat.append("setlocal EnableExtensions\r\n");
        bat.append("cd /d \"%~dp0\"\r\n");
        bat.append("chcp 65001 >nul 2>&1\r\n");
        bat.append("set \"KORA_LOG=%~dp0kora_launch.log\"\r\n");
        bat.append("echo ======================================== >> \"%KORA_LOG%\"\r\n");
        bat.append("echo [KORA] Launch started: %DATE% %TIME% >> \"%KORA_LOG%\"\r\n");
        bat.append("echo [KORA] CWD=%CD% >> \"%KORA_LOG%\"\r\n");
        bat.append("echo [KORA] EXE=").append(safeExeName).append(" ARGS=").append(trimmedArgs).append(" >> \"%KORA_LOG%\"\r\n");
        bat.append("if \"%WINDIR%\"==\"\" set \"WINDIR=C:\\windows\"\r\n");

        if (imeDir != null && imeDir.isDirectory()) {
            String imeCanonDir = imeDir.getCanonicalPath();
            String imeDosDir = androidPathToWineDosPath(imeCanonDir);
            String imeZDir = "Z:" + imeCanonDir.replace('\\', '/').replace('/', '\\');
            bat.append("set \"KORA_IME_DIR=").append(sanitizeBatchLiteral(imeDosDir)).append("\"\r\n");
            bat.append("if not exist \"%KORA_IME_DIR%\\kora_ime_bridge64.exe\" if not exist \"%KORA_IME_DIR%\\kora_ime_bridge.exe\" set \"KORA_IME_DIR=").append(sanitizeBatchLiteral(imeZDir)).append("\"\r\n");
            bat.append("set \"KORA_BRIDGE_EXE=kora_ime_bridge.exe\"\r\n");
            bat.append("if exist \"%KORA_IME_DIR%\\kora_ime_bridge64.exe\" (\r\n");
            bat.append("  if exist \"%WINDIR%\\syswow64\" set \"KORA_BRIDGE_EXE=kora_ime_bridge64.exe\"\r\n");
            bat.append("  if /i \"%PROCESSOR_ARCHITECTURE%\"==\"AMD64\" set \"KORA_BRIDGE_EXE=kora_ime_bridge64.exe\"\r\n");
            bat.append("  if /i \"%PROCESSOR_ARCHITEW6432%\"==\"AMD64\" set \"KORA_BRIDGE_EXE=kora_ime_bridge64.exe\"\r\n");
            bat.append(")\r\n");
            bat.append("if exist \"%KORA_IME_DIR%\\%KORA_BRIDGE_EXE%\" (\r\n");
            bat.append("  echo [KORA] Starting IME bridge: \"%KORA_IME_DIR%\\%KORA_BRIDGE_EXE%\" >> \"%KORA_LOG%\"\r\n");
            bat.append("  start \"KoraImeBridge\" /b /d \"%KORA_IME_DIR%\" \"%KORA_IME_DIR%\\%KORA_BRIDGE_EXE%\" \"%KORA_IME_DIR%\" \"\" \"").append(safeExeName).append("\" >nul 2>&1\r\n");
            bat.append(") else (\r\n");
            bat.append("  echo [KORA] IME bridge not found in %KORA_IME_DIR% >> \"%KORA_LOG%\"\r\n");
            bat.append(")\r\n");
        }

        bat.append("cd /d \"%~dp0\"\r\n");
        bat.append("echo [KORA] Executing: \"%~dp0").append(safeExeName).append("\"");
        if (!trimmedArgs.isEmpty()) {
            bat.append(" ").append(trimmedArgs);
        }
        bat.append(" >> \"%KORA_LOG%\"\r\n");
        bat.append("\"%~dp0").append(safeExeName).append("\"");
        if (!trimmedArgs.isEmpty()) {
            bat.append(" ").append(trimmedArgs);
        }
        bat.append("\r\n");
        bat.append("set \"KORA_EXIT=%ERRORLEVEL%\"\r\n");
        bat.append("echo [KORA] Process exited with code %KORA_EXIT% at %DATE% %TIME% >> \"%KORA_LOG%\"\r\n");
        bat.append("exit /b %KORA_EXIT%\r\n");

        try (FileOutputStream fos = new FileOutputStream(batFile, false)) {
            fos.write(bat.toString().getBytes(StandardCharsets.UTF_8));
        }
        return batFile;
    }

    private static int readGameNativeCustomAppId(File gameRoot) {
        if (gameRoot == null || !gameRoot.isDirectory()) return -1;
        File[] candidates = new File[] {
            new File(gameRoot, ".gamenative"),
            gameRoot.getParentFile() != null ? new File(gameRoot.getParentFile(), ".gamenative") : null
        };
        for (File metaFile : candidates) {
            if (metaFile == null || !metaFile.isFile() || metaFile.length() <= 0 || metaFile.length() > 32768) {
                continue;
            }
            try {
                String raw = new String(readAllBytesBounded(metaFile, 32768), StandardCharsets.UTF_8).trim();
                if (!raw.isEmpty()) {
                    JSONObject obj = new JSONObject(raw);
                    int appId = obj.optInt("appId", -1);
                    if (appId > 0) return appId;
                }
            } catch (Throwable ignored) {
                // Ignore malformed metadata
            }
        }
        return -1;
    }

    private static String computeRelativeExePath(File gameRoot, File exeFile) {
        try {
            String rootCanon = gameRoot.getCanonicalPath().replace('\\', '/');
            String exeCanon = exeFile.getCanonicalPath().replace('\\', '/');
            if (!rootCanon.endsWith("/")) rootCanon = rootCanon + "/";
            if (exeCanon.startsWith(rootCanon)) {
                return exeCanon.substring(rootCanon.length());
            }
        } catch (Throwable ignored) {
            // Fall back to file name
        }
        return exeFile.getName();
    }

    @PluginMethod
    public void launchPcGame(PluginCall call) {
        final String title = call.getString("title", "PC Game");
        final String exePath = call.getString("exePath", "").trim();
        final String rawRootPath = call.getString("rootPath", "").trim();
        final String prefPkg = call.getString("packageName", "");
        final String screenSize = call.getString("screenSize", "1280x720");
        final boolean overrideContainerConfig = safeBool(call, "overrideContainerConfig", false);
        final String execArgs = call.getString("execArgs", "");
        final String reqLaunchMode = call.getString("launchMode", "wrapper").trim().toLowerCase(Locale.ROOT);
        final boolean directExeMode = "direct_exe".equals(reqLaunchMode) || "direct".equals(reqLaunchMode);

        IO_EXECUTOR.execute(() -> {
            try {
                if (exePath.isEmpty()) {
                    call.reject("실행할 .exe 파일 경로가 지정되지 않았습니다.");
                    return;
                }
                File exeFile = new File(exePath);
                if (!exeFile.isFile()) {
                    call.reject("실행 파일을 찾을 수 없습니다: " + exePath);
                    return;
                }
                ResolvedPcRuntime rt = resolveInstalledPcRuntime(prefPkg);
                if (rt == null) {
                    call.reject("RUNTIME_NOT_INSTALLED:GameNative가 설치되어 있지 않습니다. GitHub 릴리스에서 GameNative APK를 설치해 주세요.");
                    return;
                }

                File candidateRoot = !rawRootPath.isEmpty() ? new File(rawRootPath) : exeFile.getParentFile();
                if (candidateRoot == null || !candidateRoot.isDirectory()) {
                    candidateRoot = exeFile.getParentFile();
                }
                final String gameRootCanon = (candidateRoot != null && candidateRoot.isDirectory())
                    ? candidateRoot.getCanonicalPath()
                    : "";

                String effectiveExecArgs = sanitizeBatchExecArgs(execArgs);
                File imeDir = directExeMode ? null : stageWineImeBridge();
                File generatedBatFile = null;
                String generatedBatPath = "";
                if (!directExeMode && candidateRoot != null && candidateRoot.isDirectory()) {
                    try {
                        generatedBatFile = writePcGameLauncherBatch(candidateRoot, exeFile, effectiveExecArgs, imeDir);
                        generatedBatPath = generatedBatFile.getAbsolutePath();
                    } catch (Throwable ignored) {
                        // Non-fatal: GameNative can still launch the exe or open library directly
                    }
                }
                final String finalBatPath = generatedBatPath;

                final int gnAppId = readGameNativeCustomAppId(candidateRoot);
                final String relExePath = candidateRoot != null
                    ? computeRelativeExePath(candidateRoot, exeFile)
                    : exeFile.getName();
                final String relBatPath = (candidateRoot != null && generatedBatFile != null && generatedBatFile.isFile())
                    ? computeRelativeExePath(candidateRoot, generatedBatFile)
                    : "";
                final String launchTargetRel = (!directExeMode && !relBatPath.isEmpty()) ? relBatPath : relExePath;
                String rawScreen = screenSize != null ? screenSize.trim() : "";
                String safeScreenSize = rawScreen.matches("^\\d{3,5}x\\d{3,5}$") ? rawScreen : "1280x720";

                PackageManager pm = getContext().getPackageManager();
                Intent resolvedDirectIntent = null;
                if (gnAppId > 0 && rt.directLaunchSupported) {
                    Intent direct = new Intent("app.gamenative.LAUNCH_GAME");
                    direct.setPackage(rt.packageName);
                    direct.putExtra("app_id", gnAppId);
                    direct.putExtra("game_source", "CUSTOM_GAME");
                    direct.putExtra("exe", launchTargetRel);
                    if (directExeMode && !effectiveExecArgs.isEmpty()) {
                        direct.putExtra("exec_args", effectiveExecArgs);
                    }
                    if (overrideContainerConfig) {
                        try {
                            JSONObject cfg = new JSONObject();
                            cfg.put("screenSize", safeScreenSize);
                            direct.putExtra("container_config", cfg.toString());
                        } catch (Throwable ignored) {
                            // Optional container override
                        }
                    }
                    direct.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                    if (pm.resolveActivity(direct, 0) != null) {
                        resolvedDirectIntent = direct;
                    }
                }

                final boolean usedDirect = resolvedDirectIntent != null;
                final Intent appOpenIntent = pm.getLaunchIntentForPackage(rt.packageName);
                if (appOpenIntent != null) {
                    appOpenIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                }
                final Intent finalLaunchIntent = usedDirect ? resolvedDirectIntent : appOpenIntent;
                if (finalLaunchIntent == null) {
                    call.reject("GameNative 실행 인텐트를 찾을 수 없습니다 (" + rt.packageName + ").");
                    return;
                }

                final boolean overlayGranted = hasPcImeOverlayPermission();
                final boolean overlayReady = !directExeMode && overlayGranted && imeDir != null;
                final String imeDirPath = imeDir != null ? imeDir.getAbsolutePath() : "";
                final String launchMode = usedDirect ? "direct" : "app_open";
                final String resolvedWrapperMode = directExeMode ? "direct_exe" : "wrapper";
                final boolean needsFolderImportHint = !usedDirect;
                final String safeTitle = title != null && !title.trim().isEmpty() ? title.trim() : exeFile.getName();

                final Activity act = getActivity();
                final Context ctx = act != null ? act : getContext();
                Runnable launchTask = () -> {
                    try {
                        if (overlayReady && ctx != null) {
                            startPcImeOverlayService(ctx, imeDir, "");
                        }
                        if (ctx == null) {
                            call.reject("Android 컨텍스트를 찾을 수 없습니다.");
                            return;
                        }
                        ctx.startActivity(finalLaunchIntent);
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        ret.put("title", safeTitle);
                        ret.put("shortcutPath", finalBatPath);
                        ret.put("packageName", rt.packageName);
                        ret.put("launchMode", launchMode);
                        ret.put("pcLaunchMode", resolvedWrapperMode);
                        ret.put("launchTarget", launchTargetRel);
                        ret.put("gameFolderPath", gameRootCanon);
                        ret.put("imeBridgeDirPath", imeDirPath);
                        ret.put("needsFolderImportHint", needsFolderImportHint);
                        ret.put("imeOverlayActive", overlayReady);
                        ret.put("imeOverlayPermissionNeeded", !directExeMode && !overlayGranted && imeDir != null);
                        call.resolve(ret);
                    } catch (Throwable t) {
                        call.reject("GameNative 실행 실패: " + t.getMessage());
                    }
                };
                if (act != null) {
                    act.runOnUiThread(launchTask);
                } else {
                    launchTask.run();
                }
            } catch (Exception e) {
                call.reject("PC 게임 실행 준비 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void readPcGameLaunchLog(PluginCall call) {
        final String exePath = call.getString("exePath", "").trim();
        final String rawRootPath = call.getString("rootPath", "").trim();
        IO_EXECUTOR.execute(() -> {
            try {
                File exeParent = !exePath.isEmpty() ? new File(exePath).getParentFile() : null;
                File rootDir = !rawRootPath.isEmpty() ? new File(rawRootPath) : null;
                File[] candidates = new File[] {
                    exeParent != null ? new File(exeParent, "kora_launch.log") : null,
                    rootDir != null ? new File(rootDir, "kora_launch.log") : null
                };
                File logFile = null;
                for (File c : candidates) {
                    if (c != null && c.isFile()) {
                        logFile = c;
                        break;
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                if (logFile == null) {
                    ret.put("exists", false);
                    ret.put("path", exeParent != null ? new File(exeParent, "kora_launch.log").getAbsolutePath() : "");
                    ret.put("content", "");
                    call.resolve(ret);
                    return;
                }
                byte[] bytes = readAllBytesBounded(logFile, 32768);
                ret.put("exists", true);
                ret.put("path", logFile.getAbsolutePath());
                ret.put("sizeBytes", logFile.length());
                ret.put("content", new String(bytes, StandardCharsets.UTF_8));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("kora_launch.log 읽기 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void updatePcGameConfig(PluginCall call) {
        final String gameId = call.getString("gameId", "").trim();
        if (gameId.isEmpty()) {
            call.reject("gameId가 필요합니다.");
            return;
        }
        final String newExe = call.getString("exePath", null);
        final Integer newCid = (call.getData() != null && call.getData().has("containerId") && !call.getData().isNull("containerId")) ? Math.max(1, safeInt(call, "containerId", 1)) : null;
        final String newScreen = call.getString("screenSize", null);
        final Boolean newOverrideContainerConfig = (call.getData() != null && call.getData().has("overrideContainerConfig") && !call.getData().isNull("overrideContainerConfig"))
            ? Boolean.valueOf(safeBool(call, "overrideContainerConfig", false))
            : null;
        final String newArgs = call.getString("execArgs", null);
        final String newLaunchMode = call.getString("launchMode", null);

        IO_EXECUTOR.execute(() -> {
            try {
                synchronized (this) {
                    JSONArray reg = loadRpgMakerRegistry();
                    for (int i = 0; i < reg.length(); i++) {
                        JSONObject item = reg.optJSONObject(i);
                        if (item != null && gameId.equals(item.optString("id", ""))) {
                            if (newExe != null && !newExe.trim().isEmpty()) item.put("exePath", newExe.trim());
                            if (newCid != null) item.put("pcContainerId", newCid);
                            if (newScreen != null && !newScreen.trim().isEmpty()) item.put("pcScreenSize", newScreen.trim());
                            if (newOverrideContainerConfig != null) {
                                item.put("pcOverrideContainerConfig", newOverrideContainerConfig.booleanValue());
                            }
                            if (newArgs != null) item.put("pcExecArgs", newArgs);
                            if (newLaunchMode != null && ("wrapper".equals(newLaunchMode) || "direct_exe".equals(newLaunchMode))) {
                                item.put("pcLaunchMode", newLaunchMode);
                            }
                            reg.put(i, item);
                            saveRpgMakerRegistry(reg);
                            call.resolve(new JSObject(item.toString()));
                            return;
                        }
                    }
                }
                call.reject("해당 게임을 찾을 수 없습니다.");
            } catch (Exception e) {
                call.reject("PC 게임 설정 저장 실패: " + e.getMessage());
            }
        });
    }

    private static String sanitizeVaultModelFileName(String rawName, String fallbackName) {
        String name = rawName == null ? "" : rawName.trim();
        // Replace only OS-illegal path separators, wildcards, and control characters;
        // preserve [], (), spaces, and full Unicode characters verbatim.
        name = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", "_");
        while (name.startsWith(".")) {
            name = name.substring(1).trim();
        }
        if (name.isEmpty() || ".".equals(name) || "..".equals(name)) {
            return fallbackName;
        }
        return name;
    }

    private static String sanitizeDownloadFileName(String rawName) {
        String name = rawName == null ? "" : rawName.trim();
        name = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", "_");
        while (name.startsWith(".")) {
            name = name.substring(1);
        }
        if (name.isEmpty()) {
            name = "rona_export_" + System.currentTimeMillis() + ".bin";
        }
        if (name.length() > 140) {
            int dot = name.lastIndexOf('.');
            String ext = (dot > 0 && name.length() - dot <= 16) ? name.substring(dot) : "";
            name = name.substring(0, 140 - ext.length()) + ext;
        }
        return name;
    }

    private static String sanitizeDownloadSubDir(String rawSubDir) {
        String sub = rawSubDir == null ? "" : rawSubDir.trim();
        sub = sub.replaceAll("[^A-Za-z0-9_\\- ]+", "").trim();
        return sub.isEmpty() ? "RonaAI" : sub;
    }

    private void abortNativeFileSaveSession(NativeFileSaveSession session) {
        abortNativeFileSaveSession(session, null);
    }

    private void abortNativeFileSaveSession(NativeFileSaveSession session, Context ctxOverride) {
        if (session == null) return;
        try {
            session.out.close();
        } catch (Throwable ignored) {}
        if (session.mediaStoreUri != null) {
            try {
                Context ctx = ctxOverride != null ? ctxOverride : getContext();
                if (ctx != null) {
                    ctx.getContentResolver().delete(session.mediaStoreUri, null, null);
                }
            } catch (Throwable ignored) {}
        }
        if (session.legacyFile != null && session.legacyFile.exists()) {
            try {
                //noinspection ResultOfMethodCallIgnored
                session.legacyFile.delete();
            } catch (Throwable ignored) {}
        }
    }

    @PluginMethod
    public void beginNativeFileSave(PluginCall call) {
        final String fileName = sanitizeDownloadFileName(call.getString("fileName", ""));
        final String mimeType = call.getString("mimeType", "application/octet-stream");
        final String subDir = sanitizeDownloadSubDir(call.getString("subDir", "RonaAI"));

        FILE_SAVE_EXECUTOR.execute(() -> {
            try {
                Context ctx = getContext();
                String sessionId = UUID.randomUUID().toString();
                Uri mediaUri = null;
                File legacyFile = null;
                OutputStream rawOut;
                String displayPath;

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                    values.put(MediaStore.Downloads.MIME_TYPE, (mimeType == null || mimeType.trim().isEmpty()) ? "application/octet-stream" : mimeType.trim());
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + subDir);
                    values.put(MediaStore.Downloads.IS_PENDING, 1);

                    mediaUri = ctx.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (mediaUri == null) {
                        throw new IOException("MediaStore.Downloads 항목을 생성하지 못했습니다.");
                    }
                    rawOut = ctx.getContentResolver().openOutputStream(mediaUri, "w");
                    if (rawOut == null) {
                        try { ctx.getContentResolver().delete(mediaUri, null, null); } catch (Throwable ignored) {}
                        throw new IOException("다운로드 출력 스트림을 열지 못했습니다.");
                    }
                    displayPath = "Download/" + subDir + "/" + fileName;
                } else {
                    File baseDir = new File(
                        Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                        subDir
                    );
                    if (!baseDir.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        baseDir.mkdirs();
                    }
                    File target = new File(baseDir, fileName);
                    int suffix = 1;
                    int dot = fileName.lastIndexOf('.');
                    String stem = dot > 0 ? fileName.substring(0, dot) : fileName;
                    String ext = dot > 0 ? fileName.substring(dot) : "";
                    while (target.exists() && suffix < 1000) {
                        target = new File(baseDir, stem + "_" + suffix + ext);
                        suffix++;
                    }
                    legacyFile = target;
                    rawOut = new FileOutputStream(target);
                    displayPath = "Download/" + subDir + "/" + target.getName();
                }

                OutputStream bufferedOut = new BufferedOutputStream(rawOut, 65536);
                NativeFileSaveSession session = new NativeFileSaveSession(
                    sessionId,
                    fileName,
                    mimeType,
                    displayPath,
                    mediaUri,
                    legacyFile,
                    bufferedOut
                );
                nativeFileSaveSessions.put(sessionId, session);

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("sessionId", sessionId);
                ret.put("displayPath", displayPath);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("파일 저장 시작 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void appendNativeFileChunk(PluginCall call) {
        final String sessionId = call.getString("sessionId", "").trim();
        final String base64 = call.getString("base64", "");
        if (sessionId.isEmpty()) {
            call.reject("sessionId가 필요합니다.");
            return;
        }
        final NativeFileSaveSession session = nativeFileSaveSessions.get(sessionId);
        if (session == null) {
            call.reject("유효하지 않은 파일 저장 세션입니다.");
            return;
        }

        FILE_SAVE_EXECUTOR.execute(() -> {
            try {
                if (base64 != null && !base64.isEmpty()) {
                    byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                    synchronized (session) {
                        session.out.write(bytes);
                        session.bytesWritten += bytes.length;
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("bytesWritten", session.bytesWritten);
                call.resolve(ret);
            } catch (Exception e) {
                nativeFileSaveSessions.remove(sessionId);
                abortNativeFileSaveSession(session);
                call.reject("파일 쓰기 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void finishNativeFileSave(PluginCall call) {
        final String sessionId = call.getString("sessionId", "").trim();
        final boolean abort = safeBool(call, "abort", false);
        if (sessionId.isEmpty()) {
            call.reject("sessionId가 필요합니다.");
            return;
        }
        final NativeFileSaveSession session = nativeFileSaveSessions.remove(sessionId);
        if (session == null) {
            JSObject ret = new JSObject();
            ret.put("ok", abort);
            call.resolve(ret);
            return;
        }

        FILE_SAVE_EXECUTOR.execute(() -> {
            if (abort) {
                abortNativeFileSaveSession(session);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("aborted", true);
                call.resolve(ret);
                return;
            }
            try {
                synchronized (session) {
                    session.out.flush();
                    session.out.close();
                }
                Context ctx = getContext();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && session.mediaStoreUri != null) {
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.Downloads.IS_PENDING, 0);
                    ctx.getContentResolver().update(session.mediaStoreUri, done, null, null);
                } else if (session.legacyFile != null) {
                    MediaScannerConnection.scanFile(
                        ctx,
                        new String[] { session.legacyFile.getAbsolutePath() },
                        new String[] { session.mimeType },
                        null
                    );
                }

                Activity act = getActivity();
                if (act != null && !act.isFinishing()) {
                    act.runOnUiThread(() -> {
                        try {
                            Toast.makeText(act, "저장 완료: " + session.displayPath, Toast.LENGTH_LONG).show();
                        } catch (Throwable ignored) {}
                    });
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("fileName", session.fileName);
                ret.put("displayPath", session.displayPath);
                ret.put("bytesWritten", session.bytesWritten);
                call.resolve(ret);
            } catch (Exception e) {
                abortNativeFileSaveSession(session);
                call.reject("파일 저장 마무리 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        final String url = call.getString("url", "").trim();
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            call.reject("유효한 http/https URL이 필요합니다.");
            return;
        }
        final Activity act = getActivity();
        final Context ctx = act != null ? act : getContext();
        if (ctx == null) {
            call.reject("Activity 컨텍스트를 찾을 수 없습니다.");
            return;
        }
        Runnable openTask = () -> {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                intent.addCategory(Intent.CATEGORY_BROWSABLE);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    ctx.startActivity(intent);
                } catch (Exception firstErr) {
                    Intent chooser = Intent.createChooser(intent, "브라우저로 열기");
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(chooser);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("외부 링크 열기 실패: " + e.getMessage());
            }
        };
        if (act != null) {
            act.runOnUiThread(openTask);
        } else {
            openTask.run();
        }
    }

    // ==================== 9. RONA Media Vault, LibVLC Player & Auto-Swap Subtitle Bridge ====================

    private volatile String pendingMediaZipCharset = "auto";
    private volatile String pendingMediaPickTitle = "";
    private final AtomicBoolean activeMediaAsrDownloadCancel = new AtomicBoolean(false);

    // Saved Main LLM state during Subtitle Auto-Swap
    private volatile boolean mediaSubtitleSwapActive = false;
    private volatile String mediaSubtitleSwapModelName = "";
    private volatile String savedMainLlmModelPath = "";
    private volatile String savedMainLlmMmprojPath = "";
    private volatile int savedMainLlmPort = 8080;
    private volatile int savedMainLlmCtx = 4096;
    private volatile boolean savedMainSlot0SnapshotReady = false;
    private static final String MAIN_SLOT0_SNAPSHOT_FILE = "main_rp_slot0.bin";

    private File getLlamaSlotSnapshotDir() {
        Context ctx = getContext();
        if (ctx == null) return null;
        File dir = new File(ctx.getFilesDir(), "llama_slot_snapshots");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir.isDirectory() ? dir : null;
    }

    private boolean postLlamaSlotAction(int port, int slotId, String action, String filename) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL("http://127.0.0.1:" + port + "/slots/" + slotId + "?action=" + action);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(4_000);
            conn.setReadTimeout(25_000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            String token = getOrCreateLocalLlmApiToken();
            if (token != null && !token.isEmpty()) {
                conn.setRequestProperty("Authorization", "Bearer " + token);
            }
            JSONObject body = new JSONObject();
            body.put("filename", filename);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
                os.flush();
            }
            int code = conn.getResponseCode();
            return code >= 200 && code < 300;
        } catch (Throwable ignored) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    static String prepareMediaSubtitleLlmSwapStatic(Context ctx, File targetGguf, int requestedCtx) {
        WeakReference<KoraOnDevicePlugin> ref = sActivePlugin;
        KoraOnDevicePlugin plugin = ref != null ? ref.get() : null;
        if (plugin == null) {
            return "네이티브 온디바이스 엔진 플러그인이 아직 초기화되지 않았습니다.";
        }
        return plugin.prepareMediaSubtitleLlmSwapInternal(ctx, targetGguf, requestedCtx);
    }

    static void releaseMediaSubtitleLlmSwapStatic(boolean restoreMainLlm) {
        WeakReference<KoraOnDevicePlugin> ref = sActivePlugin;
        KoraOnDevicePlugin plugin = ref != null ? ref.get() : null;
        if (plugin != null) {
            plugin.releaseMediaSubtitleLlmSwapInternal(restoreMainLlm);
        }
    }

    static String getLocalLlamaCompletionsUrlStatic() {
        WeakReference<KoraOnDevicePlugin> ref = sActivePlugin;
        KoraOnDevicePlugin plugin = ref != null ? ref.get() : null;
        if (plugin == null || plugin.llamaProcess == null || !plugin.llamaProcess.isAlive()) {
            return "";
        }
        return "http://127.0.0.1:" + plugin.llamaPort + "/v1/chat/completions";
    }

    static String getLocalLlamaBearerTokenStatic() {
        WeakReference<KoraOnDevicePlugin> ref = sActivePlugin;
        KoraOnDevicePlugin plugin = ref != null ? ref.get() : null;
        return plugin != null ? plugin.getOrCreateLocalLlmApiToken() : "";
    }

    static boolean isAiCoreAvailableStatic() {
        WeakReference<KoraOnDevicePlugin> ref = sActivePlugin;
        KoraOnDevicePlugin plugin = ref != null ? ref.get() : null;
        if (plugin == null) return false;
        try {
            KoraAiCoreBridge.StatusInfo st = plugin.aiCoreBridge.checkStatus();
            return st != null && "AVAILABLE".equalsIgnoreCase(st.status);
        } catch (Throwable ignored) {
            return false;
        }
    }

    static String translateViaAiCoreLightweightStatic(String prompt) {
        WeakReference<KoraOnDevicePlugin> ref = sActivePlugin;
        KoraOnDevicePlugin plugin = ref != null ? ref.get() : null;
        if (plugin == null || prompt == null || prompt.trim().isEmpty()) return "";
        try {
            JSArray msgs = new JSArray();
            JSObject userMsg = new JSObject();
            userMsg.put("role", "user");
            userMsg.put("content", prompt);
            msgs.put(userMsg);
            KoraAiCoreBridge.GenerateResult res = plugin.aiCoreBridge.generateStream(
                "",
                msgs,
                0.2,
                20,
                0.9,
                -1,
                512,
                null
            );
            return res != null && res.text != null ? res.text.trim() : "";
        } catch (Throwable ignored) {
            return "";
        }
    }

    static String getActiveMediaSwapModelNameStatic() {
        WeakReference<KoraOnDevicePlugin> ref = sActivePlugin;
        KoraOnDevicePlugin plugin = ref != null ? ref.get() : null;
        return (plugin != null && plugin.mediaSubtitleSwapActive) ? plugin.mediaSubtitleSwapModelName : "";
    }

    static boolean hasSavedMainSlotSnapshotStatic() {
        WeakReference<KoraOnDevicePlugin> ref = sActivePlugin;
        KoraOnDevicePlugin plugin = ref != null ? ref.get() : null;
        return plugin != null && plugin.savedMainSlot0SnapshotReady;
    }

    private String prepareMediaSubtitleLlmSwapInternal(Context ctx, File targetGguf, int requestedCtx) {
        if (targetGguf == null || !targetGguf.isFile() || !targetGguf.canRead()) {
            return "번역 GGUF 모델 파일에 접근할 수 없습니다.";
        }
        File llamaBin = getNativeBinary("libllama_server.so");
        if (!llamaBin.exists() || !llamaBin.canExecute()) {
            return "내장 llama.cpp 바이너리(libllama_server.so)를 찾을 수 없습니다.";
        }
        final int fixedSubCtx = Math.max(512, Math.min(2048, requestedCtx));

        synchronized (engineSwitchLock) {
            try {
                // Already running the exact target subtitle model within fixed n_ctx budget
                if (llamaProcess != null
                    && llamaProcess.isAlive()
                    && canonicalPathOrAbs(targetGguf).equals(canonicalPathOrAbs(new File(llamaLoadedPath)))
                    && llamaLoadedContextSize >= fixedSubCtx
                    && llamaLoadedContextSize <= 2048) {
                    mediaSubtitleSwapActive = true;
                    mediaSubtitleSwapModelName = targetGguf.getName();
                    KoraKeepAliveService.setTaskActive(ctx, "media_subtitle", true);
                    return null;
                }

                // 1. Safely snapshot main LLM /slots/0 KV cache before unloading
                if (llamaProcess != null && llamaProcess.isAlive() && !mediaSubtitleSwapActive && !llamaLoadedPath.isEmpty()) {
                    savedMainLlmModelPath = llamaLoadedPath;
                    savedMainLlmMmprojPath = llamaLoadedMmprojPath;
                    savedMainLlmPort = llamaPort > 0 ? llamaPort : 8080;
                    savedMainLlmCtx = llamaLoadedContextSize > 0 ? llamaLoadedContextSize : 4096;
                    File slotDir = getLlamaSlotSnapshotDir();
                    if (slotDir != null) {
                        File oldSnap = new File(slotDir, MAIN_SLOT0_SNAPSHOT_FILE);
                        if (oldSnap.exists()) {
                            //noinspection ResultOfMethodCallIgnored
                            oldSnap.delete();
                        }
                        boolean savedOk = postLlamaSlotAction(llamaPort, 0, "save", MAIN_SLOT0_SNAPSHOT_FILE);
                        savedMainSlot0SnapshotReady = savedOk && new File(slotDir, MAIN_SLOT0_SNAPSHOT_FILE).isFile();
                    }
                }

                // 2. Unload competing local engines (idle sd-server is unloaded too; an actively generating SD job is kept)
                final boolean sdBusyForSubSwap = sdProcess != null
                    && sdProcess.isAlive()
                    && !"idle".equals(sdCurrentStage)
                    && !"ready".equals(sdCurrentStage)
                    && !"error".equals(sdCurrentStage);
                ensureAllLocalEnginesUnloadedInternal("mediaSubtitleAutoSwap", true, sdBusyForSubSwap, ctx, true);

                // 3. Auto-load lightweight subtitle GGUF (TranslateGemma 4B Q4_K_M/Q4_0 or local GGUF)
                //    RAM budget ~3.5~4GB, fixed n_ctx 512~1024, thinking disabled, mmap=true, mlock=false
                probeLlamaCapabilities(llamaBin);
                llamaActiveReasoningBudget = 0;
                int availCores = Math.max(2, Runtime.getRuntime().availableProcessors());
                int effThreads = detectPerformanceCoreCount();
                int effThreadsBatch = Math.max(effThreads, Math.min(6, availCores));
                int port = savedMainLlmPort > 0 ? savedMainLlmPort : 8080;

                String err = launchLlamaAttempt(
                    llamaBin,
                    targetGguf,
                    null,
                    null,
                    port,
                    fixedSubCtx,
                    effThreads,
                    effThreadsBatch,
                    256,
                    128,
                    "auto",
                    "f16",
                    "f16",
                    "off",
                    true,
                    false,
                    true,
                    true,
                    "auto",
                    "",
                    0.0,
                    0.0,
                    "auto",
                    true,
                    false,
                    75_000L,
                    1,
                    1,
                    "none",
                    false,
                    false,
                    false,
                    false,
                    null,
                    2,
                    Collections.emptyList()
                );

                if (err != null) {
                    stopLlamaInternal();
                    // Pure CPU mmap rescue within 3.5~4GB RAM budget
                    err = launchLlamaAttempt(
                        llamaBin,
                        targetGguf,
                        null,
                        null,
                        port,
                        fixedSubCtx,
                        effThreads,
                        effThreadsBatch,
                        256,
                        128,
                        "0",
                        "f16",
                        "f16",
                        "off",
                        true,
                        false,
                        true,
                        true,
                        "auto",
                        "",
                        0.0,
                        0.0,
                        "cpu",
                        true,
                        false,
                        75_000L,
                        1,
                        1,
                        "none",
                        false,
                        false,
                        false,
                        false,
                        null,
                        2,
                        Collections.emptyList()
                    );
                }

                if (err != null) {
                    mediaSubtitleSwapActive = false;
                    mediaSubtitleSwapModelName = "";
                    return err;
                }

                mediaSubtitleSwapActive = true;
                mediaSubtitleSwapModelName = targetGguf.getName();
                KoraKeepAliveService.setTaskActive(ctx, "media_subtitle", true);
                return null;
            } catch (Throwable e) {
                mediaSubtitleSwapActive = false;
                mediaSubtitleSwapModelName = "";
                KoraKeepAliveService.setTaskActive(ctx, "media_subtitle", false);
                return e.getMessage() != null ? e.getMessage() : "Subtitle LLM swap error";
            }
        }
    }

    private void releaseMediaSubtitleLlmSwapInternal(boolean restoreMainLlm) {
        synchronized (engineSwitchLock) {
            if (!mediaSubtitleSwapActive) return;
            stopLlamaInternal();
            mediaSubtitleSwapActive = false;
            mediaSubtitleSwapModelName = "";
            KoraKeepAliveService.setTaskActive(getContext(), "media_subtitle", false);
            System.gc();

            if (restoreMainLlm && savedMainLlmModelPath != null && !savedMainLlmModelPath.isEmpty()) {
                File prevModel = new File(savedMainLlmModelPath);
                File llamaBin = getNativeBinary("libllama_server.so");
                if (prevModel.isFile() && llamaBin.isFile()) {
                    try {
                        File prevMmproj = (savedMainLlmMmprojPath != null && !savedMainLlmMmprojPath.isEmpty())
                            ? new File(savedMainLlmMmprojPath)
                            : null;
                        if (prevMmproj != null && !prevMmproj.isFile()) prevMmproj = null;
                        int effThreads = detectPerformanceCoreCount();
                        int effThreadsBatch = Math.max(effThreads, Math.min(8, Runtime.getRuntime().availableProcessors()));
                        llamaActiveReasoningBudget = -1;
                        String restoreErr = launchLlamaAttempt(
                            llamaBin,
                            prevModel,
                            prevMmproj,
                            null,
                            savedMainLlmPort,
                            Math.max(2048, savedMainLlmCtx),
                            effThreads,
                            effThreadsBatch,
                            512,
                            256,
                            "auto",
                            "f16",
                            "f16",
                            "off",
                            true,
                            false,
                            true,
                            true,
                            "auto",
                            "",
                            0.0,
                            0.0,
                            "auto",
                            true,
                            prevMmproj != null,
                            90_000L,
                            1,
                            1,
                            "deepseek",
                            false,
                            false,
                            false,
                            false,
                            null,
                            2,
                            Collections.emptyList()
                        );
                        if (restoreErr == null && savedMainSlot0SnapshotReady) {
                            postLlamaSlotAction(savedMainLlmPort, 0, "restore", MAIN_SLOT0_SNAPSHOT_FILE);
                        }
                    } catch (Throwable ignored) {}
                }
            }
        }
    }

    @PluginMethod
    public void listMediaVault(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                JSONObject res = KoraMediaVaultManager.listVaultItems(getContext());
                call.resolve(new JSObject(res.toString()));
            } catch (Exception e) {
                call.reject("미디어 보관함 조회 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void importMediaVaultZip(PluginCall call) {
        pendingMediaZipCharset = call.getString("charset", "auto");
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(
            Intent.EXTRA_MIME_TYPES,
            new String[] { "application/zip", "application/x-zip-compressed", "application/octet-stream" }
        );
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        startActivityForResult(call, intent, "handleImportMediaVaultZip");
    }

    @ActivityCallback
    private void handleImportMediaVaultZip(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        final Uri uri = result.getData().getData();
        final String chosenCharset = pendingMediaZipCharset != null ? pendingMediaZipCharset : "auto";
        IO_EXECUTOR.execute(() -> {
            final Context ctx = getContext();
            final String itemId = "med_" + System.currentTimeMillis();
            final File mediaRoot = KoraMediaVaultManager.getRonaVaultMediaDir(ctx);
            if (mediaRoot == null) {
                call.reject("rona_vault/media 경로를 초기화할 수 없습니다.");
                return;
            }
            final File extractDir = new File(mediaRoot, itemId);
            try {
                final String rawZipName = queryDisplayName(ctx, uri);
                final String cleanTitle = (rawZipName != null && !rawZipName.trim().isEmpty())
                    ? rawZipName.trim().replaceFirst("(?i)\\.zip$", "")
                    : ("미디어 팩 " + itemId);
                final String resolvedSourcePath = resolveRealPathFromUri(ctx, uri, rawZipName);
                final long sourceZipBytes = (resolvedSourcePath != null && new File(resolvedSourcePath).isFile())
                    ? new File(resolvedSourcePath).length()
                    : queryDisplaySize(ctx, uri);

                if (!extractDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    extractDir.mkdirs();
                }
                ensureNoMediaFile(extractDir, false);
                unzipArchiveStreamWithLimit(
                    ctx,
                    uri,
                    extractDir,
                    chosenCharset,
                    MAX_MEDIA_VAULT_ARCHIVE_BYTES,
                    "미디어"
                );
                KoraMediaVaultManager.ensureNoMediaRecursive(extractDir);

                final List<File> mediaFiles = KoraMediaVaultManager.collectMediaFilesSorted(extractDir);
                final List<File> subtitleFiles = KoraMediaVaultManager.collectSubtitleFilesSorted(extractDir);
                final List<File> attachmentFiles = KoraMediaVaultManager.collectAttachmentFilesSorted(extractDir);
                if (mediaFiles.isEmpty() && subtitleFiles.isEmpty() && attachmentFiles.isEmpty()) {
                    KoraMediaVaultManager.deleteDirRecursive(extractDir);
                    call.reject("선택한 ZIP 압축 파일 안에 보관할 수 있는 파일이 없습니다.");
                    return;
                }

                final JSONObject itemJson = KoraMediaVaultManager.registerImportedMediaFolder(ctx, itemId, extractDir, cleanTitle);
                final String sourceToken = KoraMediaVaultManager.registerPendingSourceZip(
                    uri,
                    resolvedSourcePath,
                    rawZipName != null ? rawZipName : (cleanTitle + ".zip"),
                    sourceZipBytes
                );

                final int matchedSubCount = itemJson != null ? itemJson.optInt("matchedSubtitleCount", 0) : 0;
                final int standaloneSubCount = itemJson != null ? itemJson.optInt("standaloneSubtitleCount", 0) : 0;
                final int totalExtracted = mediaFiles.size() + subtitleFiles.size() + attachmentFiles.size();

                JSONObject ret = new JSONObject();
                ret.put("item", itemJson);
                ret.put("extractedCount", mediaFiles.size() > 0 ? mediaFiles.size() : totalExtracted);
                ret.put("mediaCount", mediaFiles.size());
                ret.put("subtitleCount", subtitleFiles.size());
                ret.put("attachmentCount", attachmentFiles.size());
                ret.put("matchedSubtitleCount", matchedSubCount);
                ret.put("standaloneSubtitleCount", standaloneSubCount);
                ret.put("recoveredCharset", "auto".equalsIgnoreCase(chosenCharset) ? "AUTO (UTF-8/CP949/Shift-JIS)" : chosenCharset);
                ret.put("recommendDeleteSourceZip", true);
                ret.put(
                    "recommendMessage",
                    "앱 내부 보관함으로 압축 해제가 완료되었습니다. 저장 공간 확보를 위해 원본 .zip 파일을 삭제하는 것을 권장합니다."
                );
                ret.put("sourceZipName", rawZipName != null ? rawZipName : (cleanTitle + ".zip"));
                if (resolvedSourcePath != null) ret.put("sourceZipPath", resolvedSourcePath);
                ret.put("sourceZipToken", sourceToken);
                ret.put("sourceZipSizeBytes", Math.max(0L, sourceZipBytes));
                call.resolve(new JSObject(ret.toString()));
            } catch (Throwable e) {
                KoraMediaVaultManager.deleteDirRecursive(extractDir);
                call.reject("미디어 ZIP 가져오기 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void pickMediaVaultFiles(PluginCall call) {
        final boolean multiple = safeBool(call, "multiple", true);
        pendingMediaPickTitle = call.getString("title", "");
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "video/*", "audio/*", "image/*", "text/*", "application/pdf", "application/octet-stream" });
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickMediaVaultFiles");
    }

    @ActivityCallback
    private void handlePickMediaVaultFiles(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        final List<Uri> pickedUris = new ArrayList<>();
        Intent data = result.getData();
        if (data.getClipData() != null) {
            ClipData cd = data.getClipData();
            for (int i = 0; i < cd.getItemCount(); i++) {
                Uri u = cd.getItemAt(i).getUri();
                if (u != null) pickedUris.add(u);
            }
        } else if (data.getData() != null) {
            pickedUris.add(data.getData());
        }
        if (pickedUris.isEmpty()) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        final String explicitTitle = pendingMediaPickTitle;
        IO_EXECUTOR.execute(() -> {
            try {
                JSONObject res = KoraMediaVaultManager.importPickedMediaUris(getContext(), pickedUris, explicitTitle);
                call.resolve(new JSObject(res.toString()));
            } catch (Throwable e) {
                call.reject("미디어 파일 가져오기 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void deleteMediaVaultItem(PluginCall call) {
        final String id = call.getString("id", "").trim();
        if (id.isEmpty()) {
            call.reject("삭제할 미디어 항목 ID가 비어 있습니다.");
            return;
        }
        IO_EXECUTOR.execute(() -> {
            boolean ok = KoraMediaVaultManager.deleteVaultItem(getContext(), id);
            JSObject ret = new JSObject();
            ret.put("ok", ok);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void deleteMediaSourceZip(PluginCall call) {
        final String token = call.getString("sourceZipToken", "").trim();
        final String path = call.getString("sourceZipPath", "").trim();
        IO_EXECUTOR.execute(() -> {
            try {
                JSONObject res = KoraMediaVaultManager.deletePendingSourceZip(getContext(), token, path);
                call.resolve(new JSObject(res.toString()));
            } catch (Exception e) {
                call.reject("원본 ZIP 삭제 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void getMediaStreamUrl(PluginCall call) {
        final String itemId = call.getString("itemId", "").trim();
        final int trackIndex = safeInt(call, "trackIndex", 0);
        final String relPath = call.getString("relPath", "");
        IO_EXECUTOR.execute(() -> {
            try {
                Context ctx = getContext();
                final boolean hasExplicitRel = relPath != null && !relPath.trim().isEmpty();
                final File target = hasExplicitRel
                    ? KoraMediaVaultManager.resolveVaultFile(ctx, itemId, relPath)
                    : KoraMediaVaultManager.resolveTrackFile(ctx, itemId, trackIndex, "");
                if (target == null || !target.isFile()) {
                    call.reject("요청한 보관함 파일을 찾을 수 없습니다.");
                    return;
                }
                String url = KoraMediaVaultManager.buildLoopbackRangeStreamUrl(ctx, itemId, target);
                String webViewUrl = KoraMediaVaultManager.buildWebViewRangeUrl(ctx, itemId, target);
                JSObject ret = new JSObject();
                ret.put("url", url);
                ret.put("webViewUrl", webViewUrl);
                ret.put("mimeType", KoraMediaVaultManager.guessMediaMimeType(target.getName()));
                ret.put("sizeBytes", target.length());
                ret.put("rangeSupported", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("HTTP Range 스트림 URL 생성 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void openMediaPlayer(PluginCall call) {
        final String itemId = call.getString("itemId", "").trim();
        final String playlistId = call.getString("playlistId", "").trim();
        final int trackIndex = safeInt(call, "trackIndex", -1);
        final long startPosMs = call.getData().has("startPositionMs")
            ? call.getData().optLong("startPositionMs", -1L)
            : -1L;
        final boolean hasBgOverride = call.getData().has("backgroundPlay");
        final boolean bgPlay = safeBool(call, "backgroundPlay", false);
        final boolean hasKoSubOverride = call.getData().has("koSubtitle");
        final boolean koSubtitle = safeBool(call, "koSubtitle", false);
        final boolean resumeExisting = safeBool(call, "resumeExisting", false)
            || (itemId.isEmpty() && playlistId.isEmpty() && KoraMediaPlaybackService.getCurrentTrack() != null);

        if (!resumeExisting && itemId.isEmpty() && playlistId.isEmpty()) {
            call.reject("재생할 미디어 항목 ID 또는 재생목록 ID가 필요합니다.");
            return;
        }

        final Activity rawAct = getActivity();
        final Activity validAct = (rawAct != null && !rawAct.isFinishing() && !rawAct.isDestroyed()) ? rawAct : null;
        final Context launchCtx = validAct != null ? validAct : getContext();
        if (launchCtx == null) {
            call.reject("컨텍스트를 찾을 수 없습니다.");
            return;
        }

        if (!resumeExisting && !itemId.isEmpty()) {
            File resolvedDir = KoraMediaVaultManager.resolveVaultItemDir(launchCtx, itemId);
            if (resolvedDir == null || !resolvedDir.isDirectory()) {
                call.reject("미디어 보관함 폴더를 찾을 수 없습니다 (" + itemId + "). 새로고침 후 다시 시도해 주세요.");
                return;
            }
            if (KoraMediaVaultManager.collectMediaFilesSorted(resolvedDir).isEmpty()) {
                call.reject("보관함 항목 내에 재생 가능한 영상·오디오 파일이 없습니다.");
                return;
            }
        }

        final Runnable launchTask = () -> {
            try {
                Intent intent = new Intent(launchCtx, KoraMediaPlayerActivity.class);
                if (resumeExisting) {
                    intent.putExtra(KoraMediaPlayerActivity.EXTRA_RESUME_EXISTING_SESSION, true);
                } else {
                    if (!itemId.isEmpty()) intent.putExtra(KoraMediaPlayerActivity.EXTRA_ITEM_ID, itemId);
                    if (!playlistId.isEmpty()) intent.putExtra(KoraMediaPlayerActivity.EXTRA_PLAYLIST_ID, playlistId);
                    if (trackIndex >= 0) intent.putExtra(KoraMediaPlayerActivity.EXTRA_TRACK_INDEX, trackIndex);
                    if (startPosMs >= 0L) intent.putExtra(KoraMediaPlayerActivity.EXTRA_START_POS_MS, startPosMs);
                    if (hasBgOverride) {
                        intent.putExtra(KoraMediaPlayerActivity.EXTRA_HAS_BG_OVERRIDE, true);
                        intent.putExtra(KoraMediaPlayerActivity.EXTRA_BG_PLAY, bgPlay);
                    }
                    if (hasKoSubOverride) {
                        intent.putExtra(KoraMediaPlayerActivity.EXTRA_HAS_KO_SUB_OVERRIDE, true);
                        intent.putExtra(KoraMediaPlayerActivity.EXTRA_KO_SUB, koSubtitle);
                    }
                }
                if (validAct == null) {
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                }
                launchCtx.startActivity(intent);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("미디어 플레이어 실행 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            }
        };
        if (validAct != null) {
            validAct.runOnUiThread(launchTask);
        } else {
            launchTask.run();
        }
    }

    @PluginMethod
    public void openExternalMediaPlayer(PluginCall call) {
        final String itemId = call.getString("itemId", "").trim();
        final int trackIndex = safeInt(call, "trackIndex", 0);
        final String relPath = call.getString("relPath", "");
        IO_EXECUTOR.execute(() -> {
            try {
                Context ctx = getContext();
                final boolean hasExplicitRel = relPath != null && !relPath.trim().isEmpty();
                final File target = hasExplicitRel
                    ? KoraMediaVaultManager.resolveVaultFile(ctx, itemId, relPath)
                    : KoraMediaVaultManager.resolveTrackFile(ctx, itemId, trackIndex, "");
                if (target == null || !target.isFile()) {
                    call.reject("외부 앱으로 열 파일을 찾을 수 없습니다.");
                    return;
                }
                Uri contentUri = KoraMediaVaultManager.launchExternalPlayer(ctx, target);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("uri", contentUri != null ? contentUri.toString() : "");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("외부 플레이어 호출 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void getMediaPlaybackState(PluginCall call) {
        try {
            JSONObject state = KoraMediaPlaybackService.buildPlaybackStateJson();
            call.resolve(new JSObject(state.toString()));
        } catch (Exception e) {
            call.reject("재생 상태 조회 실패: " + e.getMessage());
        }
    }

    @PluginMethod
    public void controlMediaPlayback(PluginCall call) {
        final String action = call.getString("action", "").trim();
        final long deltaMs = call.getData().optLong("deltaMs", 10_000L);
        IO_EXECUTOR.execute(() -> {
            try {
                JSONObject state = KoraMediaPlaybackService.executeControlActionOnMainThread(getContext(), action, deltaMs);
                call.resolve(new JSObject(state.toString()));
            } catch (Throwable e) {
                call.reject("재생 제어 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void getMediaPlaylists(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                JSONArray arr = KoraMediaVaultManager.getPlaylists(getContext());
                JSObject ret = new JSObject();
                ret.put("playlists", new JSArray(arr.toString()));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("재생목록 조회 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void saveMediaPlaylists(PluginCall call) {
        final JSArray rawArr = call.getArray("playlists", new JSArray());
        IO_EXECUTOR.execute(() -> {
            try {
                JSONArray saved = KoraMediaVaultManager.savePlaylists(getContext(), new JSONArray(rawArr.toString()));
                JSObject ret = new JSObject();
                ret.put("playlists", new JSArray(saved.toString()));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("재생목록 저장 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void getMediaSettings(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                JSONObject s = KoraMediaVaultManager.getSettings(getContext());
                call.resolve(new JSObject(s.toString()));
            } catch (Exception e) {
                call.reject("미디어 설정 조회 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void saveMediaSettings(PluginCall call) {
        final JSObject patch = call.getObject("patch", new JSObject());
        IO_EXECUTOR.execute(() -> {
            try {
                JSONObject saved = KoraMediaVaultManager.saveSettingsPatch(getContext(), new JSONObject(patch.toString()));
                call.resolve(new JSObject(saved.toString()));
            } catch (Exception e) {
                call.reject("미디어 설정 저장 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void getMediaSubtitleStatus(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                JSONObject st = KoraMediaSubtitleEngine.buildSubtitleEngineStatus(getContext());
                call.resolve(new JSObject(st.toString()));
            } catch (Exception e) {
                call.reject("자막 엔진 상태 조회 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void downloadMediaAsrModel(PluginCall call) {
        activeMediaAsrDownloadCancel.set(false);
        IO_EXECUTOR.execute(() -> {
            KoraKeepAliveService.acquireTask(getContext(), "asr_download");
            try {
                KoraMediaSubtitleEngine.downloadSenseVoiceSmallModel(
                    getContext(),
                    activeMediaAsrDownloadCancel,
                    (phase, percent, downloadedMb, totalMb) -> {
                        JSObject ev = new JSObject();
                        ev.put("phase", phase);
                        ev.put("percent", percent);
                        ev.put("downloadedMB", downloadedMb);
                        ev.put("totalMB", totalMb);
                        notifyListeners("mediaAsrDownloadProgress", ev);
                    }
                );
                JSONObject st = KoraMediaSubtitleEngine.buildSubtitleEngineStatus(getContext());
                call.resolve(new JSObject(st.toString()));
            } catch (Exception e) {
                call.reject("SenseVoice-small 모델 다운로드 실패: " + e.getMessage());
            } finally {
                KoraKeepAliveService.releaseTask("asr_download");
            }
        });
    }

    @PluginMethod
    public void cancelMediaAsrModelDownload(PluginCall call) {
        activeMediaAsrDownloadCancel.set(true);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearMediaSubtitleCache(PluginCall call) {
        final String itemId = call.getString("itemId", "").trim();
        final int trackIndex = safeInt(call, "trackIndex", -1);
        IO_EXECUTOR.execute(() -> {
            int deleted = KoraMediaVaultManager.clearSubtitleCache(getContext(), itemId, trackIndex);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("deletedCount", deleted);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void startMediaSubtitleBatchTranslate(PluginCall call) {
        final String itemId = call.getString("itemId", "").trim();
        final String folderPrefix = call.getString("folderPrefix", "").trim();
        final boolean forceRetranslate = safeBool(call, "forceRetranslate", false);
        IO_EXECUTOR.execute(() -> {
            try {
                JSONObject res = KoraMediaSubtitleBatchTranslator.startBatchTranslate(
                    getContext(),
                    itemId,
                    folderPrefix,
                    forceRetranslate
                );
                call.resolve(new JSObject(res.toString()));
            } catch (Throwable e) {
                call.reject("폴더 자막 사전 번역 시작 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void getMediaSubtitleBatchStatus(PluginCall call) {
        try {
            JSONObject st = KoraMediaSubtitleBatchTranslator.getBatchStatus();
            call.resolve(new JSObject(st.toString()));
        } catch (Throwable e) {
            call.reject("자막 배치 상태 조회 실패: " + e.getMessage());
        }
    }

    @PluginMethod
    public void cancelMediaSubtitleBatchTranslate(PluginCall call) {
        try {
            JSONObject st = KoraMediaSubtitleBatchTranslator.cancelBatchTranslate();
            call.resolve(new JSObject(st.toString()));
        } catch (Throwable e) {
            call.reject("자막 배치 번역 중단 실패: " + e.getMessage());
        }
    }

    @PluginMethod
    public void readMediaVaultTextFile(PluginCall call) {
        final String itemId = call.getString("itemId", "").trim();
        final String relPath = call.getString("relPath", "");
        final String charset = call.getString("charset", "auto");
        final int maxBytes = safeInt(call, "maxBytes", 512 * 1024);
        IO_EXECUTOR.execute(() -> {
            try {
                JSONObject res = KoraMediaVaultManager.readVaultTextFile(
                    getContext(),
                    itemId,
                    relPath,
                    charset,
                    maxBytes
                );
                call.resolve(new JSObject(res.toString()));
            } catch (Throwable e) {
                call.reject("문서 읽기 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void getMediaPdfInfo(PluginCall call) {
        final String itemId = call.getString("itemId", "").trim();
        final String relPath = call.getString("relPath", "");
        IO_EXECUTOR.execute(() -> {
            try {
                JSONObject res = KoraMediaVaultManager.getPdfInfo(getContext(), itemId, relPath);
                call.resolve(new JSObject(res.toString()));
            } catch (Throwable e) {
                call.reject("PDF 정보 조회 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void renderMediaPdfPage(PluginCall call) {
        final String itemId = call.getString("itemId", "").trim();
        final String relPath = call.getString("relPath", "");
        final int pageIndex = safeInt(call, "pageIndex", 0);
        final int maxWidth = safeInt(call, "maxWidth", 1440);
        IO_EXECUTOR.execute(() -> {
            try {
                JSONObject res = KoraMediaVaultManager.renderPdfPage(
                    getContext(),
                    itemId,
                    relPath,
                    pageIndex,
                    maxWidth
                );
                call.resolve(new JSObject(res.toString()));
            } catch (Throwable e) {
                call.reject("PDF 페이지 렌더링 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void extractNestedMediaZip(PluginCall call) {
        final String itemId = call.getString("itemId", "").trim();
        final String relPath = call.getString("relPath", "");
        final String chosenCharset = call.getString("charset", "auto");
        final boolean deleteAfterExtract = safeBool(call, "deleteAfterExtract", false);
        IO_EXECUTOR.execute(() -> {
            final Context ctx = getContext();
            File stagingDir = null;
            try {
                final File itemDir = KoraMediaVaultManager.resolveVaultItemDir(ctx, itemId);
                final File targetZip = KoraMediaVaultManager.resolveVaultFile(ctx, itemId, relPath);
                if (itemDir == null || !itemDir.isDirectory() || targetZip == null || !targetZip.isFile()) {
                    call.reject("압축 해제할 ZIP 파일을 찾을 수 없습니다.");
                    return;
                }
                if (!KoraMediaVaultManager.isArchiveExtension(targetZip.getName())) {
                    call.reject("ZIP 압축 파일만 해제할 수 있습니다.");
                    return;
                }
                final File parentDir = targetZip.getParentFile();
                if (parentDir == null || !parentDir.isDirectory()) {
                    call.reject("대상 폴더 경로를 확인할 수 없습니다.");
                    return;
                }
                stagingDir = new File(parentDir, ".rona_nested_extract_" + System.currentTimeMillis());
                if (!stagingDir.mkdirs() && !stagingDir.isDirectory()) {
                    call.reject("임시 압축 해제 폴더를 생성하지 못했습니다.");
                    return;
                }
                final File directZipFile = targetZip.getCanonicalFile();
                final RonaArchiveEncoding.UriMetaResolver directResolver = new RonaArchiveEncoding.UriMetaResolver() {
                    @Override
                    public File resolveDirectFile(Context c, Uri u) {
                        return directZipFile;
                    }

                    @Override
                    public long queryDisplaySize(Context c, Uri u) {
                        return directZipFile.length();
                    }
                };
                RonaArchiveEncoding.unzipArchiveStreamWithLimit(
                    ctx,
                    Uri.fromFile(directZipFile),
                    stagingDir,
                    chosenCharset != null ? chosenCharset : "auto",
                    MAX_MEDIA_VAULT_ARCHIVE_BYTES,
                    "미디어",
                    directResolver
                );

                final int extractedCount = countNonHiddenRegularFilesRecursive(stagingDir);
                if (extractedCount <= 0) {
                    call.reject("압축 파일 안에 해제할 파일이 없습니다.");
                    return;
                }

                final File[] stagedChildren = stagingDir.listFiles();
                final List<File> visibleTop = new ArrayList<>();
                if (stagedChildren != null) {
                    for (File child : stagedChildren) {
                        String nm = child.getName();
                        if (!nm.startsWith(".") && !"__MACOSX".equals(nm)) {
                            visibleTop.add(child);
                        }
                    }
                }
                final String zipStem = KoraMediaVaultManager.stripExtension(targetZip.getName()).trim();
                final String safeStem = zipStem.isEmpty() ? "extracted" : zipStem;
                final File finalDestDir = (visibleTop.size() == 1 && visibleTop.get(0).isDirectory())
                    ? new File(parentDir, visibleTop.get(0).getName())
                    : new File(parentDir, safeStem);
                if (visibleTop.size() == 1 && visibleTop.get(0).isDirectory()) {
                    mergeOrMoveExtractedDir(visibleTop.get(0), finalDestDir);
                } else {
                    mergeOrMoveExtractedDir(stagingDir, finalDestDir);
                }

                KoraMediaVaultManager.deleteDirRecursive(stagingDir);
                stagingDir = null;

                if (deleteAfterExtract) {
                    //noinspection ResultOfMethodCallIgnored
                    directZipFile.delete();
                }

                KoraMediaVaultManager.ensureNoMediaRecursive(itemDir);

                final String rootPrefix = itemDir.getCanonicalPath() + File.separator;
                final String destCanon = finalDestDir.getCanonicalPath();
                final String extractedRel = destCanon.startsWith(rootPrefix)
                    ? destCanon.substring(rootPrefix.length()).replace('\\', '/')
                    : finalDestDir.getName();

                final JSONObject vaultRes = KoraMediaVaultManager.listVaultItems(ctx);
                final JSONArray itemsArr = vaultRes.optJSONArray("items");
                JSONObject updatedItem = null;
                if (itemsArr != null) {
                    for (int i = 0; i < itemsArr.length(); i++) {
                        JSONObject cand = itemsArr.optJSONObject(i);
                        if (cand != null && itemId.equals(cand.optString("id", ""))) {
                            updatedItem = cand;
                            break;
                        }
                    }
                }
                if (updatedItem == null) {
                    updatedItem = KoraMediaVaultManager.buildVaultItemJson(ctx, itemId, itemDir, "rona_vault", null, null);
                }

                JSONObject ret = new JSONObject();
                ret.put("ok", true);
                if (updatedItem != null) ret.put("item", updatedItem);
                ret.put("extractedCount", extractedCount);
                ret.put("extractedFolderRelPath", extractedRel);
                ret.put("recoveredCharset", "auto".equalsIgnoreCase(chosenCharset) ? "AUTO (UTF-8/CP949/Shift-JIS)" : chosenCharset);
                call.resolve(new JSObject(ret.toString()));
            } catch (Throwable e) {
                call.reject("중첩 압축 해제 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            } finally {
                if (stagingDir != null && stagingDir.exists()) {
                    KoraMediaVaultManager.deleteDirRecursive(stagingDir);
                }
            }
        });
    }

    private static int countNonHiddenRegularFilesRecursive(File dir) {
        if (dir == null || !dir.isDirectory()) return 0;
        int count = 0;
        File[] children = dir.listFiles();
        if (children == null) return 0;
        for (File c : children) {
            String nm = c.getName();
            if (nm.startsWith(".") || "__MACOSX".equals(nm)) continue;
            if (c.isDirectory()) {
                count += countNonHiddenRegularFilesRecursive(c);
            } else if (c.isFile()) {
                count++;
            }
        }
        return count;
    }

    private static void mergeOrMoveExtractedDir(File srcDir, File destDir) throws IOException {
        if (srcDir == null || !srcDir.isDirectory() || destDir == null) return;
        if (!destDir.exists()) {
            File parent = destDir.getParentFile();
            if (parent != null && !parent.exists()) {
                //noinspection ResultOfMethodCallIgnored
                parent.mkdirs();
            }
            if (srcDir.renameTo(destDir)) {
                return;
            }
        }
        if (!destDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            destDir.mkdirs();
        }
        File[] children = srcDir.listFiles();
        if (children == null) return;
        for (File c : children) {
            String nm = c.getName();
            if (nm.startsWith(".") || "__MACOSX".equals(nm)) continue;
            File target = new File(destDir, nm);
            if (c.isDirectory()) {
                mergeOrMoveExtractedDir(c, target);
            } else if (c.isFile()) {
                File safeTarget = target;
                if (safeTarget.exists()) {
                    String base = KoraMediaVaultManager.stripExtension(nm);
                    int dot = nm.lastIndexOf('.');
                    String extSuffix = dot > 0 ? nm.substring(dot) : "";
                    int seq = 2;
                    while (safeTarget.exists()) {
                        safeTarget = new File(destDir, base + "_" + seq + extSuffix);
                        seq++;
                    }
                }
                if (!c.renameTo(safeTarget)) {
                    try (FileInputStream in = new FileInputStream(c);
                         FileOutputStream out = new FileOutputStream(safeTarget)) {
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = in.read(buf)) > 0) {
                            out.write(buf, 0, n);
                        }
                    }
                    //noinspection ResultOfMethodCallIgnored
                    c.delete();
                }
            }
        }
    }

    private static final ExecutorService NEODRAGON_VIDEO_EXECUTOR = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "kora-neodragon-video");
        t.setDaemon(true);
        return t;
    });

    private static final class NeodragonJobState {
        final String jobId;
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        volatile String status = "running";
        volatile String stage = "loading";
        volatile String phase = "Neodragon 엔진 준비 중…";
        volatile int percent = 2;
        volatile int step = 0;
        volatile int totalSteps = 8;
        volatile int chunkIndex = 0;
        volatile int totalChunks = 1;
        volatile int framesDone = 0;
        volatile int targetFrames = NeodragonVideoEngine.VIDEO_FRAMES;
        volatile String backend = "litert_cpu";
        volatile String filePath = "";
        volatile String mimeType = "video/mp4";
        volatile long fileSize = 0L;
        volatile int width = NeodragonVideoEngine.VIDEO_WIDTH;
        volatile int height = NeodragonVideoEngine.VIDEO_HEIGHT;
        volatile int fps = 8;
        volatile int frameCount = NeodragonVideoEngine.VIDEO_FRAMES;
        volatile double durationSec = 0.0;
        volatile String thumbnailDataUrl = "";
        volatile long stageTeMs = 0L;
        volatile long stageDitMs = 0L;
        volatile int stageDitSteps = 0;
        volatile long stageVaeMs = 0L;
        volatile String timingSummary = "";
        volatile String error = "";

        NeodragonJobState(String jobId) {
            this.jobId = jobId;
        }
    }

    private volatile NeodragonJobState activeNeodragonJob = null;

    private void appendNeodragonDiagLog(String line) {
        if (line == null || line.trim().isEmpty()) return;
        String clean = line.trim();
        sdLastLogLine = clean;
        sdLastLogAtMs = System.currentTimeMillis();
        synchronized (sdLogRing) {
            if (sdLogRing.size() >= SD_LOG_RING_MAX) {
                sdLogRing.removeFirst();
            }
            sdLogRing.addLast(clean);
        }
        enqueueSdLastRunLogLine(clean);
    }

    @PluginMethod
    public void startNeodragonVideoJob(PluginCall call) {
        final NeodragonJobState prev = activeNeodragonJob;
        if (prev != null && "running".equals(prev.status)) {
            call.reject("이미 Neodragon 영상 생성 작업이 진행 중입니다.");
            return;
        }

        final String prompt = safeTrimStr(call.getString("prompt", ""));
        final String inputMode = safeTrimStr(call.getString("inputMode", "t2v"));
        final String initImageBase64 = safeTrimStr(call.getString("initImageBase64", ""));
        final String fitMode = safeTrimStr(call.getString("fitMode", "contain_pad"));
        final String padColorHex = safeTrimStr(call.getString("padColor", "#000000"));
        final int fps = Math.max(1, Math.min(240, safeInt(call, "fps", 8)));
        final int targetFrames = Math.max(
            1,
            safeInt(call, "targetFrames", NeodragonVideoEngine.VIDEO_FRAMES)
        );
        final int steps = Math.max(3, Math.min(60, safeInt(call, "steps", 3)));
        final double rawCfg = (call.getData() != null && call.getData().has("cfgScale") && !call.getData().isNull("cfgScale"))
            ? call.getData().optDouble("cfgScale", 1.0)
            : 1.0;
        final float cfgScale = (Double.isNaN(rawCfg) || Double.isInfinite(rawCfg))
            ? 1.0f
            : (float) Math.max(0.0, Math.min(20.0, rawCfg));
        final String negativePrompt = safeTrimStr(call.getString("negativePrompt", ""));
        final long seed = call.getData() != null ? call.getData().optLong("seed", -1L) : -1L;
        final String preferredBackend = safeTrimStr(call.getString("preferredBackend", "auto"));

        final JSObject pathsObj = call.getObject("paths", new JSObject());
        final NeodragonVideoEngine.ModelPaths modelPaths = new NeodragonVideoEngine.ModelPaths(
            safeTrimStr(pathsObj.getString("dt5Encoder", "")),
            safeTrimStr(pathsObj.getString("contextAdapter", "")),
            safeTrimStr(pathsObj.getString("clipLEncoder", "")),
            safeTrimStr(pathsObj.getString("clipGEncoder", "")),
            safeTrimStr(pathsObj.getString("ditStage0", "")),
            safeTrimStr(pathsObj.getString("ditStage1", "")),
            safeTrimStr(pathsObj.getString("ditStage2", "")),
            safeTrimStr(pathsObj.getString("vaeEncoder", "")),
            safeTrimStr(pathsObj.getString("vaeDecoder", "")),
            safeTrimStr(pathsObj.getString("clipVocab", "")),
            safeTrimStr(pathsObj.getString("clipMerges", "")),
            safeTrimStr(pathsObj.getString("t5SpieceModel", "")),
            safeTrimStr(pathsObj.getString("ssd1bClipL", "")),
            safeTrimStr(pathsObj.getString("ssd1bClipG", "")),
            safeTrimStr(pathsObj.getString("ssd1bUnet", "")),
            safeTrimStr(pathsObj.getString("ssd1bVaeDecoder", "")),
            safeTrimStr(pathsObj.getString("qairtContextDir", ""))
        );

        final Context rawCtx = getContext();
        if (rawCtx == null) {
            call.reject("Android 컨텍스트를 사용할 수 없습니다.");
            return;
        }
        final Context appCtx = rawCtx.getApplicationContext() != null ? rawCtx.getApplicationContext() : rawCtx;
        final String jobId = "neodragon-" + System.currentTimeMillis() + "-" + (int) (Math.random() * 10000);
        final NeodragonJobState state = new NeodragonJobState(jobId);
        state.fps = fps;
        state.frameCount = targetFrames;
        state.targetFrames = targetFrames;
        final int chunks = NeodragonVideoEngine.computeChunkCount(targetFrames);
        state.totalChunks = chunks;
        activeNeodragonJob = state;

        final String diagHeader = String.format(
            Locale.US,
            "mode=%s · 512x320 · %dfps · %d프레임(%d청크) · steps=%d · cfg=%.2f · seed=%d · fit=%s",
            inputMode, fps, targetFrames, chunks, steps, cfgScale, seed, fitMode
        );

        NEODRAGON_VIDEO_EXECUTOR.execute(() -> {
            try {
                state.stage = "loading";
                state.phase = "다른 로컬 엔진 메모리 정리 중…";
                state.percent = 3;
                ensureAllLocalEnginesUnloadedInternal("neodragon_video", appCtx);

                // Initialize unified diagnostics snapshot for Neodragon in-process LiteRT CPU execution
                sdLastRunWasNeodragon = true;
                sdLoadedModel = "Neodragon (LiteRT CPU)";
                sdActiveBackend = "Neodragon LiteRT CPU (5D 안전 실행)";
                sdBackendKind = "litert_cpu";
                sdLastCliArgsSummary = diagHeader;
                sdFallbackReason = "";
                sdLastCrashReason = "";
                sdLastExitCode = 0;
                resetSdStageTracking("loading");
                sdLastPollError = "";
                sdLastPollHttpStatus = 0;
                synchronized (sdLogRing) {
                    sdLogRing.clear();
                }
                resetSdLastRunLogFileAsync("Neodragon LiteRT CPU | " + diagHeader);
                appendNeodragonDiagLog("[Neodragon] 로컬 LiteRT CPU 엔진 준비 완료 | " + diagHeader);

                File outDir = new File(appCtx.getFilesDir(), "rona_generated_videos");
                if (!outDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outDir.mkdirs();
                }
                ensureNoMediaFile(outDir, false);
                File outFile = new File(outDir, "neodragon_" + System.currentTimeMillis() + ".mp4");

                NeodragonVideoEngine.Request req = new NeodragonVideoEngine.Request(
                    prompt,
                    inputMode,
                    initImageBase64,
                    fitMode,
                    padColorHex,
                    fps,
                    targetFrames,
                    steps,
                    cfgScale,
                    negativePrompt,
                    seed,
                    preferredBackend,
                    modelPaths,
                    outFile
                );
                NeodragonVideoEngine.Result result = NeodragonVideoEngine.generate(
                    appCtx,
                    req,
                    state.cancelled,
                    (stage, phase, percent, step, totalSteps) -> {
                        state.stage = stage;
                        state.phase = phase;
                        state.percent = percent;
                        state.step = step;
                        state.totalSteps = totalSteps;
                        setSdCurrentStage(stage);
                        sdLiveStep = step;
                        sdLiveTotalSteps = totalSteps;
                        if (phase != null && !phase.isEmpty()) {
                            appendNeodragonDiagLog("[Neodragon][" + stage + "] " + phase);
                        }
                    },
                    (chunkIndex, totalChunks, framesDone, totalTargetFrames) -> {
                        state.chunkIndex = chunkIndex;
                        state.totalChunks = totalChunks;
                        state.framesDone = framesDone;
                        state.targetFrames = totalTargetFrames;
                    },
                    (teMs, ditMs, ditSteps, vaeMs, logLine) -> {
                        state.stageTeMs = teMs;
                        state.stageDitMs = ditMs;
                        state.stageDitSteps = ditSteps;
                        state.stageVaeMs = vaeMs;
                        sdStageTeMs = teMs;
                        sdStageDitMs = ditMs;
                        sdStageDitSteps = ditSteps;
                        sdStageVaeMs = vaeMs;
                        sdLastTimingSummary = String.format(
                            Locale.US,
                            "TE %.1fs · DiT %.1fs (%d단계) · VAE %.1fs",
                            teMs / 1000.0,
                            ditMs / 1000.0,
                            ditSteps,
                            vaeMs / 1000.0
                        );
                        state.timingSummary = sdLastTimingSummary;
                        if (logLine != null && !logLine.isEmpty()) {
                            appendNeodragonDiagLog(logLine);
                        }
                    }
                );
                state.backend = result.backendId;
                state.filePath = result.videoFile.getAbsolutePath();
                state.mimeType = result.mimeType;
                state.fileSize = result.videoFile.length();
                state.width = result.videoInfo.width > 0 ? result.videoInfo.width : NeodragonVideoEngine.VIDEO_WIDTH;
                state.height = result.videoInfo.height > 0 ? result.videoInfo.height : NeodragonVideoEngine.VIDEO_HEIGHT;
                state.fps = result.videoInfo.fps;
                state.frameCount = result.videoInfo.frameCount;
                state.durationSec = result.videoInfo.durationSec;
                state.thumbnailDataUrl = result.videoInfo.thumbnailDataUrl;
                state.stageTeMs = result.timings.teMs;
                state.stageDitMs = result.timings.ditMs;
                state.stageDitSteps = result.timings.ditSteps;
                state.stageVaeMs = result.timings.vaeMs;
                sdStageTeMs = result.timings.teMs;
                sdStageDitMs = result.timings.ditMs;
                sdStageDitSteps = result.timings.ditSteps;
                sdStageVaeMs = result.timings.vaeMs;
                sdLastTimingSummary = String.format(
                    Locale.US,
                    "TE %.1fs · DiT %.1fs (%d단계) · VAE %.1fs",
                    result.timings.teMs / 1000.0,
                    result.timings.ditMs / 1000.0,
                    result.timings.ditSteps,
                    result.timings.vaeMs / 1000.0
                );
                state.timingSummary = sdLastTimingSummary;
                sdTimingCycleDone = true;
                sdLastExitCode = 0;
                sdLastCrashReason = "";
                setSdCurrentStage("done");
                flushSdLastRunLogNow();
                state.percent = 100;
                state.stage = "done";
                state.phase = "Neodragon 영상 생성 완료";
                state.status = "completed";
            } catch (NeodragonVideoEngine.CancelledException ce) {
                state.status = "cancelled";
                state.stage = "cancelled";
                state.phase = ce.getMessage();
                sdLastExitCode = 0;
                setSdCurrentStage("idle");
                appendNeodragonDiagLog("[Neodragon] 사용자 요청으로 생성 중단");
                flushSdLastRunLogNow();
            } catch (Throwable t) {
                if (state.cancelled.get()) {
                    state.status = "cancelled";
                    state.stage = "cancelled";
                    state.phase = "Neodragon 영상 생성을 중단했습니다.";
                    sdLastExitCode = 0;
                    setSdCurrentStage("idle");
                    appendNeodragonDiagLog("[Neodragon] 생성 중단");
                    flushSdLastRunLogNow();
                } else {
                    state.status = "failed";
                    state.stage = "error";
                    state.error = NeodragonVideoEngine.recordAndFormatUserError(appCtx, t);
                    state.phase = state.error;
                    sdLastExitCode = 1;
                    sdLastCrashReason = state.error;
                    setSdCurrentStage("error");
                    appendNeodragonDiagLog("[Neodragon][ERROR] " + state.error);
                    flushSdLastRunLogNow();
                }
            }
        });

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("jobId", jobId);
        call.resolve(ret);
    }

    @PluginMethod
    public void getNeodragonVideoJobStatus(PluginCall call) {
        final String requestedId = safeTrimStr(call.getString("jobId", ""));
        final NeodragonJobState st = activeNeodragonJob;
        JSObject ret = new JSObject();
        if (st == null || (!requestedId.isEmpty() && !requestedId.equals(st.jobId))) {
            ret.put("status", "failed");
            ret.put("error", "진행 중인 Neodragon 작업을 찾을 수 없습니다.");
            call.resolve(ret);
            return;
        }
        ret.put("jobId", st.jobId);
        ret.put("status", st.status);
        ret.put("stage", st.stage);
        ret.put("phase", st.phase);
        ret.put("percent", st.percent);
        ret.put("step", st.step);
        ret.put("totalSteps", st.totalSteps);
        ret.put("chunkIndex", st.chunkIndex);
        ret.put("totalChunks", st.totalChunks);
        ret.put("framesDone", st.framesDone);
        ret.put("targetFrames", st.targetFrames);
        ret.put("backend", st.backend);
        ret.put("stageTeMs", st.stageTeMs);
        ret.put("stageDitMs", st.stageDitMs);
        ret.put("stageDitSteps", st.stageDitSteps);
        ret.put("stageVaeMs", st.stageVaeMs);
        ret.put("timingSummary", st.timingSummary);
        if ("completed".equals(st.status)) {
            ret.put("savedToDisk", !st.filePath.isEmpty());
            ret.put("filePath", st.filePath);
            ret.put("mimeType", st.mimeType);
            ret.put("fileSize", st.fileSize);
            ret.put("width", st.width);
            ret.put("height", st.height);
            ret.put("fps", st.fps);
            ret.put("frameCount", st.frameCount);
            ret.put("durationSec", st.durationSec);
            ret.put("thumbnailDataUrl", st.thumbnailDataUrl);
        } else if ("failed".equals(st.status)) {
            ret.put("error", st.error);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelNeodragonVideoJob(PluginCall call) {
        final NeodragonJobState st = activeNeodragonJob;
        if (st != null) {
            st.cancelled.set(true);
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    // ---- Mobile Node Server (PC -> Mobile bidirectional sharing, OFF by default) ----
    private volatile RonaMobileNodeServer mobileNodeServer = null;

    private synchronized RonaMobileNodeServer getOrCreateMobileNodeServer() {
        if (mobileNodeServer != null) return mobileNodeServer;
        mobileNodeServer = new RonaMobileNodeServer(new RonaMobileNodeServer.HostDelegate() {
            @Override
            public Context getAppContext() {
                Context ctx = getContext();
                return ctx != null ? (ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx) : null;
            }

            @Override
            public JSONObject buildPingInfo(int port) {
                JSONObject obj = new JSONObject();
                try {
                    Context ctx = getAppContext();
                    int batteryPercent = -1;
                    int thermalStatus = 0;
                    if (ctx != null) {
                        try {
                            BatteryManager bm = (BatteryManager) ctx.getSystemService(Context.BATTERY_SERVICE);
                            if (bm != null) {
                                int cap = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
                                if (cap >= 0 && cap <= 100) batteryPercent = cap;
                            }
                        } catch (Throwable ignored) {
                        }
                        try {
                            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                            if (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                                thermalStatus = pm.getCurrentThermalStatus();
                            }
                        } catch (Throwable ignored) {
                        }
                    }
                    boolean hasLlama = (llamaProcess != null && llamaProcess.isAlive()) || liteRtRuntime.isLoaded()
                        || (ctx != null && new File(ctx.getApplicationInfo().nativeLibraryDir, "libllama_server.so").exists());
                    boolean hasSd = (sdProcess != null && sdProcess.isAlive())
                        || (ctx != null && new File(ctx.getApplicationInfo().nativeLibraryDir, "libsd_server.so").exists());
                    boolean aiCoreAvail = false;
                    try {
                        KoraAiCoreBridge.StatusInfo aiInfo = aiCoreBridge.checkStatus();
                        aiCoreAvail = aiInfo != null && "available".equals(aiInfo.status);
                    } catch (Throwable ignored) {
                    }
                    JSONObject caps = new JSONObject();
                    caps.put("llm", hasLlama);
                    caps.put("sd", hasSd);
                    caps.put("upscale", hasSd);
                    caps.put("aiCore", aiCoreAvail);

                    JSONObject runObj = new JSONObject();
                    runObj.put("llm", (llamaProcess != null && llamaProcess.isAlive()) || liteRtRuntime.isLoaded());
                    runObj.put("sd", sdProcess != null && sdProcess.isAlive());

                    obj.put("ok", true);
                    obj.put("deviceName", Build.MANUFACTURER + " " + Build.MODEL);
                    obj.put("soc", Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && Build.SOC_MODEL != null ? Build.SOC_MODEL : Build.HARDWARE);
                    obj.put("port", port);
                    obj.put("tokenRequired", true);
                    obj.put("batteryPercent", batteryPercent);
                    obj.put("thermalStatus", thermalStatus);
                    obj.put("capabilities", caps);
                    obj.put("running", runObj);
                } catch (Throwable ignored) {
                }
                return obj;
            }

            @Override
            public JSONObject buildModelsInfo() {
                JSONObject ret = new JSONObject();
                JSONArray models = new JSONArray();
                Set<String> seen = new HashSet<>();
                try {
                    Context ctx = getAppContext();
                    if (ctx != null) {
                        File llmDir = getKoraVaultLlmModelsDir(ctx);
                        if (llmDir != null && llmDir.isDirectory()) {
                            File[] llmFiles = llmDir.listFiles();
                            if (llmFiles != null) {
                                for (File f : llmFiles) {
                                    if (!f.isFile()) continue;
                                    String name = f.getName();
                                    String lower = name.toLowerCase(Locale.ROOT);
                                    if (name.startsWith(".") || lower.endsWith(".part") || lower.endsWith(".tmp")) continue;
                                    if (!(lower.endsWith(".gguf") || lower.endsWith(".litertlm") || lower.endsWith(".task"))) continue;
                                    String canon = canonicalPathOrAbs(f);
                                    if (!seen.add(canon)) continue;
                                    JSONObject item = new JSONObject();
                                    item.put("id", "llm:" + name);
                                    item.put("name", name);
                                    item.put("category", "llm");
                                    item.put("path", f.getAbsolutePath());
                                    item.put("sizeBytes", f.length());
                                    models.put(item);
                                }
                            }
                        }
                        File[] sdRoots = new File[] { getKoraVaultSdModelsDir(ctx), getLegacyKoraVaultSdModelsDir(ctx) };
                        String[] sdCats = new String[] { "checkpoints", "loras", "vae", "encoders", "upscalers" };
                        for (File root : sdRoots) {
                            if (root == null || !root.isDirectory()) continue;
                            for (String cat : sdCats) {
                                File sub = new File(root, cat);
                                if (!sub.isDirectory()) continue;
                                File[] files = sub.listFiles();
                                if (files == null) continue;
                                for (File f : files) {
                                    if (!f.isFile()) continue;
                                    String name = f.getName();
                                    String lower = name.toLowerCase(Locale.ROOT);
                                    if (name.startsWith(".") || lower.endsWith(".part") || lower.endsWith(".tmp")) continue;
                                    String canon = canonicalPathOrAbs(f);
                                    if (!seen.add(canon)) continue;
                                    JSONObject item = new JSONObject();
                                    item.put("id", cat + ":" + name);
                                    item.put("name", name);
                                    item.put("category", cat);
                                    item.put("path", f.getAbsolutePath());
                                    item.put("sizeBytes", f.length());
                                    models.put(item);
                                }
                            }
                        }
                    }
                    ret.put("ok", true);
                    ret.put("models", models);
                    ret.put("activeLlm", llamaLoadedModel != null && !llamaLoadedModel.isEmpty()
                        ? llamaLoadedModel
                        : (liteRtRuntime.isLoaded() ? liteRtRuntime.getLoadedModel() : ""));
                    ret.put("activeSd", sdLoadedModel != null ? sdLoadedModel : "");
                    ret.put("sdBackend", sdActiveBackend != null ? sdActiveBackend : "");
                } catch (Throwable ignored) {
                }
                return ret;
            }

            @Override
            public boolean isLlamaRunning() {
                return llamaProcess != null && llamaProcess.isAlive();
            }

            @Override
            public int getLlamaPort() {
                return llamaPort;
            }

            @Override
            public String getLocalLlmApiToken() {
                return getOrCreateLocalLlmApiToken();
            }

            @Override
            public boolean isLiteRtLoaded() {
                return liteRtRuntime.isLoaded();
            }

            @Override
            public JSONObject chatLiteRtSync(JSONObject body) throws Exception {
                String systemInstruction = body.optString("systemInstruction", "");
                JSONArray rawMsgs = body.optJSONArray("messages");
                JSArray messagesArr = new JSArray();
                if (rawMsgs != null) {
                    for (int i = 0; i < rawMsgs.length(); i++) {
                        JSONObject m = rawMsgs.optJSONObject(i);
                        if (m == null) continue;
                        if ("system".equals(m.optString("role", "")) && systemInstruction.isEmpty()) {
                            systemInstruction = m.optString("content", "");
                            continue;
                        }
                        messagesArr.put(m);
                    }
                }
                double temperature = Math.max(0.0, Math.min(1.5, body.optDouble("temperature", 0.7)));
                double topP = Math.max(0.1, Math.min(0.98, body.optDouble("top_p", 0.95)));
                int topK = Math.max(1, Math.min(128, body.optInt("top_k", 40)));
                int seed = body.optInt("seed", -1);
                final KoraLiteRtEngine.ChatResult res;
                try {
                    res = liteRtRuntime.chat(
                        systemInstruction,
                        messagesArr,
                        temperature,
                        topP,
                        topK,
                        seed,
                        1.10,
                        0.0,
                        0.0,
                        128,
                        "mobile-node-" + System.currentTimeMillis()
                    );
                } catch (Throwable t) {
                    if (t instanceof Exception) throw (Exception) t;
                    throw new Exception(t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName(), t);
                }
                JSONObject out = new JSONObject();
                out.put("ok", true);
                out.put("text", res.text);
                out.put("model", res.model);
                out.put("backend", res.backend);
                return out;
            }

            @Override
            public void cancelLiteRt() {
                liteRtRuntime.cancelChat();
            }

            @Override
            public boolean isSdRunning() {
                return sdProcess != null && sdProcess.isAlive();
            }

            @Override
            public int getSdPort() {
                return sdPort;
            }

            @Override
            public String getLocalSdApiToken() {
                return getOrCreateLocalSdApiToken();
            }

            @Override
            public String getSdActiveBackend() {
                return sdActiveBackend != null ? sdActiveBackend : "";
            }

            @Override
            public String getSdLoadedModel() {
                return sdLoadedModel != null ? sdLoadedModel : "";
            }

            @Override
            public JSONObject generateAiCoreSync(JSONObject body) throws RonaMobileNodeServer.AiCoreUnavailableException, Exception {
                KoraAiCoreBridge.StatusInfo status = aiCoreBridge.checkStatus();
                if (status == null || !"available".equals(status.status)) {
                    String reason = (status != null && status.reason != null && !status.reason.isEmpty())
                        ? status.reason
                        : "이 모바일 기기에서 Android AI Core(Gemini Nano)를 사용할 수 없습니다.";
                    throw new RonaMobileNodeServer.AiCoreUnavailableException(501, "AICORE_UNAVAILABLE", reason);
                }
                String systemInstruction = body.optString("systemInstruction", body.optString("system", ""));
                JSONArray rawMsgs = body.optJSONArray("messages");
                JSArray messagesArr = new JSArray();
                if (rawMsgs != null) {
                    for (int i = 0; i < rawMsgs.length(); i++) {
                        JSONObject m = rawMsgs.optJSONObject(i);
                        if (m != null) messagesArr.put(m);
                    }
                } else {
                    String prompt = body.optString("prompt", "").trim();
                    if (!prompt.isEmpty()) {
                        JSONObject userMsg = new JSONObject();
                        userMsg.put("role", "user");
                        userMsg.put("content", prompt);
                        messagesArr.put(userMsg);
                    }
                }
                if (messagesArr.length() == 0) {
                    throw new RonaMobileNodeServer.AiCoreUnavailableException(400, "INVALID_REQUEST", "전송할 메시지가 비어 있습니다.");
                }
                double temperature = Math.max(0.0, Math.min(2.0, body.optDouble("temperature", 0.7)));
                int topK = body.optInt("topK", 40);
                double topP = Math.max(0.05, Math.min(1.0, body.optDouble("topP", 0.95)));
                int seed = body.optInt("seed", -1);
                int maxOutputTokens = body.optInt("maxOutputTokens", body.optInt("max_tokens", 1024));
                boolean jsonMode = body.optBoolean("jsonMode", false);
                String responseJsonSchema = body.optString("responseJsonSchema", "");

                KoraAiCoreBridge.GenerateResult res = aiCoreBridge.generateStream(
                    systemInstruction,
                    messagesArr,
                    temperature,
                    topK,
                    topP,
                    seed,
                    maxOutputTokens,
                    "",
                    false,
                    jsonMode,
                    responseJsonSchema,
                    new KoraAiCoreBridge.StreamListener() {
                        @Override
                        public void onDelta(String delta) {
                        }

                        @Override
                        public void onThought(String thought) {
                        }
                    }
                );
                JSONObject out = new JSONObject();
                out.put("ok", true);
                out.put("text", res.text);
                out.put("thinking", res.thinking);
                out.put("model", res.modelName);
                out.put("provider", "mobile_aicore");
                return out;
            }

            @Override
            public void cancelAiCore() {
                aiCoreBridge.cancelGeneration();
            }

            @Override
            public void onMobileNodeStoppedFromNotification() {
                try {
                    RonaMobileNodeServer srv = mobileNodeServer;
                    JSONObject status = srv != null ? srv.buildStatusJson() : new JSONObject().put("running", false);
                    notifyListeners("mobileNodeStatusChanged", new JSObject(status.toString()));
                } catch (Throwable ignored) {
                }
            }
        });
        return mobileNodeServer;
    }

    @PluginMethod
    public void startMobileNode(PluginCall call) {
        final int requestedPort = safeInt(call, "port", RonaMobileNodeServer.DEFAULT_PORT);
        IO_EXECUTOR.execute(() -> {
            try {
                RonaMobileNodeServer srv = getOrCreateMobileNodeServer();
                srv.start(requestedPort);
                srv.setPersistedEnabled(true, srv.getPort());
                JSONObject status = srv.buildStatusJson();
                call.resolve(new JSObject(status.toString()));
            } catch (Throwable t) {
                call.reject("모바일 노드 서버 시작 실패: " + (t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void stopMobileNode(PluginCall call) {
        final Context rawCtx = getContext();
        final Context appCtx = rawCtx != null
            ? (rawCtx.getApplicationContext() != null ? rawCtx.getApplicationContext() : rawCtx)
            : null;
        IO_EXECUTOR.execute(() -> {
            try {
                RonaMobileNodeServer.setPersistedEnabled(appCtx, false);
                RonaMobileNodeServer srv = mobileNodeServer;
                JSONObject status = srv != null ? srv.stop() : getOrCreateMobileNodeServer().buildStatusJson();
                call.resolve(new JSObject(status.toString()));
            } catch (Throwable t) {
                call.reject("모바일 노드 서버 중지 실패: " + (t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void getMobileNodeStatus(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                JSONObject status = getOrCreateMobileNodeServer().buildStatusJson();
                call.resolve(new JSObject(status.toString()));
            } catch (Throwable t) {
                call.reject("모바일 노드 상태 조회 실패: " + (t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void rotateMobileNodeToken(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                RonaMobileNodeServer srv = getOrCreateMobileNodeServer();
                srv.rotateToken();
                JSONObject status = srv.buildStatusJson();
                call.resolve(new JSObject(status.toString()));
            } catch (Throwable t) {
                call.reject("모바일 노드 토큰 재발급 실패: " + (t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName()));
            }
        });
    }

    @PluginMethod
    public void isIgnoringBatteryOptimizations(PluginCall call) {
        Context ctx = getContext();
        boolean ignoring = true;
        if (ctx != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    ignoring = pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
                }
            } catch (Throwable ignored) {
                ignoring = false;
            }
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("ignoring", ignoring);
        call.resolve(ret);
    }

    @PluginMethod
    public void openBatteryOptimizationSettings(PluginCall call) {
        final Context ctx = getContext();
        final Activity act = getActivity();
        if (ctx == null) {
            call.reject("앱 컨텍스트를 찾을 수 없습니다.");
            return;
        }
        final String pkg = ctx.getPackageName();
        boolean opened = false;
        String target = "";
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Intent reqIntent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                reqIntent.setData(Uri.parse("package:" + pkg));
                if (act != null) {
                    act.startActivity(reqIntent);
                } else {
                    reqIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(reqIntent);
                }
                opened = true;
                target = "request_ignore_battery_optimizations";
            }
        } catch (Throwable ignored) {
        }
        if (!opened) {
            try {
                Intent listIntent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                listIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(listIntent);
                opened = true;
                target = "ignore_battery_optimization_settings";
            } catch (Throwable ignored) {
            }
        }
        if (!opened) {
            try {
                Intent detailsIntent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                detailsIntent.setData(Uri.parse("package:" + pkg));
                detailsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(detailsIntent);
                opened = true;
                target = "application_details_settings";
            } catch (Throwable t) {
                call.reject("배터리 설정 화면을 열지 못했습니다: " + t.getMessage());
                return;
            }
        }
        JSObject ret = new JSObject();
        ret.put("ok", opened);
        ret.put("target", target);
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        Context rawCtx = getContext();
        final Context appCtx = rawCtx != null
            ? (rawCtx.getApplicationContext() != null ? rawCtx.getApplicationContext() : rawCtx)
            : null;
        WeakReference<KoraOnDevicePlugin> curRef = sActivePlugin;
        if (curRef != null && curRef.get() == this) {
            sActivePlugin = null;
        }
        final List<NativeFileSaveSession> pendingSessions = new ArrayList<>(nativeFileSaveSessions.values());
        nativeFileSaveSessions.clear();
        final List<File> pendingModUploads = new ArrayList<>(ronaModuleZipUploadFiles.values());
        ronaModuleZipUploadFiles.clear();
        for (File tmp : pendingModUploads) {
            if (tmp != null && tmp.exists()) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        }
        if (!pendingSessions.isEmpty()) {
            FILE_SAVE_EXECUTOR.execute(() -> {
                for (NativeFileSaveSession s : pendingSessions) {
                    synchronized (s) {
                        abortNativeFileSaveSession(s, appCtx);
                    }
                }
            });
        }
        Activity act = getActivity();
        boolean preserveAcrossConfigChange = (act != null && !act.isFinishing());
        if (!preserveAcrossConfigChange) {
            final boolean keepMobileStandby = KoraKeepAliveService.isMobileNodeStandbyActive();
            if (!keepMobileStandby) {
                final RonaMobileNodeServer nodeSrv = mobileNodeServer;
                if (nodeSrv != null) {
                    try {
                        nodeSrv.stop();
                    } catch (Throwable ignored) {
                    }
                }
            }
            KoraKeepAliveService.setTaskActive(appCtx, "sd_generation", false);
            KoraKeepAliveService.setTaskActive(appCtx, "media_subtitle", false);
            KoraKeepAliveService.setTaskActive(appCtx, "llama_inference", false);
            KoraKeepAliveService.setTaskActive(appCtx, "js_image_generation", false);
            final Process proc = llamaProcess;
            Thread cleanupThread = new Thread(() -> {
                if (proc != null) {
                    try {
                        proc.destroyForcibly();
                    } catch (Throwable ignored) {
                    }
                }
                ensureAllLocalEnginesUnloadedInternal("handleOnDestroy", appCtx);
            }, "kora-destroy-cleanup");
            cleanupThread.setDaemon(true);
            cleanupThread.start();
        }
        super.handleOnDestroy();
    }
}
