package com.korastudio.app;

import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.fonts.Font;
import android.graphics.fonts.SystemFonts;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.provider.Settings;
import android.view.View;
import android.widget.Toast;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CharsetEncoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private volatile long rpgRegistryLastMod = -1L;
    private final Map<String, String> rpgRootPathById = new ConcurrentHashMap<>();
    private final Map<String, String> rpgEngineById = new ConcurrentHashMap<>();
    private final Map<String, File> rpgResolvedFileCache = new ConcurrentHashMap<>();
    private volatile long localeConfigLastMod = -1L;
    private volatile JSONObject cachedLocaleConfig = null;
    private volatile long currentApkUpdateTime = 0L;
    private volatile byte[] cachedSystemFontBytes = null;
    private volatile String cachedSystemFontMime = "font/ttf";
    private volatile byte[] cachedSystemBoldFontBytes = null;
    private volatile String cachedSystemBoldFontMime = "font/ttf";
    private volatile boolean systemFontResolved = false;
    private static final Object RENDER_CRASH_LOCK = new Object();
    private static volatile long lastRenderCrashRecreateAt = 0L;
    private static volatile int consecutiveRenderCrashCount = 0;
    private long lastNativeExitBackAt = 0L;
    private final Set<WebView> activeTempWebViews = Collections.newSetFromMap(new ConcurrentHashMap<>());

    private void destroyTempWebView(final WebView v) {
        if (v == null) return;
        activeTempWebViews.remove(v);
        try {
            v.stopLoading();
        } catch (Throwable ignored) {}
        try {
            v.destroy();
        } catch (Throwable ignored) {}
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        boolean purgedStaleWebOta = invalidateStaleWebOtaIfApkUpgraded();
        registerPlugin(KoraOnDevicePlugin.class);
        registerPlugin(KoraQwen3TtsPlugin.class);
        super.onCreate(savedInstanceState);

        // Edge-to-Edge inset handling paired with android:windowSoftInputMode="adjustResize":
        // Prevents Android's default adjustPan from double-shifting the WebView upward while
        // keeping status bar, cutout, navigation bar, and soft keyboard cleanly padded once.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().getDecorView().setBackgroundColor(Color.parseColor("#0E1014"));

        final View contentRoot = findViewById(android.R.id.content);
        if (contentRoot != null) {
            contentRoot.setBackgroundColor(Color.parseColor("#0E1014"));
            ViewCompat.setOnApplyWindowInsetsListener(contentRoot, (v, windowInsets) -> {
                Insets sysBars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                boolean imeVisible = windowInsets.isVisible(WindowInsetsCompat.Type.ime());
                // Modern Android Chromium WebView + adjustResize already resizes the WebView
                // viewport by Type.ime(). Applying ime.bottom here as well subtracts the
                // keyboard height twice and crushes the viewport to the top of the screen.
                v.setPadding(
                    sysBars.left,
                    sysBars.top,
                    sysBars.right,
                    imeVisible ? 0 : sysBars.bottom
                );
                // Consume systemBars & displayCutout so WebView does not apply a second
                // env(safe-area-inset-top) gap on top of contentRoot's native padding,
                // while preserving Type.ime() for adjustResize keyboard handling.
                return new WindowInsetsCompat.Builder(windowInsets)
                    .setInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                        Insets.NONE
                    )
                    .build();
            });
            ViewCompat.requestApplyInsets(contentRoot);
        }

        // Same-origin OTA asset interceptor for RisuAI (/risu/*) & Kora Web Core (/*) + storage hardening:
        Bridge bridge = getBridge();
        if (bridge != null) {
            WebView bridgeWebView = bridge.getWebView();
            if (bridgeWebView != null) {
                WebSettings ws = bridgeWebView.getSettings();
                if (ws != null) {
                    ws.setDomStorageEnabled(true);
                    ws.setDatabaseEnabled(true);
                    ws.setAllowFileAccess(true);
                    ws.setMediaPlaybackRequiresUserGesture(false);
                    ws.setSupportMultipleWindows(true);
                    ws.setJavaScriptCanOpenWindowsAutomatically(true);
                    ws.setStandardFontFamily("sans-serif");
                    ws.setSansSerifFontFamily("sans-serif");
                }
                if (purgedStaleWebOta) {
                    try {
                        bridgeWebView.clearCache(true);
                    } catch (Throwable ignored) {
                        // Ignore cache clear failure
                    }
                }
                bridgeWebView.post(() -> {
                    if (bridgeWebView.getParent() instanceof View) {
                        View webParent = (View) bridgeWebView.getParent();
                        ViewCompat.setOnApplyWindowInsetsListener(webParent, (v, insets) -> {
                            v.setPadding(0, 0, 0, 0);
                            return insets;
                        });
                    }
                });
                bridgeWebView.setWebChromeClient(new BridgeWebChromeClient(bridge) {
                    @Override
                    public boolean onShowFileChooser(
                        WebView webView,
                        ValueCallback<Uri[]> filePathCallback,
                        WebChromeClient.FileChooserParams fileChooserParams
                    ) {
                        try {
                            return super.onShowFileChooser(webView, filePathCallback, fileChooserParams);
                        } catch (Throwable ignored) {
                            if (filePathCallback != null) {
                                try {
                                    filePathCallback.onReceiveValue(null);
                                } catch (Throwable ignored2) {}
                            }
                            return false;
                        }
                    }

                    @Override
                    public boolean onCreateWindow(
                        WebView view,
                        boolean isDialog,
                        boolean isUserGesture,
                        Message resultMsg
                    ) {
                        if (resultMsg == null || !(resultMsg.obj instanceof WebView.WebViewTransport)) {
                            return false;
                        }
                        try {
                            final WebView tempWebView = new WebView(MainActivity.this);
                            activeTempWebViews.add(tempWebView);
                            tempWebView.setWebViewClient(new WebViewClient() {
                                @Override
                                public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                                    Uri u = req != null ? req.getUrl() : null;
                                    if (isExternalHttpUri(u)) {
                                        openExternalBrowserUri(u);
                                    }
                                    v.post(() -> destroyTempWebView(v));
                                    return true;
                                }

                                @Override
                                public void onPageStarted(WebView v, String url, android.graphics.Bitmap favicon) {
                                    if (url != null && !url.isEmpty() && !"about:blank".equalsIgnoreCase(url)) {
                                        Uri u = Uri.parse(url);
                                        if (isExternalHttpUri(u)) {
                                            openExternalBrowserUri(u);
                                            v.stopLoading();
                                            v.post(() -> destroyTempWebView(v));
                                        }
                                    }
                                }
                            });
                            tempWebView.postDelayed(() -> destroyTempWebView(tempWebView), 5000);
                            WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                            transport.setWebView(tempWebView);
                            resultMsg.sendToTarget();
                            return true;
                        } catch (Throwable ignored) {
                            return false;
                        }
                    }
                });
            }
            bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    Uri uri = request != null ? request.getUrl() : null;
                    if (isExternalHttpUri(uri) && (request.isForMainFrame() || request.hasGesture())) {
                        if (openExternalBrowserUri(uri)) {
                            return true;
                        }
                    }
                    return super.shouldOverrideUrlLoading(view, request);
                }

                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    WebResourceResponse sysFont = tryServeSystemFont(request);
                    if (sysFont != null) {
                        return sysFont;
                    }
                    WebResourceResponse rpgBridge = tryServeRpgBridgeScript(request);
                    if (rpgBridge != null) {
                        return rpgBridge;
                    }
                    WebResourceResponse rpgMaker = tryServeRpgMakerFile(request);
                    if (rpgMaker != null) {
                        return rpgMaker;
                    }
                    WebResourceResponse vaultMedia = KoraMediaVaultManager.tryServeWebViewMediaRequest(MainActivity.this, request);
                    if (vaultMedia != null) {
                        return vaultMedia;
                    }
                    WebResourceResponse risuOta = tryServeRisuOtaFile(request);
                    if (risuOta != null) {
                        return risuOta;
                    }
                    WebResourceResponse webOta = tryServeKoraWebOtaFile(request);
                    if (webOta != null) {
                        return webOta;
                    }
                    return super.shouldInterceptRequest(view, request);
                }

                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    long now = System.currentTimeMillis();
                    boolean shouldRecreate = false;
                    synchronized (RENDER_CRASH_LOCK) {
                        if (now - lastRenderCrashRecreateAt > 60_000L) {
                            consecutiveRenderCrashCount = 0;
                        }
                        if (!isFinishing() && !isDestroyed()
                            && (now - lastRenderCrashRecreateAt > 4000L)
                            && consecutiveRenderCrashCount < 3) {
                            lastRenderCrashRecreateAt = now;
                            consecutiveRenderCrashCount++;
                            shouldRecreate = true;
                        }
                    }
                    if (shouldRecreate) {
                        runOnUiThread(() -> {
                            if (!isFinishing() && !isDestroyed()) {
                                try {
                                    recreate();
                                } catch (Throwable ignored) {
                                }
                            }
                        });
                    }
                    return true;
                }
            });
        }

        // Intercept Android hardware / gesture back navigation:
        // Close open modals/drawers first, then navigate back through mini-app history to Home,
        // and require a second back press within 2 seconds at Home root before exiting.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                Bridge currentBridge = getBridge();
                WebView webView = currentBridge != null ? currentBridge.getWebView() : null;
                if (webView == null) {
                    handleNativeDoubleBackExit();
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){ try { return typeof window.__koraHandleBack === 'function' ? String(window.__koraHandleBack()) : 'unready'; } catch(e) { return 'error'; } })()",
                    result -> {
                        if ("\"handled\"".equals(result)) {
                            lastNativeExitBackAt = 0L;
                            return;
                        }
                        if ("\"exit\"".equals(result)) {
                            lastNativeExitBackAt = 0L;
                            finish();
                            return;
                        }
                        handleNativeDoubleBackExit();
                    }
                );
            }
        });
        ensureKeepAliveServiceStarted();
    }

    private void handleNativeDoubleBackExit() {
        long now = System.currentTimeMillis();
        if (lastNativeExitBackAt > 0L && (now - lastNativeExitBackAt) <= 2000L) {
            lastNativeExitBackAt = 0L;
            finish();
            return;
        }
        lastNativeExitBackAt = now;
        Toast.makeText(
            MainActivity.this,
            "뒤로 버튼을 한 번 더 누르면 앱이 종료됩니다",
            Toast.LENGTH_SHORT
        ).show();
    }

    private boolean isExternalHttpUri(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        if (!("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))) {
            return false;
        }
        String host = uri.getHost();
        if (host == null || host.isEmpty()) return false;
        return !("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host));
    }

    private boolean openExternalBrowserUri(Uri uri) {
        if (uri == null) return false;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
            return true;
        } catch (Throwable firstErr) {
            try {
                Intent fallback = new Intent(Intent.ACTION_VIEW, uri);
                fallback.addCategory(Intent.CATEGORY_BROWSABLE);
                Intent chooser = Intent.createChooser(fallback, "브라우저 선택");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(chooser);
                return true;
            } catch (Throwable ignored) {
                return false;
            }
        }
    }

    private void ensureKeepAliveServiceStarted() {
        if (!KoraKeepAliveService.hasActiveTasks()) {
            return;
        }
        try {
            startForegroundService(new Intent(this, KoraKeepAliveService.class));
        } catch (Throwable ignored) {
            // Foreground service start may be restricted in edge states
        }
    }

    private void flushWebViewAppDataNow() {
        try {
            CookieManager.getInstance().flush();
        } catch (Throwable ignored) {
            // Ignore
        }
        try {
            Bridge currentBridge = getBridge();
            WebView webView = currentBridge != null ? currentBridge.getWebView() : null;
            if (webView != null) {
                webView.evaluateJavascript(
                    "(function(){ try { if (window.__koraFlushAllState) window.__koraFlushAllState(); } catch(e) {} })()",
                    null
                );
            }
        } catch (Throwable ignored) {
            // Ignore
        }
    }

    private boolean webViewPausedForIdleBackground = false;

    @Override
    public void onResume() {
        super.onResume();
        ensureKeepAliveServiceStarted();
        // Re-check device system font in case user changed system font in Settings
        systemFontResolved = false;
        try {
            Bridge currentBridge = getBridge();
            WebView webView = currentBridge != null ? currentBridge.getWebView() : null;
            if (webView != null) {
                if (webViewPausedForIdleBackground) {
                    webView.onResume();
                    webViewPausedForIdleBackground = false;
                }
                webView.post(() -> webView.evaluateJavascript(
                    "(function(){ try { window.dispatchEvent(new Event('kora:native-resume')); } catch(e) {} })()",
                    null
                ));
            }
        } catch (Throwable ignored) {
            // Ignore
        }
    }

    private void dispatchNativePauseEvent() {
        try {
            Bridge currentBridge = getBridge();
            WebView webView = currentBridge != null ? currentBridge.getWebView() : null;
            if (webView != null) {
                webView.evaluateJavascript(
                    "(function(){ try { window.dispatchEvent(new Event('kora:native-pause')); } catch(e) {} })()",
                    null
                );
            }
        } catch (Throwable ignored) {
            // Ignore
        }
    }

    @Override
    public void onPause() {
        dispatchNativePauseEvent();
        flushWebViewAppDataNow();
        super.onPause();
    }

    @Override
    public void onStop() {
        dispatchNativePauseEvent();
        flushWebViewAppDataNow();
        super.onStop();
        if (!KoraKeepAliveService.hasRunningWorkload()) {
            try {
                Bridge currentBridge = getBridge();
                WebView bridgeWebView = currentBridge != null ? currentBridge.getWebView() : null;
                if (bridgeWebView != null && !webViewPausedForIdleBackground) {
                    bridgeWebView.onPause();
                    webViewPausedForIdleBackground = true;
                }
            } catch (Throwable ignored) {
                // Ignore
            }
        }
    }

    @Override
    public void onDestroy() {
        for (WebView v : new ArrayList<>(activeTempWebViews)) {
            destroyTempWebView(v);
        }
        if (isFinishing()) {
            try {
                KoraOnDevicePlugin.stopMobileNodeForAppExitStatic(getApplicationContext());
            } catch (Throwable ignored) {
                // Ignore
            }
            stopKoraQwen3TtsIfRegistered();
            KoraKeepAliveService.setMobileNodeStandby(getApplicationContext(), false, "", null);
            if (!KoraKeepAliveService.hasActiveImageGenerationTask()) {
                try {
                    stopService(new Intent(this, KoraKeepAliveService.class));
                } catch (Throwable ignored) {
                    // Ignore
                }
            }
            try {
                stopService(new Intent(this, KoraPcImeOverlayService.class));
            } catch (Throwable ignored) {
                // Ignore
            }
        }
        super.onDestroy();
    }

    private boolean invalidateStaleWebOtaIfApkUpgraded() {
        String currentStamp = "";
        try {
            PackageManager pm = getPackageManager();
            PackageInfo pkg = pm.getPackageInfo(getPackageName(), 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pkg.getLongVersionCode()
                : pkg.versionCode;
            currentApkUpdateTime = pkg.lastUpdateTime;
            currentStamp = versionCode + ":" + pkg.lastUpdateTime;
        } catch (Throwable ignored) {
            return false;
        }

        File otaRoot = new File(getFilesDir(), "kora_web_ota");
        if (!otaRoot.exists()) {
            return false;
        }

        File stampFile = new File(otaRoot, ".apk_stamp");
        String storedStamp = "";
        if (stampFile.isFile()) {
            try (FileInputStream fis = new FileInputStream(stampFile);
                 ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[256];
                int n;
                while ((n = fis.read(buf)) != -1) {
                    baos.write(buf, 0, n);
                }
                storedStamp = new String(baos.toByteArray(), StandardCharsets.UTF_8).trim();
            } catch (Throwable ignored) {
                storedStamp = "";
            }
        }

        // If no stamp exists (pre-fix OTA) or APK was upgraded/reinstalled since OTA was applied,
        // quarantine the stale Web OTA folder in O(1) via renameTo and delete asynchronously so onCreate stays instant.
        if (!currentStamp.isEmpty() && !currentStamp.equals(storedStamp)) {
            final File quarantined = new File(getFilesDir(), "kora_web_ota_stale_" + System.currentTimeMillis());
            if (otaRoot.renameTo(quarantined)) {
                Thread cleaner = new Thread(() -> deleteRecursiveQuietly(quarantined), "kora-ota-cleanup");
                cleaner.setDaemon(true);
                cleaner.start();
            } else {
                deleteRecursiveQuietly(otaRoot);
            }
            return true;
        }
        return false;
    }

    private void deleteRecursiveQuietly(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursiveQuietly(child);
                }
            }
        }
        try {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        } catch (Throwable ignored) {
            // Ignore
        }
    }

    private static byte[] readAllBytesLimited(InputStream is, int maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int total = 0;
        int n;
        while ((n = is.read(buf)) != -1) {
            total += n;
            if (total > maxBytes) return null;
            out.write(buf, 0, n);
        }
        return total > 0 ? out.toByteArray() : null;
    }

    private File findFontFileInDir(File dir) {
        if (dir == null || !dir.isDirectory()) return null;
        File[] files = dir.listFiles();
        if (files == null) return null;
        File fallback = null;
        for (File f : files) {
            if (!f.isFile() || !f.canRead()) continue;
            String lower = f.getName().toLowerCase(Locale.ROOT);
            if (!lower.endsWith(".ttf") && !lower.endsWith(".otf")) continue;
            if (lower.contains("regular") || (!lower.contains("bold") && !lower.contains("italic"))) {
                return f;
            }
            if (fallback == null) fallback = f;
        }
        return fallback;
    }

    private static String extractFontFamilyStem(String fileName) {
        if (fileName == null) return "";
        String lower = fileName.toLowerCase(Locale.ROOT);
        int dot = lower.lastIndexOf('.');
        if (dot > 0) lower = lower.substring(0, dot);
        int dash = lower.indexOf('-');
        if (dash > 0) lower = lower.substring(0, dash);
        int under = lower.indexOf('_');
        if (under > 0) lower = lower.substring(0, under);
        return lower.replace("regular", "").replace("normal", "").replace("400", "").trim();
    }

    private File findBoldFontFileInDir(File dir, String regularFileName) {
        if (dir == null || !dir.isDirectory()) return null;
        File[] files = dir.listFiles();
        if (files == null) return null;
        String regLower = regularFileName != null ? regularFileName.toLowerCase(Locale.ROOT) : "";
        String stem = extractFontFamilyStem(regularFileName);
        File best = null;
        int bestScore = -1;
        for (File f : files) {
            if (!f.isFile() || !f.canRead() || f.length() < 1024L) continue;
            String lower = f.getName().toLowerCase(Locale.ROOT);
            if (lower.equals(regLower)) continue;
            if (!lower.endsWith(".ttf") && !lower.endsWith(".otf")) continue;
            if (lower.contains("italic") || lower.contains("oblique")) continue;
            boolean isBoldName = lower.contains("bold") || lower.contains("-700") || lower.contains("_700")
                || lower.contains("-600") || lower.contains("_600") || lower.contains("semibold");
            if (!isBoldName) continue;
            if (!stem.isEmpty() && !lower.contains(stem)) continue;
            int score = lower.contains("-bold") || lower.contains("_bold") || lower.contains("700") ? 100
                : (lower.contains("semibold") || lower.contains("600") ? 80 : 60);
            if (score > bestScore) {
                bestScore = score;
                best = f;
            }
        }
        return best;
    }

    private void tryLoadCompanionBoldFontFile(File regularFile) {
        if (regularFile == null) return;
        File dir = regularFile.isDirectory() ? regularFile : regularFile.getParentFile();
        String regName = regularFile.isDirectory() ? null : regularFile.getName();
        File boldFile = findBoldFontFileInDir(dir, regName);
        if (boldFile == null || !boldFile.isFile() || !boldFile.canRead()) return;
        try (InputStream is = new FileInputStream(boldFile)) {
            byte[] data = readAllBytesLimited(is, 256 * 1024 * 1024);
            if (data != null && data.length > 1024) {
                cachedSystemBoldFontBytes = data;
                cachedSystemBoldFontMime = boldFile.getName().toLowerCase(Locale.ROOT).endsWith(".otf")
                    ? "font/otf"
                    : "font/ttf";
            }
        } catch (Throwable ignored) {
            // Optional bold companion font
        }
    }

    private byte[] readFontBytesFromFile(File f) {
        if (f == null) return null;
        if (f.isDirectory()) {
            f = findFontFileInDir(f);
        }
        if (f == null || !f.isFile() || !f.canRead()) return null;
        try (InputStream is = new FileInputStream(f)) {
            byte[] data = readAllBytesLimited(is, 256 * 1024 * 1024);
            if (data != null && data.length > 1024) {
                cachedSystemFontMime = f.getName().toLowerCase(Locale.ROOT).endsWith(".otf")
                    ? "font/otf"
                    : "font/ttf";
                return data;
            }
        } catch (Throwable ignored) {
            // Unreadable or out-of-limits font
        }
        return null;
    }

    private byte[] readFontFromFlipFontPackage(String pkgOrName) {
        if (pkgOrName == null || pkgOrName.trim().isEmpty()) return null;
        String clean = pkgOrName.trim();
        if ("default".equalsIgnoreCase(clean)) return null;
        try {
            PackageManager pm = getPackageManager();
            List<String> candidatePkgs = new ArrayList<>();
            if (clean.contains(".")) {
                candidatePkgs.add(clean);
            } else {
                candidatePkgs.add("com.monotype.android.font." + clean.toLowerCase(Locale.ROOT));
            }
            try {
                List<ApplicationInfo> apps = pm.getInstalledApplications(0);
                String cleanLower = clean.toLowerCase(Locale.ROOT);
                for (ApplicationInfo app : apps) {
                    if (app == null || app.packageName == null) continue;
                    if (!app.packageName.startsWith("com.monotype.android.font.")) continue;
                    String pkgLower = app.packageName.toLowerCase(Locale.ROOT);
                    String labelLower = "";
                    try {
                        CharSequence lbl = pm.getApplicationLabel(app);
                        if (lbl != null) labelLower = lbl.toString().toLowerCase(Locale.ROOT);
                    } catch (Throwable ignored) {}
                    if (pkgLower.equals(cleanLower)
                            || pkgLower.endsWith("." + cleanLower)
                            || labelLower.equals(cleanLower)
                            || (!cleanLower.isEmpty() && (pkgLower.contains(cleanLower) || labelLower.contains(cleanLower)))) {
                        if (!candidatePkgs.contains(app.packageName)) {
                            candidatePkgs.add(app.packageName);
                        }
                    }
                }
            } catch (Throwable ignored) {
                // Package visibility may be limited on Android 11+
            }
            for (String pkg : candidatePkgs) {
                try {
                    AssetManager am = pm.getResourcesForApplication(pkg).getAssets();
                    String[] fontAssets = am.list("fonts");
                    if (fontAssets != null) {
                        byte[] regularData = null;
                        String regularMime = "font/ttf";
                        for (String name : fontAssets) {
                            String lower = name.toLowerCase(Locale.ROOT);
                            if (!lower.endsWith(".ttf") && !lower.endsWith(".otf")) continue;
                            boolean isItalic = lower.contains("italic") || lower.contains("oblique");
                            boolean isBold = lower.contains("bold") || lower.contains("700") || lower.contains("600");
                            try (InputStream is = am.open("fonts/" + name)) {
                                byte[] data = readAllBytesLimited(is, 256 * 1024 * 1024);
                                if (data == null || data.length <= 1024) continue;
                                String mime = lower.endsWith(".otf") ? "font/otf" : "font/ttf";
                                if (isBold && !isItalic) {
                                    if (cachedSystemBoldFontBytes == null) {
                                        cachedSystemBoldFontBytes = data;
                                        cachedSystemBoldFontMime = mime;
                                    }
                                } else if (!isItalic && regularData == null) {
                                    regularData = data;
                                    regularMime = mime;
                                } else if (regularData == null) {
                                    regularData = data;
                                    regularMime = mime;
                                }
                            }
                        }
                        if (regularData != null) {
                            cachedSystemFontMime = regularMime;
                            return regularData;
                        }
                    }
                } catch (Throwable ignored) {
                    // Try next package
                }
            }
        } catch (Throwable ignored) {
            // Ignore
        }
        return null;
    }

    private synchronized void ensureSystemFontResolved() {
        if (systemFontResolved) return;
        systemFontResolved = true;
        cachedSystemFontBytes = null;
        cachedSystemFontMime = "font/ttf";
        cachedSystemBoldFontBytes = null;
        cachedSystemBoldFontMime = "font/ttf";

        // 0. Samsung One UI FlipFont active pointer (/data/app_fonts/0/sans.loc -> "<path>#<name>")
        try {
            File sansLoc = new File("/data/app_fonts/0/sans.loc");
            if (sansLoc.isFile() && sansLoc.canRead()) {
                try (InputStream is = new FileInputStream(sansLoc)) {
                    byte[] raw = readAllBytesLimited(is, 4096);
                    if (raw != null && raw.length > 0) {
                        String line = new String(raw, StandardCharsets.UTF_8).trim();
                        int hashIdx = line.indexOf('#');
                        String targetPath = (hashIdx >= 0 ? line.substring(0, hashIdx) : line).trim();
                        if (!targetPath.isEmpty() && !"default".equalsIgnoreCase(targetPath)) {
                            File targetFile = new File(targetPath);
                            byte[] locFont = readFontBytesFromFile(targetFile);
                            if (locFont != null) {
                                cachedSystemFontBytes = locFont;
                                tryLoadCompanionBoldFontFile(targetFile);
                                return;
                            }
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
            // SELinux usually denies /data/app_fonts on stock non-root builds
        }

        // 1. Samsung One UI / Galaxy custom FlipFont via Typeface reflection
        String[] reflectMethods = new String[] { "getFontPathFlipFont", "semGetFontPathFlipFont" };
        for (String mName : reflectMethods) {
            try {
                Method m = Typeface.class.getMethod(mName, android.content.Context.class, int.class);
                for (int style : new int[] { 1, 0 }) {
                    Object res = m.invoke(null, getApplicationContext(), style);
                    if (res instanceof String) {
                        String path = ((String) res).trim();
                        if (!path.isEmpty() && !"default".equalsIgnoreCase(path)) {
                            File targetFile = new File(path);
                            byte[] fData = readFontBytesFromFile(targetFile);
                            if (fData != null) {
                                cachedSystemFontBytes = fData;
                                tryLoadCompanionBoldFontFile(targetFile);
                                return;
                            }
                        }
                    }
                }
            } catch (Throwable ignored) {
                // Non-Samsung device or hidden API restricted
            }
        }

        // 2. Samsung Settings FlipFont package / name lookup
        try {
            String[] settingKeys = new String[] { "flip_font_style", "Font_Type", "font_style" };
            for (String key : settingKeys) {
                String val = null;
                try {
                    val = Settings.Global.getString(getContentResolver(), key);
                } catch (Throwable ignored) {}
                if (val == null || val.trim().isEmpty()) {
                    try {
                        val = Settings.System.getString(getContentResolver(), key);
                    } catch (Throwable ignored) {}
                }
                if (val != null && !val.trim().isEmpty() && !"default".equalsIgnoreCase(val.trim())) {
                    byte[] pkgFont = readFontFromFlipFontPackage(val);
                    if (pkgFont != null) {
                        cachedSystemFontBytes = pkgFont;
                        return;
                    }
                }
            }
        } catch (Throwable ignored) {
            // Ignore
        }

        // 3. Android 10+ (API 29+) SystemFonts: prefer Korean-capable OEM UI font (skip tiny Latin-only stubs)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                Set<Font> availFonts = SystemFonts.getAvailableFonts();
                File bestKoreanOem = null;
                int bestKoreanScore = -1;
                File bestLargeOem = null;
                int bestLargeScore = -1;

                for (Font font : availFonts) {
                    if (font == null) continue;
                    File f = font.getFile();
                    if (f == null || !f.isFile() || !f.canRead()) continue;
                    String nameLower = f.getName().toLowerCase(Locale.ROOT);
                    if (!nameLower.endsWith(".ttf") && !nameLower.endsWith(".otf")) continue;
                    // Prefer regular upright weight
                    int weight = font.getStyle().getWeight();
                    if (weight != 400 || font.getStyle().getSlant() != android.graphics.fonts.FontStyle.FONT_SLANT_UPRIGHT) {
                        continue;
                    }
                    long fLen = f.length();
                    boolean isKoreanCapable = nameLower.contains("kr")
                        || nameLower.contains("korean")
                        || nameLower.contains("cjk")
                        || nameLower.contains("hangul")
                        || nameLower.contains("sec")
                        || fLen >= 800_000L;
                    int score = 0;
                    if (nameLower.contains("oneuisans") && nameLower.contains("kr")) score = 100;
                    else if (nameLower.contains("samsungone") && nameLower.contains("korean")) score = 95;
                    else if (nameLower.contains("secroboto") || nameLower.contains("secsans")) score = 90;
                    else if (nameLower.contains("oneuisansappvf")) score = 85;
                    else if (nameLower.contains("oneuisans")) score = 80;
                    else if (nameLower.contains("samsungone")) score = 75;
                    else if (nameLower.contains("misans")) score = 70;
                    else if (nameLower.contains("googlesans")) score = 65;
                    else if (nameLower.contains("notosanskorean") || nameLower.contains("notosanscjk")) score = 60;

                    if (score <= 0) continue;
                    if (isKoreanCapable && fLen >= 150_000L) {
                        if (score > bestKoreanScore) {
                            bestKoreanScore = score;
                            bestKoreanOem = f;
                        }
                    } else if (fLen >= 150_000L && score > bestLargeScore) {
                        bestLargeScore = score;
                        bestLargeOem = f;
                    }
                }
                File picked = bestKoreanOem != null ? bestKoreanOem : bestLargeOem;
                if (picked != null) {
                    byte[] sysData = readFontBytesFromFile(picked);
                    if (sysData != null) {
                        cachedSystemFontBytes = sysData;
                        String pickedStem = extractFontFamilyStem(picked.getName());
                        File bestBold = null;
                        int bestBoldScore = -1;
                        for (Font bFont : availFonts) {
                            if (bFont == null) continue;
                            File bf = bFont.getFile();
                            if (bf == null || !bf.isFile() || !bf.canRead() || bf.equals(picked)) continue;
                            if (bf.length() < 150_000L) continue;
                            int bw = bFont.getStyle().getWeight();
                            if (bw < 600 || bFont.getStyle().getSlant() != android.graphics.fonts.FontStyle.FONT_SLANT_UPRIGHT) {
                                continue;
                            }
                            String bLower = bf.getName().toLowerCase(Locale.ROOT);
                            if (!bLower.endsWith(".ttf") && !bLower.endsWith(".otf")) continue;
                            if (!pickedStem.isEmpty() && !bLower.contains(pickedStem)) continue;
                            int bScore = bw == 700 ? 100 : (bw == 600 ? 80 : 60);
                            if (bScore > bestBoldScore) {
                                bestBoldScore = bScore;
                                bestBold = bf;
                            }
                        }
                        if (bestBold != null) {
                            try (InputStream bis = new FileInputStream(bestBold)) {
                                byte[] bData = readAllBytesLimited(bis, 256 * 1024 * 1024);
                                if (bData != null && bData.length > 1024) {
                                    cachedSystemBoldFontBytes = bData;
                                    cachedSystemBoldFontMime = bestBold.getName().toLowerCase(Locale.ROOT).endsWith(".otf")
                                        ? "font/otf"
                                        : "font/ttf";
                                }
                            } catch (Throwable ignored) {}
                        } else {
                            tryLoadCompanionBoldFontFile(picked);
                        }
                        return;
                    }
                }
            } catch (Throwable ignored) {
                // Fall back to static OEM font file list
            }
        }

        // 4. Device OEM UI sans-serif font files (Korean-capable OEM fonts prioritized)
        String[] oemFontCandidates = new String[] {
            "/system/fonts/OneUISansKR-Regular.ttf",
            "/system/fonts/SamsungOneKorean-400.ttf",
            "/system/fonts/SamsungOneUIVF.ttf",
            "/system/fonts/OneUISansAPPVF.ttf",
            "/system/fonts/OneUISansVF.ttf",
            "/system/fonts/OneUISans-Regular.ttf",
            "/system/fonts/SamsungOne-400.ttf",
            "/system/fonts/SamsungOneUI-Regular.ttf",
            "/system/fonts/SamsungSans-Regular.ttf",
            "/system/fonts/MiSansVF.ttf",
            "/system/fonts/GoogleSans-Regular.ttf",
            "/system/fonts/GoogleSansText-Regular.ttf"
        };
        for (String p : oemFontCandidates) {
            File f = new File(p);
            if (!f.isFile() || !f.canRead() || f.length() < 150_000L) continue;
            byte[] fData = readFontBytesFromFile(f);
            if (fData != null) {
                cachedSystemFontBytes = fData;
                tryLoadCompanionBoldFontFile(f);
                return;
            }
        }
    }

    private static boolean isAllowedLocalHost(Uri uri) {
        if (uri == null || uri.getPort() != -1) return false;
        String host = uri.getHost();
        return "localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host);
    }

    private WebResourceResponse tryServeRpgBridgeScript(WebResourceRequest request) {
        if (request == null) return null;
        Uri uri = request.getUrl();
        if (!isAllowedLocalHost(uri)) return null;
        String path = uri.getPath();
        if (!"/kora-rpgmaker-bridge.js".equals(path)) return null;

        try {
            InputStream stream = null;
            File otaBridge = new File(new File(getFilesDir(), "kora_web_ota"), "kora-rpgmaker-bridge.js");
            if (otaBridge.isFile()) {
                stream = new FileInputStream(otaBridge);
            } else if ("127.0.0.1".equals(uri.getHost())) {
                stream = getAssets().open("public/kora-rpgmaker-bridge.js");
            }
            if (stream == null) return null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store, no-cache, must-revalidate");
            return new WebResourceResponse(
                "application/javascript",
                "UTF-8",
                200,
                "OK",
                headers,
                stream
            );
        } catch (IOException ignored) {
            return null;
        }
    }

    private WebResourceResponse tryServeSystemFont(WebResourceRequest request) {
        if (request == null) return null;
        Uri uri = request.getUrl();
        if (!isAllowedLocalHost(uri)) return null;
        String path = uri.getPath();
        boolean isRegular = "/_kora_system_font".equals(path);
        boolean isBold = "/_kora_system_font_bold".equals(path);
        if (!isRegular && !isBold) return null;

        ensureSystemFontResolved();
        Map<String, String> headers = new HashMap<>();
        String scheme = uri.getScheme() != null ? uri.getScheme() : "http";
        headers.put("Access-Control-Allow-Origin", scheme + "://" + uri.getHost());
        headers.put("Cache-Control", "no-cache");
        byte[] targetBytes = isBold ? cachedSystemBoldFontBytes : cachedSystemFontBytes;
        String targetMime = isBold ? cachedSystemBoldFontMime : cachedSystemFontMime;
        if (targetBytes != null && targetBytes.length > 0) {
            return new WebResourceResponse(
                targetMime,
                null,
                200,
                "OK",
                headers,
                new ByteArrayInputStream(targetBytes)
            );
        }
        return new WebResourceResponse(
            "text/plain",
            "UTF-8",
            404,
            "Not Found",
            headers,
            new ByteArrayInputStream(new byte[0])
        );
    }

    private WebResourceResponse tryServeKoraWebOtaFile(WebResourceRequest request) {
        if (request == null) return null;
        Uri uri = request.getUrl();
        if (uri == null) return null;
        if (uri.getPort() != -1) return null;
        String host = uri.getHost();
        if (!"localhost".equalsIgnoreCase(host)) return null;

        String path = uri.getPath();
        if (path == null) return null;
        // RisuAI (/risu/*) and RPG Maker MV/MZ games (/rpgmaker/*) have dedicated interceptors
        if (path.equals("/risu") || path.startsWith("/risu/") || path.equals("/rpgmaker") || path.startsWith("/rpgmaker/")) {
            return null;
        }
        // Capacitor internal bridge endpoints must pass through untouched
        if (path.startsWith("/_capacitor_")) {
            return null;
        }

        File otaRoot = new File(getFilesDir(), "kora_web_ota");
        File otaIndex = new File(otaRoot, "index.html");
        if (!otaRoot.isDirectory() || !otaIndex.isFile()) {
            return null;
        }

        String relPath = (path.isEmpty() || path.equals("/"))
            ? "index.html"
            : path.startsWith("/") ? path.substring(1) : path;
        if (relPath.endsWith("/")) {
            relPath = relPath + "index.html";
        }

        try {
            File canonicalRoot = otaRoot.getCanonicalFile();
            File target = new File(canonicalRoot, relPath).getCanonicalFile();
            String rootPrefix = canonicalRoot.getPath() + File.separator;
            if (!target.getPath().startsWith(rootPrefix) && !target.equals(canonicalRoot)) {
                return null;
            }
            if (!target.isFile()) {
                return null;
            }

            String mime = guessMimeType(target.getName());
            String encoding = isTextMime(mime) ? "UTF-8" : null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store, no-cache, must-revalidate");
            return new WebResourceResponse(
                mime,
                encoding,
                200,
                "OK",
                headers,
                new FileInputStream(target)
            );
        } catch (IOException ignored) {
            return null;
        }
    }

    private WebResourceResponse tryServeRisuOtaFile(WebResourceRequest request) {
        if (request == null) return null;
        Uri uri = request.getUrl();
        if (uri == null) return null;
        if (uri.getPort() != -1) return null;
        String host = uri.getHost();
        if (!"localhost".equalsIgnoreCase(host)) return null;

        String path = uri.getPath();
        if (path == null || (!path.equals("/risu") && !path.startsWith("/risu/"))) {
            return null;
        }

        if ("/risu/kora-risu-bridge.js".equals(path)) {
            File webOtaBridge = new File(new File(getFilesDir(), "kora_web_ota"), "kora-risu-bridge.js");
            if (webOtaBridge.isFile()) {
                try {
                    Map<String, String> headers = new HashMap<>();
                    headers.put("Cache-Control", "no-store, no-cache, must-revalidate");
                    return new WebResourceResponse(
                        "application/javascript",
                        "UTF-8",
                        200,
                        "OK",
                        headers,
                        new FileInputStream(webOtaBridge)
                    );
                } catch (IOException ignored) {
                    // Fall back to packaged public/kora-risu-bridge.js asset below
                }
            }
            try {
                Map<String, String> headers = new HashMap<>();
                headers.put("Cache-Control", "no-store, no-cache, must-revalidate");
                return new WebResourceResponse(
                    "application/javascript",
                    "UTF-8",
                    200,
                    "OK",
                    headers,
                    getAssets().open("public/kora-risu-bridge.js")
                );
            } catch (IOException ignored) {
                return null;
            }
        }

        File otaRoot = new File(getFilesDir(), "risu_ota");
        File otaIndex = new File(otaRoot, "index.html");
        if (!otaRoot.isDirectory() || !otaIndex.isFile()) {
            return null;
        }

        String relPath = path.equals("/risu") || path.equals("/risu/")
            ? "index.html"
            : path.substring("/risu/".length());
        if (relPath.endsWith("/")) {
            relPath = relPath + "index.html";
        }
        if ("kora-risu-bridge.js".equals(relPath)) {
            return null;
        }

        try {
            File canonicalRoot = otaRoot.getCanonicalFile();
            File target = new File(canonicalRoot, relPath).getCanonicalFile();
            String rootPrefix = canonicalRoot.getPath() + File.separator;
            if (!target.getPath().startsWith(rootPrefix) && !target.equals(canonicalRoot)) {
                return null;
            }
            if (!target.isFile()) {
                return null;
            }

            String mime = guessMimeType(target.getName());
            String encoding = isTextMime(mime) ? "UTF-8" : null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            return new WebResourceResponse(
                mime,
                encoding,
                200,
                "OK",
                headers,
                new FileInputStream(target)
            );
        } catch (IOException ignored) {
            return null;
        }
    }

    private synchronized void refreshRpgMakerRegistryIfNeeded() {
        File regFile = new File(getFilesDir(), "rpgmaker_registry.json");
        long lastMod = regFile.isFile() ? regFile.lastModified() : 0L;
        if (lastMod == rpgRegistryLastMod) {
            return;
        }
        rpgRegistryLastMod = lastMod;
        rpgRootPathById.clear();
        rpgEngineById.clear();
        rpgResolvedFileCache.clear();
        if (!regFile.isFile()) return;
        try (InputStream in = new FileInputStream(regFile)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            JSONArray arr = new JSONArray(out.toString("UTF-8"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "").trim();
                String rootPath = item.optString("rootPath", "").trim();
                String eng = item.optString("engine", "MV").trim();
                if (!id.isEmpty() && !rootPath.isEmpty()) {
                    rpgRootPathById.put(id, rootPath);
                    rpgEngineById.put(id, eng.isEmpty() ? "MV" : eng);
                }
            }
        } catch (Exception ignored) {
            // Keep partial map safely
        }
    }

    private File resolveRpgMakerGameRoot(String gameId) {
        if (gameId == null || gameId.isEmpty() || gameId.contains("..") || gameId.contains("/")) {
            return null;
        }
        refreshRpgMakerRegistryIfNeeded();
        String registered = rpgRootPathById.get(gameId);
        if (registered != null && !registered.isEmpty()) {
            File f = new File(registered);
            if (f.isDirectory()) return f;
        }
        File extFiles = getExternalFilesDir(null);
        File baseExt = extFiles != null ? extFiles : getFilesDir();
        File vaultGameDir = new File(
            new File(new File(baseExt, RonaVaultContract.KORA_VAULT_DIR), RonaVaultContract.KORA_VAULT_GAMES_SUBDIR),
            gameId
        );
        File legacyVaultGameDir = new File(
            new File(new File(baseExt, RonaVaultContract.LEGACY_KORA_VAULT_DIR), RonaVaultContract.KORA_VAULT_GAMES_SUBDIR),
            gameId
        );
        File[] managedCandidates = new File[] {
            vaultGameDir,
            legacyVaultGameDir,
            new File(new File(getFilesDir(), ".rpgmaker_games"), gameId),
            new File(new File(getFilesDir(), "rpgmaker_games"), gameId)
        };
        for (File managed : managedCandidates) {
            if (managed.isDirectory()) {
                File wwwDir = new File(managed, "www");
                if (new File(wwwDir, "index.html").isFile() && !new File(managed, "index.html").isFile()) {
                    return wwwDir;
                }
                return managed;
            }
        }
        return null;
    }

    private File resolveFileCaseInsensitive(File canonicalRoot, String relPath) {
        if (relPath == null || relPath.isEmpty()) return null;
        String cleanRel = relPath.replace('\\', '/');
        while (cleanRel.startsWith("/")) cleanRel = cleanRel.substring(1);
        String cacheKey = canonicalRoot.getPath() + "::" + cleanRel.toLowerCase(Locale.ROOT);
        File cached = rpgResolvedFileCache.get(cacheKey);
        if (cached != null && cached.isFile()) {
            return cached;
        }
        File direct = new File(canonicalRoot, cleanRel);
        if (direct.isFile()) {
            if (rpgResolvedFileCache.size() > 4000) rpgResolvedFileCache.clear();
            rpgResolvedFileCache.put(cacheKey, direct);
            return direct;
        }
        File found = walkSegmentsIgnoreCase(canonicalRoot, cleanRel);
        if (found == null && cleanRel.contains("%")) {
            // Fallback for RPG Maker MV/MZ plugins that double-encode non-ASCII paths (e.g. %25E3%25...)
            try {
                String decodedOnce = Uri.decode(cleanRel);
                if (decodedOnce != null && !decodedOnce.equals(cleanRel)) {
                    found = walkSegmentsIgnoreCase(canonicalRoot, decodedOnce);
                }
            } catch (Exception ignored) {
                // ignore malformed percent sequence
            }
        }
        if (found != null && found.isFile()) {
            if (rpgResolvedFileCache.size() > 4000) rpgResolvedFileCache.clear();
            rpgResolvedFileCache.put(cacheKey, found);
            return found;
        }
        return null;
    }

    private static volatile List<Charset> cachedMojibakeSourceCharsets = null;
    private static volatile List<Charset> cachedMojibakeWrongCharsets = null;

    private static List<Charset> getMojibakeSourceCharsets() {
        if (cachedMojibakeSourceCharsets != null) return cachedMojibakeSourceCharsets;
        List<Charset> list = new ArrayList<>();
        for (String name : new String[] { "MS932", "Shift_JIS", "GBK", "Big5", "x-windows-949", "EUC-KR" }) {
            try {
                Charset cs = Charset.forName(name);
                if (!list.contains(cs)) list.add(cs);
            } catch (Exception ignored) {}
        }
        cachedMojibakeSourceCharsets = list;
        return list;
    }

    private static List<Charset> getMojibakeWrongCharsets() {
        if (cachedMojibakeWrongCharsets != null) return cachedMojibakeWrongCharsets;
        List<Charset> list = new ArrayList<>();
        for (String name : new String[] { "x-windows-949", "EUC-KR", "IBM437", "windows-1252", "ISO-8859-1", "UTF-8", "GBK" }) {
            try {
                Charset cs = Charset.forName(name);
                if (!list.contains(cs)) list.add(cs);
            } catch (Exception ignored) {}
        }
        cachedMojibakeWrongCharsets = list;
        return list;
    }

    private static boolean hasNonAscii(String s) {
        if (s == null) return false;
        for (int i = 0; i < s.length(); i++) {
            if (s.charAt(i) >= 0x80) return true;
        }
        return false;
    }

    private static byte[] encodeStrictOrNull(String text, Charset cs) {
        try {
            CharsetEncoder enc = cs.newEncoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
            ByteBuffer bb = enc.encode(CharBuffer.wrap(text));
            byte[] out = new byte[bb.remaining()];
            bb.get(out);
            return out;
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String sanitizeWinFilenameChars(String s) {
        StringBuilder sb = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\' || c == '/' || c == ':' || c == '*' || c == '?' || c == '"' || c == '<' || c == '>' || c == '|') {
                sb.append('_');
            } else {
                sb.append(c);
            }
        }
        return sb.toString();
    }

    private static String getLowerExt(String name) {
        if (name == null) return "";
        int dot = name.lastIndexOf('.');
        return dot >= 0 ? name.substring(dot).toLowerCase(Locale.ROOT) : "";
    }

    private File findMatchingChild(File dir, String seg, boolean dirsOnly) {
        if (dir == null || seg == null || seg.isEmpty()) return null;
        File exact = new File(dir, seg);
        if (exact.exists() && (!dirsOnly || exact.isDirectory())) {
            return exact;
        }
        File[] children = dir.listFiles();
        if (children == null || children.length == 0) return null;

        String segNfc = Normalizer.normalize(seg, Normalizer.Form.NFC);
        String segNfkc = Normalizer.normalize(seg, Normalizer.Form.NFKC);

        // Pass 1: Fast case-insensitive / Unicode NFC & NFKC (handles macOS NFD & half-width Kana)
        for (File child : children) {
            if (dirsOnly && !child.isDirectory()) continue;
            String childName = child.getName();
            if (childName.equalsIgnoreCase(seg)) return child;
            if (Normalizer.normalize(childName, Normalizer.Form.NFC).equalsIgnoreCase(segNfc)) return child;
            if (Normalizer.normalize(childName, Normalizer.Form.NFKC).equalsIgnoreCase(segNfkc)) return child;
        }

        // Pass 2: Transparent ZIP mojibake resolution for Japanese/CJK filenames extracted with wrong charset
        // (e.g. Shift-JIS/MS932 filenames decoded as MS949/EUC-KR, CP437, Windows-1252, Latin-1, or UTF-8 U+FFFD)
        if (!hasNonAscii(seg)) return null;

        String segExt = dirsOnly ? "" : getLowerExt(seg);
        Set<String> mojibakeCandidates = new HashSet<>();
        List<Charset> srcCharsets = getMojibakeSourceCharsets();
        List<Charset> wrongCharsets = getMojibakeWrongCharsets();

        for (Charset srcCs : srcCharsets) {
            byte[] encoded = encodeStrictOrNull(segNfc, srcCs);
            if (encoded == null) continue;
            for (Charset wrongCs : wrongCharsets) {
                if (wrongCs.equals(srcCs)) continue;
                try {
                    String garbled = new String(encoded, wrongCs);
                    mojibakeCandidates.add(garbled.toLowerCase(Locale.ROOT));
                    mojibakeCandidates.add(Normalizer.normalize(garbled, Normalizer.Form.NFC).toLowerCase(Locale.ROOT));
                    String sanitized = sanitizeWinFilenameChars(garbled);
                    mojibakeCandidates.add(sanitized.toLowerCase(Locale.ROOT));
                    if (garbled.indexOf('\uFFFD') >= 0) {
                        mojibakeCandidates.add(sanitized.replace('\uFFFD', '_').toLowerCase(Locale.ROOT));
                        mojibakeCandidates.add(garbled.replace('\uFFFD', '?').toLowerCase(Locale.ROOT));
                    }
                } catch (Exception ignored) {}
            }
        }

        if (!mojibakeCandidates.isEmpty()) {
            for (File child : children) {
                if (dirsOnly && !child.isDirectory()) continue;
                String childName = child.getName();
                if (!dirsOnly && !segExt.isEmpty() && !getLowerExt(childName).equals(segExt)) continue;
                if (mojibakeCandidates.contains(childName.toLowerCase(Locale.ROOT))) return child;
                String childNfcLower = Normalizer.normalize(childName, Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
                if (mojibakeCandidates.contains(childNfcLower)) return child;
            }
        }

        // Pass 3: Reverse mojibake check (re-encode disk name with wrong extractor charset -> decode as MS932/GBK/Big5)
        for (File child : children) {
            if (dirsOnly && !child.isDirectory()) continue;
            String childName = child.getName();
            if (!dirsOnly && !segExt.isEmpty() && !getLowerExt(childName).equals(segExt)) continue;
            if (!hasNonAscii(childName)) continue;
            for (Charset wrongCs : wrongCharsets) {
                if (StandardCharsets.UTF_8.equals(wrongCs)) continue;
                byte[] diskRaw = encodeStrictOrNull(childName, wrongCs);
                if (diskRaw == null) continue;
                for (Charset srcCs : srcCharsets) {
                    if (srcCs.equals(wrongCs)) continue;
                    try {
                        String recovered = new String(diskRaw, srcCs);
                        if (recovered.equalsIgnoreCase(seg)
                            || Normalizer.normalize(recovered, Normalizer.Form.NFC).equalsIgnoreCase(segNfc)) {
                            return child;
                        }
                    } catch (Exception ignored) {}
                }
            }
        }

        return null;
    }

    private File walkSegmentsIgnoreCase(File canonicalRoot, String relPath) {
        String[] segments = relPath.split("/");
        File cur = canonicalRoot;
        for (int i = 0; i < segments.length; i++) {
            String seg = segments[i];
            if (seg == null || seg.isEmpty() || ".".equals(seg)) continue;
            if ("..".equals(seg)) return null;
            boolean isLast = (i == segments.length - 1);
            File matched = findMatchingChild(cur, seg, !isLast);
            if (matched == null) return null;
            cur = matched;
        }
        return cur.isFile() ? cur : null;
    }

    private synchronized JSONObject getEffectiveLocaleProfile(String gameId) {
        File cfgFile = new File(getFilesDir(), "locale_config.json");
        long lastMod = cfgFile.isFile() ? cfgFile.lastModified() : 0L;
        if (lastMod != localeConfigLastMod) {
            localeConfigLastMod = lastMod;
            cachedLocaleConfig = null;
            if (cfgFile.isFile()) {
                try (InputStream in = new FileInputStream(cfgFile)) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buf = new byte[4096];
                    int n;
                    while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                    cachedLocaleConfig = new JSONObject(out.toString("UTF-8"));
                } catch (Exception ignored) {
                    cachedLocaleConfig = null;
                }
            }
        }
        JSONObject cfg = cachedLocaleConfig;
        if (cfg == null || !cfg.optBoolean("enabled", true)) return null;
        JSONObject overrides = cfg.optJSONObject("gameOverrides");
        String targetId = (overrides != null && gameId != null)
            ? overrides.optString(gameId, "")
            : "";
        if ("off".equals(targetId)) return null;
        if (targetId.isEmpty()) {
            targetId = cfg.optString("defaultProfileId", "");
        }
        if (targetId.isEmpty() || "off".equals(targetId)) return null;
        JSONArray profiles = cfg.optJSONArray("profiles");
        if (profiles == null) return null;
        for (int i = 0; i < profiles.length(); i++) {
            JSONObject p = profiles.optJSONObject(i);
            if (p != null && targetId.equals(p.optString("id", ""))) {
                return p;
            }
        }
        return null;
    }

    private static boolean isValidUtf8(byte[] bytes) {
        CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT);
        try {
            decoder.decode(ByteBuffer.wrap(bytes));
            return true;
        } catch (CharacterCodingException e) {
            return false;
        }
    }

    private static boolean isCoreEngineScript(String relPath) {
        String lower = relPath.toLowerCase(Locale.ROOT);
        if (lower.startsWith("js/libs/") || lower.contains("/js/libs/")) return true;
        if (lower.startsWith("tyrano/libs/") || lower.contains("/tyrano/libs/")) return true;
        return lower.equals("js/rpg_core.js")
            || lower.equals("js/rpg_managers.js")
            || lower.equals("js/rpg_objects.js")
            || lower.equals("js/rpg_scenes.js")
            || lower.equals("js/rpg_sprites.js")
            || lower.equals("js/rpg_windows.js")
            || lower.equals("js/rmmz_core.js")
            || lower.equals("js/rmmz_managers.js")
            || lower.equals("js/rmmz_objects.js")
            || lower.equals("js/rmmz_scenes.js")
            || lower.equals("js/rmmz_sprites.js")
            || lower.equals("js/rmmz_windows.js");
    }

    private static boolean hasLikelyEastAsianMultibyte(byte[] bytes) {
        // Count genuine multi-byte CJK lead/trail sequences vs isolated 0x80-0xFF Latin-1 bytes
        // so English/UTF-8-ish JS plugins with a stray © (0xA9) or smart quote aren't corrupted as MS932.
        int multiBytePairs = 0;
        int i = 0;
        while (i < bytes.length) {
            int b = bytes[i] & 0xFF;
            if (b < 0x80) {
                i++;
                continue;
            }
            if (i + 1 < bytes.length) {
                int b2 = bytes[i + 1] & 0xFF;
                boolean sjisLead = (b >= 0x81 && b <= 0x9F) || (b >= 0xE0 && b <= 0xFC);
                boolean sjisTrail = (b2 >= 0x40 && b2 <= 0xFC && b2 != 0x7F);
                boolean gbkOrEuc = (b >= 0xA1 && b <= 0xFE && b2 >= 0xA1 && b2 <= 0xFE);
                if ((sjisLead && sjisTrail) || gbkOrEuc) {
                    multiBytePairs++;
                    if (multiBytePairs >= 4) return true;
                    i += 2;
                    continue;
                }
            }
            i++;
        }
        return false;
    }

    private static byte[] transcodeToUtf8IfNeeded(byte[] rawBytes, String charsetName, boolean isJavaScript) {
        if (rawBytes == null || rawBytes.length == 0) return rawBytes;
        if (charsetName == null || charsetName.isEmpty() || "UTF-8".equalsIgnoreCase(charsetName)) {
            return rawBytes;
        }
        if (isValidUtf8(rawBytes)) {
            return rawBytes;
        }
        if (isJavaScript && !hasLikelyEastAsianMultibyte(rawBytes)) {
            // Preserve Western/Latin-1 JS plugin files (e.g. copyright symbols in headers) safely
            return rawBytes;
        }
        // Strictly validate against targetCharset (REPORT instead of REPLACE) so Latin-1/Windows-1252
        // characters (e.g. copyright symbols in pixi.js/plugins) are never corrupted by Shift-JIS lead bytes!
        try {
            Charset cs = Charset.forName(charsetName);
            CharsetDecoder strictDecoder = cs.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
            String decoded = strictDecoder.decode(ByteBuffer.wrap(rawBytes)).toString();
            return decoded.getBytes(StandardCharsets.UTF_8);
        } catch (CharacterCodingException strictFailed) {
            if (isJavaScript) {
                // Never corrupt JS syntax when bytes aren't valid in targetCharset (preserve original bytes)
                return rawBytes;
            }
            try {
                Charset cs = Charset.forName(charsetName);
                String decoded = new String(rawBytes, cs);
                return decoded.getBytes(StandardCharsets.UTF_8);
            } catch (Exception ignored) {
                return rawBytes;
            }
        } catch (Exception ignored) {
            return rawBytes;
        }
    }

    private static String alternateAudioExtPath(String relPath) {
        if (relPath == null || relPath.isEmpty()) return null;
        String lower = relPath.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".m4a")) return relPath.substring(0, relPath.length() - 4) + ".ogg";
        if (lower.endsWith(".ogg")) return relPath.substring(0, relPath.length() - 4) + ".m4a";
        if (lower.endsWith(".m4a_")) return relPath.substring(0, relPath.length() - 5) + ".ogg_";
        if (lower.endsWith(".ogg_")) return relPath.substring(0, relPath.length() - 5) + ".m4a_";
        if (lower.endsWith(".rpgmvm")) return relPath.substring(0, relPath.length() - 7) + ".rpgmvo";
        if (lower.endsWith(".rpgmvo")) return relPath.substring(0, relPath.length() - 7) + ".rpgmvm";
        if (lower.endsWith(".rpgmvp")) return relPath.substring(0, relPath.length() - 7) + ".png_";
        if (lower.endsWith(".png_")) return relPath.substring(0, relPath.length() - 5) + ".rpgmvp";
        return null;
    }

    private static final Pattern HEAD_OPEN_TAG_PATTERN =
        Pattern.compile("<head(?:\\s[^>]*)?>", Pattern.CASE_INSENSITIVE);
    private static final Pattern MAIN_JS_SCRIPT_TAG_PATTERN =
        Pattern.compile("<script\\b[^>]*\\bsrc\\s*=\\s*[\"'][^\"']*js/main\\.js(?:\\?[^\"']*)?[\"'][^>]*>", Pattern.CASE_INSENSITIVE);

    private static WebResourceResponse makeRpg404Response() {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse(
            "text/plain",
            "UTF-8",
            404,
            "Not Found",
            headers,
            new ByteArrayInputStream(new byte[0])
        );
    }

    private File resolveRpgMakerOuterRoot(File canonicalRoot) {
        if (canonicalRoot == null) return null;
        try {
            String name = canonicalRoot.getName().toLowerCase(Locale.ROOT);
            File candidate = null;
            if ("www".equals(name) || "app_asar".equals(name)) {
                candidate = canonicalRoot.getParentFile();
            } else if ("app".equals(name)) {
                File parent = canonicalRoot.getParentFile();
                if (parent != null && "resources".equalsIgnoreCase(parent.getName())) {
                    candidate = parent.getParentFile();
                }
            }
            if (candidate == null || !candidate.isDirectory()) return null;
            File canonicalOuter = candidate.getCanonicalFile();
            File filesDir = getFilesDir().getCanonicalFile();
            File hiddenManagedGamesDir = new File(filesDir, ".rpgmaker_games").getCanonicalFile();
            File legacyManagedGamesDir = new File(filesDir, "rpgmaker_games").getCanonicalFile();
            String outerPath = canonicalOuter.getPath();
            if (canonicalOuter.equals(filesDir)
                || canonicalOuter.equals(hiddenManagedGamesDir)
                || canonicalOuter.equals(legacyManagedGamesDir)
                || "/".equals(outerPath)
                || "/storage/emulated/0".equals(outerPath)
                || "/sdcard".equals(outerPath)) {
                return null;
            }
            return canonicalOuter;
        } catch (IOException ignored) {
            return null;
        }
    }

    private File resolveDirCaseInsensitive(File canonicalBase, String relDir) {
        if (canonicalBase == null || !canonicalBase.isDirectory()) return null;
        if (relDir == null) return canonicalBase;
        String clean = relDir.replace('\\', '/').trim();
        while (clean.startsWith("/")) clean = clean.substring(1);
        while (clean.endsWith("/")) clean = clean.substring(0, clean.length() - 1);
        if (clean.isEmpty() || ".".equals(clean)) return canonicalBase;
        String[] segments = clean.split("/");
        File cur = canonicalBase;
        for (String seg : segments) {
            if (seg == null || seg.isEmpty() || ".".equals(seg)) continue;
            if ("..".equals(seg)) return null;
            File matched = findMatchingChild(cur, seg, true);
            if (matched == null) return null;
            cur = matched;
        }
        return cur.isDirectory() ? cur : null;
    }

    private WebResourceResponse handleRpgFsList(File canonicalRoot, File canonicalOuter, String rawDir) {
        try {
            String dir = rawDir != null ? rawDir.replace('\\', '/').trim() : "";
            while (dir.startsWith("/")) dir = dir.substring(1);
            boolean isWwwRoot = "www".equalsIgnoreCase(canonicalRoot.getName());
            java.util.LinkedHashSet<String> names = new java.util.LinkedHashSet<>();
            boolean foundAnyDir = false;

            File rootTarget = resolveDirCaseInsensitive(canonicalRoot, dir);
            if (rootTarget == null && isWwwRoot && dir.toLowerCase(Locale.ROOT).startsWith("www/")) {
                rootTarget = resolveDirCaseInsensitive(canonicalRoot, dir.substring(4));
            } else if (rootTarget == null && isWwwRoot && dir.equalsIgnoreCase("www")) {
                rootTarget = canonicalRoot;
            }
            if (rootTarget != null) {
                File cTarget = rootTarget.getCanonicalFile();
                String rootPrefix = canonicalRoot.getPath() + File.separator;
                if (cTarget.equals(canonicalRoot) || cTarget.getPath().startsWith(rootPrefix)) {
                    foundAnyDir = true;
                    File[] children = cTarget.listFiles();
                    if (children != null) {
                        for (File c : children) names.add(c.getName());
                    }
                }
            }

            if (canonicalOuter != null && (!foundAnyDir || dir.isEmpty() || ".".equals(dir))) {
                File outerTarget = resolveDirCaseInsensitive(canonicalOuter, dir);
                if (outerTarget != null) {
                    File cOuterTarget = outerTarget.getCanonicalFile();
                    String outerPrefix = canonicalOuter.getPath() + File.separator;
                    if (cOuterTarget.equals(canonicalOuter) || cOuterTarget.getPath().startsWith(outerPrefix)) {
                        foundAnyDir = true;
                        File[] children = cOuterTarget.listFiles();
                        if (children != null) {
                            for (File c : children) names.add(c.getName());
                        }
                    }
                }
            }

            if (!foundAnyDir) {
                return makeRpg404Response();
            }
            JSONArray arr = new JSONArray();
            for (String n : names) arr.put(n);
            byte[] outBytes = arr.toString().getBytes(StandardCharsets.UTF_8);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            headers.put("Content-Length", String.valueOf(outBytes.length));
            return new WebResourceResponse(
                "application/json",
                "UTF-8",
                200,
                "OK",
                headers,
                new ByteArrayInputStream(outBytes)
            );
        } catch (IOException ignored) {
            return makeRpg404Response();
        }
    }

    private WebResourceResponse tryServeRpgMakerFile(WebResourceRequest request) {
        if (request == null) return null;
        Uri uri = request.getUrl();
        if (!isAllowedLocalHost(uri)) return null;

        String path = uri.getPath();
        if (path == null || !path.startsWith("/rpgmaker/")) {
            return null;
        }

        // Own the entire /rpgmaker/* namespace: never fall through to Capacitor's SPA index.html on 404!
        String remainder = path.substring("/rpgmaker/".length());
        int slashIdx = remainder.indexOf('/');
        String gameId;
        String relPath;
        if (slashIdx < 0) {
            gameId = remainder;
            relPath = "index.html";
        } else {
            gameId = remainder.substring(0, slashIdx);
            relPath = remainder.substring(slashIdx + 1);
            if (relPath.isEmpty() || relPath.endsWith("/")) {
                relPath = relPath + "index.html";
            }
        }

        File gameRoot = resolveRpgMakerGameRoot(gameId);
        if (gameRoot == null || !gameRoot.isDirectory()) {
            return makeRpg404Response();
        }

        try {
            File canonicalRoot = gameRoot.getCanonicalFile();
            File canonicalOuter = resolveRpgMakerOuterRoot(canonicalRoot);

            // Real directory listing endpoint for Node fs.readdirSync shim
            if ("__kora_fs_list__".equals(relPath)) {
                return handleRpgFsList(canonicalRoot, canonicalOuter, uri.getQueryParameter("dir"));
            }

            File allowedBase = canonicalRoot;
            File resolved = resolveFileCaseInsensitive(canonicalRoot, relPath);
            if (resolved == null && "www".equalsIgnoreCase(canonicalRoot.getName())) {
                if (relPath.toLowerCase(Locale.ROOT).startsWith("www/")) {
                    resolved = resolveFileCaseInsensitive(canonicalRoot, relPath.substring(4));
                }
            }
            if (resolved == null) {
                // PC-only RPG Maker MV/MZ games often ship only .ogg (no .m4a), while Android MV defaults to .m4a.
                String altAudio = alternateAudioExtPath(relPath);
                if (altAudio != null) {
                    resolved = resolveFileCaseInsensitive(canonicalRoot, altAudio);
                }
            }
            if (resolved == null && canonicalOuter != null) {
                // NW.js / Electron PC builds often read sibling files next to Game.exe (e.g. lng.txt, config.ini)
                File outerResolved = resolveFileCaseInsensitive(canonicalOuter, relPath);
                if (outerResolved != null) {
                    resolved = outerResolved;
                    allowedBase = canonicalOuter;
                }
            }
            if (resolved == null) {
                return makeRpg404Response();
            }
            File target = resolved.getCanonicalFile();
            String basePrefix = allowedBase.getPath() + File.separator;
            if (!target.getPath().startsWith(basePrefix) && !target.equals(allowedBase)) {
                return makeRpg404Response();
            }
            if (!target.isFile()) {
                return makeRpg404Response();
            }

            String fileNameLower = target.getName().toLowerCase(Locale.ROOT);
            String contentEncoding = null;
            String mimeBaseName = target.getName();
            if (fileNameLower.endsWith(".gz")) {
                contentEncoding = "gzip";
                mimeBaseName = target.getName().substring(0, target.getName().length() - 3);
            } else if (fileNameLower.endsWith(".br")) {
                contentEncoding = "br";
                mimeBaseName = target.getName().substring(0, target.getName().length() - 3);
            }
            String mime = guessMimeType(mimeBaseName);
            String encoding = (contentEncoding == null && isTextMime(mime)) ? "UTF-8" : null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            if (contentEncoding != null) {
                headers.put("Content-Encoding", contentEncoding);
            }

            JSONObject localeProfile = getEffectiveLocaleProfile(gameId);
            String targetCharset = localeProfile != null && localeProfile.optBoolean("transcodeFiles", false)
                ? localeProfile.optString("charset", "UTF-8")
                : "UTF-8";

            // Auto-inject Kora Runtime Bridge + Locale Emulator profile at top of <head> for root entry HTML
            if ("text/html".equals(mime) && contentEncoding == null && !relPath.contains("/")) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                try (InputStream is = new FileInputStream(target)) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
                }
                byte[] htmlBytes = transcodeToUtf8IfNeeded(baos.toByteArray(), targetCharset, false);
                String html = new String(htmlBytes, StandardCharsets.UTF_8);
                String safeGameIdJson = JSONObject.quote(gameId);
                String declaredEngine = rpgEngineById.getOrDefault(gameId, "MV");
                String safeEngineJson = JSONObject.quote(declaredEngine);
                String localeJson = localeProfile != null
                    ? localeProfile.toString().replace("</", "<\\/")
                    : "null";
                File otaBridgeFile = new File(new File(getFilesDir(), "kora_web_ota"), "kora-rpgmaker-bridge.js");
                long bridgeVersionStamp = otaBridgeFile.isFile()
                    ? otaBridgeFile.lastModified()
                    : currentApkUpdateTime;
                String bridgeSrc = bridgeVersionStamp > 0L
                    ? "/kora-rpgmaker-bridge.js?v=" + bridgeVersionStamp
                    : "/kora-rpgmaker-bridge.js";
                String bridgeTag =
                    "<script>window.__KORA_PARENT_ORIGIN__=\"http://localhost\";" +
                    "window.__KORA_RPG_GAME_ID__=" + safeGameIdJson + ";" +
                    "window.__KORA_GAME_ENGINE__=" + safeEngineJson + ";" +
                    "window.__KORA_LOCALE_PROFILE__=" + localeJson + ";</script>" +
                    "<script src=\"" + bridgeSrc + "\"></script>";
                if (!html.contains("kora-rpgmaker-bridge.js")) {
                    Matcher m = HEAD_OPEN_TAG_PATTERN.matcher(html);
                    if (m.find()) {
                        html = html.substring(0, m.end()) + bridgeTag + html.substring(m.end());
                    } else {
                        html = bridgeTag + html;
                    }
                }
                if (("MV".equals(declaredEngine) || "MZ".equals(declaredEngine)) && !html.contains("__koraTryHook")) {
                    Matcher mainMatcher = MAIN_JS_SCRIPT_TAG_PATTERN.matcher(html);
                    if (mainMatcher.find()) {
                        String preMainHook = "<script>window.__koraTryHook&&window.__koraTryHook();</script>";
                        html = html.substring(0, mainMatcher.start()) + preMainHook + html.substring(mainMatcher.start());
                    }
                }
                byte[] outBytes = html.getBytes(StandardCharsets.UTF_8);
                headers.put("Content-Length", String.valueOf(outBytes.length));
                return new WebResourceResponse(
                    "text/html",
                    "UTF-8",
                    200,
                    "OK",
                    headers,
                    new ByteArrayInputStream(outBytes)
                );
            }

            // Transparent non-UTF-8 (Shift-JIS / GBK / Big5 / EUC-KR) to UTF-8 transcoding
            // Skip compressed assets (.gz/.br) and core engine libraries to guarantee zero binary/JS corruption
            boolean isJs = "application/javascript".equals(mime);
            if (contentEncoding == null
                && isTextMime(mime)
                && !"UTF-8".equalsIgnoreCase(targetCharset)
                && !isCoreEngineScript(relPath)
                && target.length() <= 64L * 1024L * 1024L) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                try (InputStream is = new FileInputStream(target)) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
                }
                byte[] rawBytes = baos.toByteArray();
                byte[] transcoded = transcodeToUtf8IfNeeded(rawBytes, targetCharset, isJs);
                headers.put("Content-Length", String.valueOf(transcoded.length));
                return new WebResourceResponse(
                    mime,
                    "UTF-8",
                    200,
                    "OK",
                    headers,
                    new ByteArrayInputStream(transcoded)
                );
            }

            // HTTP Range support (206 Partial Content) for WebView <audio> / <video> playback
            long fileLen = target.length();
            Map<String, String> reqHeaders = request.getRequestHeaders();
            String rangeHeader = reqHeaders != null
                ? (reqHeaders.get("Range") != null ? reqHeaders.get("Range") : reqHeaders.get("range"))
                : null;
            if (rangeHeader != null && rangeHeader.startsWith("bytes=") && fileLen > 0) {
                try {
                    String rangeSpec = rangeHeader.substring("bytes=".length()).split(",")[0].trim();
                    String[] parts = rangeSpec.split("-", 2);
                    long start;
                    long end;
                    if (parts[0].isEmpty() && parts.length > 1 && !parts[1].trim().isEmpty()) {
                        long suffix = Long.parseLong(parts[1].trim());
                        if (suffix <= 0) {
                            start = fileLen;
                            end = fileLen - 1L;
                        } else {
                            start = Math.max(0L, fileLen - suffix);
                            end = fileLen - 1L;
                        }
                    } else {
                        start = parts[0].isEmpty() ? 0L : Long.parseLong(parts[0].trim());
                        end = (parts.length > 1 && !parts[1].trim().isEmpty())
                            ? Long.parseLong(parts[1].trim())
                            : (fileLen - 1L);
                    }
                    if (start < 0) start = 0L;
                    if (end >= fileLen) end = fileLen - 1L;
                    if (start <= end) {
                        long contentLen = (end - start) + 1L;
                        FileInputStream fis = null;
                        try {
                            fis = new FileInputStream(target);
                            long toSkip = start;
                            while (toSkip > 0) {
                                long skipped = fis.skip(toSkip);
                                if (skipped <= 0) break;
                                toSkip -= skipped;
                            }
                            headers.put("Accept-Ranges", "bytes");
                            headers.put("Content-Range", "bytes " + start + "-" + end + "/" + fileLen);
                            headers.put("Content-Length", String.valueOf(contentLen));
                            WebResourceResponse partialResp = new WebResourceResponse(
                                mime,
                                encoding,
                                206,
                                "Partial Content",
                                headers,
                                new BoundedInputStream(fis, contentLen)
                            );
                            fis = null;
                            return partialResp;
                        } finally {
                            if (fis != null) {
                                try { fis.close(); } catch (IOException ignored) {}
                            }
                        }
                    }
                } catch (Exception ignored) {
                    // Fall back to full 200 response
                }
            }

            headers.put("Accept-Ranges", "bytes");
            headers.put("Content-Length", String.valueOf(fileLen));
            return new WebResourceResponse(
                mime,
                encoding,
                200,
                "OK",
                headers,
                new FileInputStream(target)
            );
        } catch (IOException ignored) {
            return makeRpg404Response();
        }
    }

    private static boolean isTextMime(String mime) {
        return mime.startsWith("text/")
            || mime.equals("application/javascript")
            || mime.equals("application/json")
            || mime.equals("image/svg+xml");
    }

    private static String guessMimeType(String fileName) {
        String lower = fileName.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".wasm")) return "application/wasm";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".avif")) return "image/avif";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".ttf")) return "font/ttf";
        if (lower.endsWith(".otf")) return "font/otf";
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".wav")) return "audio/wav";
        if (lower.endsWith(".ogg")) return "audio/ogg";
        if (lower.endsWith(".m4a")) return "audio/mp4";
        if (lower.endsWith(".aac")) return "audio/aac";
        if (lower.endsWith(".flac")) return "audio/flac";
        if (lower.endsWith(".webm")) return "video/webm";
        if (lower.endsWith(".mp4")) return "video/mp4";
        if (lower.endsWith(".bmp")) return "image/bmp";
        if (lower.endsWith(".cur")) return "image/x-icon";
        if (lower.endsWith(".unityweb") || lower.endsWith(".data") || lower.endsWith(".pck")
            || lower.endsWith(".mem") || lower.endsWith(".gb") || lower.endsWith(".gbc") || lower.endsWith(".rpa")
            || lower.endsWith(".rpgmvp") || lower.endsWith(".rpgmvo") || lower.endsWith(".rpgmvm")
            || lower.endsWith(".png_") || lower.endsWith(".ogg_") || lower.endsWith(".m4a_")) {
            return "application/octet-stream";
        }
        if (lower.endsWith(".txt") || lower.endsWith(".lua") || lower.endsWith(".ks") || lower.endsWith(".tjs") || lower.endsWith(".csv") || lower.endsWith(".ini")) return "text/plain";
        return "application/octet-stream";
    }

    private synchronized void clearSystemFontCache() {
        cachedSystemFontBytes = null;
        cachedSystemFontMime = "font/ttf";
        cachedSystemBoldFontBytes = null;
        cachedSystemBoldFontMime = "font/ttf";
        systemFontResolved = false;
    }

    public void clearRuntimeCaches() {
        rpgResolvedFileCache.clear();
        cachedLocaleConfig = null;
        localeConfigLastMod = -1L;
        clearSystemFontCache();
    }

    /**
     * Invoke the existing public KoraQwen3Tts plugin stop() path without touching
     * protected native audio engine internals, releasing any idle Qwen3-TTS/VoxCPM2 process.
     */
    public boolean stopKoraQwen3TtsIfRegistered() {
        try {
            Bridge bridge = getBridge();
            if (bridge == null) return false;
            com.getcapacitor.PluginHandle handle = bridge.getPlugin("KoraQwen3Tts");
            if (handle == null) return false;
            com.getcapacitor.Plugin pluginInstance = handle.getInstance();
            if (!(pluginInstance instanceof KoraQwen3TtsPlugin)) return false;
            com.getcapacitor.PluginCall silentCall = new com.getcapacitor.PluginCall(
                null,
                "KoraQwen3Tts",
                com.getcapacitor.PluginCall.CALLBACK_ID_DANGLING,
                "stop",
                new com.getcapacitor.JSObject()
            ) {
                @Override
                public void resolve(com.getcapacitor.JSObject data) {}

                @Override
                public void resolve() {}

                @Override
                public void reject(String msg, String code, Exception ex, com.getcapacitor.JSObject data) {}
            };
            ((KoraQwen3TtsPlugin) pluginInstance).stop(silentCall);
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level >= TRIM_MEMORY_RUNNING_LOW) {
            clearRuntimeCaches();
            try {
                Bridge bridge = getBridge();
                WebView webView = bridge != null ? bridge.getWebView() : null;
                if (webView != null) {
                    webView.post(() -> {
                        try {
                            if (level >= TRIM_MEMORY_UI_HIDDEN) {
                                webView.clearCache(false);
                            }
                            webView.evaluateJavascript(
                                "(function(){ try { window.dispatchEvent(new CustomEvent('kora:memory-cleanup')); } catch(e) {} })()",
                                null
                            );
                        } catch (Throwable ignored) {
                            // Best-effort JS & WebView memory trim
                        }
                    });
                }
            } catch (Throwable ignored) {
                // Best-effort memory trim
            }
        }
        KoraOnDevicePlugin.onSystemTrimMemory(level);
    }

    private static final class BoundedInputStream extends InputStream {
        private final InputStream delegate;
        private long remaining;

        BoundedInputStream(InputStream delegate, long maxBytes) {
            this.delegate = delegate;
            this.remaining = Math.max(0L, maxBytes);
        }

        @Override
        public int read() throws IOException {
            if (remaining <= 0L) return -1;
            int b = delegate.read();
            if (b != -1) remaining--;
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (remaining <= 0L) return -1;
            int toRead = (int) Math.min(len, remaining);
            int n = delegate.read(b, off, toRead);
            if (n > 0) remaining -= n;
            return n;
        }

        @Override
        public long skip(long n) throws IOException {
            if (remaining <= 0L || n <= 0L) return 0L;
            long skipped = delegate.skip(Math.min(n, remaining));
            if (skipped > 0L) remaining -= skipped;
            return skipped;
        }

        @Override
        public void close() throws IOException {
            delegate.close();
        }
    }
}
