package com.korastudio.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 경량 순수 Java HTTP/1.1 모바일 노드 서버.
 * 기본 상태는 OFF이며 사용자가 명시적으로 활성화할 때만 LAN 인터페이스(0.0.0.0)에 바인딩합니다.
 * /api/node/ping 을 제외한 모든 엔드포인트는 Bearer 토큰 인증을 강제합니다.
 */
public class RonaMobileNodeServer {
    private static final String TAG = "RonaMobileNodeServer";
    public static final int DEFAULT_PORT = 18790;
    private static final int MAX_HEADER_BYTES = 32 * 1024;
    private static final int MAX_BODY_BYTES = 32 * 1024 * 1024;
    private static final int CLIENT_SO_TIMEOUT_MS = 180_000;
    private static final String PREFS_NAME = "kora_mobile_node_prefs";
    private static final String PREF_TOKEN_KEY = "mobile_node_bearer_token_v1";
    private static final String PREF_ENABLED_KEY = "mobile_node_enabled_v1";
    private static final String PREF_PORT_KEY = "mobile_node_port_v1";

    public interface HostDelegate {
        Context getAppContext();
        JSONObject buildPingInfo(int port);
        JSONObject buildModelsInfo();
        boolean isLlamaRunning();
        int getLlamaPort();
        String getLocalLlmApiToken();
        boolean isLiteRtLoaded();
        JSONObject chatLiteRtSync(JSONObject body) throws Exception;
        void cancelLiteRt();
        boolean isSdRunning();
        int getSdPort();
        String getLocalSdApiToken();
        String getSdActiveBackend();
        String getSdLoadedModel();
        JSONObject generateAiCoreSync(JSONObject body) throws AiCoreUnavailableException, Exception;
        void cancelAiCore();
        void onMobileNodeStoppedFromNotification();
    }

    public static final class AiCoreUnavailableException extends Exception {
        public final int httpStatus;
        public final String errorCode;

        public AiCoreUnavailableException(int httpStatus, String errorCode, String message) {
            super(message);
            this.httpStatus = httpStatus;
            this.errorCode = errorCode;
        }
    }

    private final HostDelegate delegate;
    private final Object lifecycleLock = new Object();
    private final AtomicBoolean running = new AtomicBoolean(false);
    private volatile ServerSocket serverSocket = null;
    private volatile Thread acceptThread = null;
    private volatile ExecutorService workerPool = null;
    private volatile int boundPort = DEFAULT_PORT;
    private volatile String activeSdUpstreamJobId = "";
    private final Set<HttpURLConnection> activeUpstreamConns = ConcurrentHashMap.newKeySet();

    public RonaMobileNodeServer(HostDelegate delegate) {
        this.delegate = delegate;
    }

    public boolean isRunning() {
        return running.get() && serverSocket != null && !serverSocket.isClosed();
    }

    public int getPort() {
        return boundPort;
    }

    public static boolean isPersistedEnabled(Context ctx) {
        if (ctx == null) return false;
        try {
            Context appCtx = ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx;
            SharedPreferences prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            return prefs.getBoolean(PREF_ENABLED_KEY, false);
        } catch (Throwable ignored) {
            return false;
        }
    }

    public boolean isPersistedEnabled() {
        return isPersistedEnabled(delegate.getAppContext());
    }

    public static int getPersistedPort(Context ctx) {
        if (ctx == null) return DEFAULT_PORT;
        try {
            Context appCtx = ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx;
            SharedPreferences prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            int p = prefs.getInt(PREF_PORT_KEY, DEFAULT_PORT);
            return (p >= 1024 && p <= 65535) ? p : DEFAULT_PORT;
        } catch (Throwable ignored) {
            return DEFAULT_PORT;
        }
    }

    public int getPersistedPort() {
        return getPersistedPort(delegate.getAppContext());
    }

    public static void setPersistedEnabled(Context ctx, boolean enabled, int port) {
        if (ctx == null) return;
        try {
            Context appCtx = ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx;
            SharedPreferences prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            SharedPreferences.Editor editor = prefs.edit().putBoolean(PREF_ENABLED_KEY, enabled);
            if (port >= 1024 && port <= 65535) {
                editor.putInt(PREF_PORT_KEY, port);
            }
            editor.apply();
        } catch (Throwable ignored) {
        }
    }

    public static void setPersistedEnabled(Context ctx, boolean enabled) {
        setPersistedEnabled(ctx, enabled, -1);
    }

    public void setPersistedEnabled(boolean enabled, int port) {
        setPersistedEnabled(delegate.getAppContext(), enabled, port);
    }

    public synchronized String getOrCreateToken() {
        Context ctx = delegate.getAppContext();
        if (ctx == null) {
            return generateSecureHexToken();
        }
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String existing = prefs.getString(PREF_TOKEN_KEY, "");
        if (existing != null && existing.trim().length() >= 16) {
            return existing.trim();
        }
        String created = generateSecureHexToken();
        prefs.edit().putString(PREF_TOKEN_KEY, created).apply();
        return created;
    }

    public synchronized String rotateToken() {
        String created = generateSecureHexToken();
        Context ctx = delegate.getAppContext();
        if (ctx != null) {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(PREF_TOKEN_KEY, created).apply();
        }
        return created;
    }

    private static String generateSecureHexToken() {
        byte[] buf = new byte[18];
        new SecureRandom().nextBytes(buf);
        StringBuilder sb = new StringBuilder(buf.length * 2);
        for (byte b : buf) {
            sb.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    public static List<String> listLanIpv4Addresses() {
        List<String> priority = new ArrayList<>();
        List<String> others = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            if (ifaces == null) return Collections.emptyList();
            while (ifaces.hasMoreElements()) {
                NetworkInterface nif = ifaces.nextElement();
                if (nif == null || !nif.isUp() || nif.isLoopback()) continue;
                String name = nif.getName() != null ? nif.getName().toLowerCase(Locale.US) : "";
                boolean preferred = name.startsWith("wlan")
                    || name.startsWith("wifi")
                    || name.startsWith("tailscale")
                    || name.startsWith("tun")
                    || name.startsWith("eth");
                Enumeration<InetAddress> addrs = nif.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (!(addr instanceof Inet4Address)) continue;
                    if (addr.isLoopbackAddress() || addr.isLinkLocalAddress()) continue;
                    String host = addr.getHostAddress();
                    if (host == null || host.isEmpty() || host.startsWith("169.254.")) continue;
                    if (preferred) {
                        if (!priority.contains(host)) priority.add(host);
                    } else {
                        if (!others.contains(host)) others.add(host);
                    }
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "LAN IPv4 목록 조회 실패", t);
        }
        List<String> merged = new ArrayList<>(priority.size() + others.size());
        merged.addAll(priority);
        for (String ip : others) {
            if (!merged.contains(ip)) merged.add(ip);
        }
        return merged;
    }

    public JSONObject start(int requestedPort) throws IOException {
        synchronized (lifecycleLock) {
            if (isRunning()) {
                Context ctx = delegate.getAppContext();
                if (ctx != null && !KoraKeepAliveService.isMobileNodeStandbyActive()) {
                    List<String> ips = listLanIpv4Addresses();
                    String addrLabel = ips.isEmpty()
                        ? ("포트 " + this.boundPort)
                        : (ips.get(0) + ":" + this.boundPort);
                    KoraKeepAliveService.setMobileNodeStandby(ctx, true, addrLabel, () -> {
                        setPersistedEnabled(false, this.boundPort);
                        stop();
                        delegate.onMobileNodeStoppedFromNotification();
                    });
                }
                return buildStatusJson();
            }
            getOrCreateToken();
            int targetPort = (requestedPort >= 1024 && requestedPort <= 65535) ? requestedPort : DEFAULT_PORT;
            ServerSocket ss = new ServerSocket();
            ss.setReuseAddress(true);
            try {
                ss.bind(new InetSocketAddress("0.0.0.0", targetPort), 32);
            } catch (IOException bindErr) {
                Log.w(TAG, "포트 " + targetPort + " 바인딩 실패, 가용 포트로 폴백합니다: " + bindErr.getMessage());
                try {
                    ss.close();
                } catch (Throwable ignored) {
                }
                ss = new ServerSocket();
                ss.setReuseAddress(true);
                ss.bind(new InetSocketAddress("0.0.0.0", 0), 32);
            }
            this.serverSocket = ss;
            this.boundPort = ss.getLocalPort();
            this.running.set(true);

            ThreadPoolExecutor pool = new ThreadPoolExecutor(
                2,
                8,
                30L,
                TimeUnit.SECONDS,
                new LinkedBlockingQueue<>(32),
                r -> {
                    Thread t = new Thread(r, "rona-mobile-node-worker");
                    t.setDaemon(true);
                    return t;
                },
                new ThreadPoolExecutor.AbortPolicy()
            );
            pool.allowCoreThreadTimeOut(true);
            this.workerPool = pool;

            final ServerSocket activeSocket = ss;
            Thread acceptor = new Thread(() -> acceptLoop(activeSocket), "rona-mobile-node-accept");
            acceptor.setDaemon(true);
            this.acceptThread = acceptor;
            acceptor.start();

            Context ctx = delegate.getAppContext();
            if (ctx != null) {
                List<String> ips = listLanIpv4Addresses();
                String addrLabel = ips.isEmpty()
                    ? ("포트 " + this.boundPort)
                    : (ips.get(0) + ":" + this.boundPort);
                KoraKeepAliveService.setMobileNodeStandby(ctx, true, addrLabel, () -> {
                    setPersistedEnabled(false, this.boundPort);
                    stop();
                    delegate.onMobileNodeStoppedFromNotification();
                });
            }
            Log.i(TAG, "모바일 노드 서버 시작됨: 0.0.0.0:" + this.boundPort);
            return buildStatusJson();
        }
    }

    public JSONObject stop() {
        synchronized (lifecycleLock) {
            running.set(false);
            cancelActiveWorkInternal();
            ServerSocket ss = this.serverSocket;
            this.serverSocket = null;
            if (ss != null) {
                try {
                    ss.close();
                } catch (Throwable ignored) {
                }
            }
            ExecutorService pool = this.workerPool;
            this.workerPool = null;
            if (pool != null) {
                try {
                    pool.shutdownNow();
                } catch (Throwable ignored) {
                }
            }
            this.acceptThread = null;
            Context ctx = delegate.getAppContext();
            if (ctx != null) {
                KoraKeepAliveService.setMobileNodeStandby(ctx, false, "", null);
            }
            Log.i(TAG, "모바일 노드 서버 중지됨");
            return buildStatusJson();
        }
    }

    public JSONObject buildStatusJson() {
        JSONObject obj = new JSONObject();
        try {
            boolean active = isRunning();
            int port = this.boundPort;
            List<String> ips = listLanIpv4Addresses();
            JSONArray ipArr = new JSONArray();
            JSONArray urlArr = new JSONArray();
            for (String ip : ips) {
                ipArr.put(ip);
                urlArr.put("http://" + ip + ":" + port);
            }
            obj.put("ok", true);
            obj.put("running", active);
            obj.put("persistedEnabled", isPersistedEnabled());
            obj.put("port", port);
            obj.put("token", getOrCreateToken());
            obj.put("deviceName", Build.MANUFACTURER + " " + Build.MODEL);
            obj.put("soc", Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && Build.SOC_MODEL != null ? Build.SOC_MODEL : Build.HARDWARE);
            obj.put("lanIps", ipArr);
            obj.put("urls", urlArr);
            obj.put("primaryUrl", ips.isEmpty() ? ("http://127.0.0.1:" + port) : ("http://" + ips.get(0) + ":" + port));
            JSONObject ping = delegate.buildPingInfo(port);
            if (ping != null) {
                if (ping.has("capabilities")) obj.put("capabilities", ping.get("capabilities"));
                if (ping.has("batteryPercent")) obj.put("batteryPercent", ping.get("batteryPercent"));
                if (ping.has("thermalStatus")) obj.put("thermalStatus", ping.get("thermalStatus"));
                if (ping.has("running")) obj.put("enginesRunning", ping.get("running"));
            }
        } catch (Throwable ignored) {
        }
        return obj;
    }

    private void acceptLoop(ServerSocket ss) {
        while (running.get() && !ss.isClosed()) {
            try {
                final Socket client = ss.accept();
                ExecutorService pool = this.workerPool;
                if (pool == null || pool.isShutdown()) {
                    closeQuietly(client);
                    continue;
                }
                try {
                    pool.execute(() -> handleClient(client));
                } catch (Throwable rejected) {
                    try {
                        writeJsonResponse(client.getOutputStream(), 503, errorJson("동시 요청 한도를 초과했습니다.", "BUSY"));
                    } catch (Throwable ignored) {
                    }
                    closeQuietly(client);
                }
            } catch (SocketException se) {
                if (!running.get() || ss.isClosed()) break;
            } catch (Throwable t) {
                if (!running.get() || ss.isClosed()) break;
                Log.w(TAG, "accept 오류", t);
            }
        }
    }

    private static final class HttpRequest {
        final String method;
        final String path;
        final Map<String, String> headers;
        final byte[] body;

        HttpRequest(String method, String path, Map<String, String> headers, byte[] body) {
            this.method = method;
            this.path = path;
            this.headers = headers;
            this.body = body;
        }
    }

    private HttpRequest readHttpRequest(InputStream in) throws IOException {
        ByteArrayOutputStream headerBuf = new ByteArrayOutputStream(1024);
        int state = 0;
        int b;
        while ((b = in.read()) != -1) {
            headerBuf.write(b);
            if (headerBuf.size() > MAX_HEADER_BYTES) {
                throw new IOException("요청 헤더가 너무 큽니다.");
            }
            if (state == 0 && b == '\r') state = 1;
            else if (state == 1 && b == '\n') state = 2;
            else if (state == 2 && b == '\r') state = 3;
            else if (state == 3 && b == '\n') break;
            else state = (b == '\r') ? 1 : 0;
        }
        if (headerBuf.size() == 0) return null;

        String rawHeader = headerBuf.toString(StandardCharsets.UTF_8.name());
        String[] lines = rawHeader.split("\r\n");
        if (lines.length == 0) return null;
        String[] reqLine = lines[0].trim().split("\\s+");
        if (reqLine.length < 2) return null;
        String method = reqLine[0].toUpperCase(Locale.US);
        String rawTarget = reqLine[1];
        int qIdx = rawTarget.indexOf('?');
        String path = qIdx >= 0 ? rawTarget.substring(0, qIdx) : rawTarget;

        Map<String, String> headers = new HashMap<>();
        for (int i = 1; i < lines.length; i++) {
            int colon = lines[i].indexOf(':');
            if (colon <= 0) continue;
            String k = lines[i].substring(0, colon).trim().toLowerCase(Locale.US);
            String v = lines[i].substring(colon + 1).trim();
            headers.put(k, v);
        }

        int contentLength = 0;
        String clStr = headers.get("content-length");
        if (clStr != null && !clStr.isEmpty()) {
            try {
                contentLength = Integer.parseInt(clStr);
            } catch (NumberFormatException nfe) {
                throw new IOException("Content-Length 형식이 올바르지 않습니다.");
            }
        }
        if (contentLength < 0 || contentLength > MAX_BODY_BYTES) {
            throw new IOException("요청 본문이 허용 크기를 초과했습니다.");
        }

        byte[] body = new byte[contentLength];
        int readTotal = 0;
        while (readTotal < contentLength) {
            int n = in.read(body, readTotal, contentLength - readTotal);
            if (n < 0) break;
            readTotal += n;
        }
        if (readTotal < contentLength) {
            byte[] trimmed = new byte[readTotal];
            System.arraycopy(body, 0, trimmed, 0, readTotal);
            body = trimmed;
        }
        return new HttpRequest(method, path, headers, body);
    }

    private boolean isAuthorized(HttpRequest req) {
        String expected = getOrCreateToken();
        if (expected == null || expected.isEmpty()) return false;
        String auth = req.headers.get("authorization");
        if (auth == null) return false;
        String trimmed = auth.trim();
        if (!trimmed.regionMatches(true, 0, "Bearer ", 0, 7)) return false;
        String provided = trimmed.substring(7).trim();
        return MessageDigest.isEqual(
            provided.getBytes(StandardCharsets.UTF_8),
            expected.getBytes(StandardCharsets.UTF_8)
        );
    }

    private static final class TrackingOutputStream extends OutputStream {
        private final OutputStream delegate;
        private volatile boolean written = false;

        TrackingOutputStream(OutputStream delegate) {
            this.delegate = delegate;
        }

        boolean hasWritten() {
            return written;
        }

        @Override
        public void write(int b) throws IOException {
            written = true;
            delegate.write(b);
        }

        @Override
        public void write(byte[] b, int off, int len) throws IOException {
            if (len > 0) written = true;
            delegate.write(b, off, len);
        }

        @Override
        public void flush() throws IOException {
            delegate.flush();
        }

        @Override
        public void close() throws IOException {
            delegate.close();
        }
    }

    private void handleClient(Socket socket) {
        TrackingOutputStream trackedOut = null;
        try {
            socket.setSoTimeout(CLIENT_SO_TIMEOUT_MS);
            BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
            trackedOut = new TrackingOutputStream(socket.getOutputStream());
            OutputStream out = trackedOut;
            HttpRequest req = readHttpRequest(in);
            if (req == null) return;

            if ("OPTIONS".equals(req.method)) {
                writeEmptyResponse(out, 204);
                return;
            }

            if ("GET".equals(req.method) && "/api/node/ping".equals(req.path)) {
                JSONObject ping = delegate.buildPingInfo(this.boundPort);
                writeJsonResponse(out, 200, ping);
                return;
            }

            if (!isAuthorized(req)) {
                writeJsonResponse(
                    out,
                    401,
                    errorJson("인증 토큰이 일치하지 않습니다. 모바일 노드 설정에서 토큰을 확인해 주세요.", "UNAUTHORIZED")
                );
                return;
            }

            Context appCtx = delegate.getAppContext();
            KoraKeepAliveService.acquireTask(appCtx, "mobile_node_request");
            try {
                if ("GET".equals(req.method) && "/api/node/models".equals(req.path)) {
                    writeJsonResponse(out, 200, delegate.buildModelsInfo());
                    return;
                }

                if ("POST".equals(req.method) && "/api/node/llm/chat".equals(req.path)) {
                    handleLlmChat(req, out);
                    return;
                }

                if ("POST".equals(req.method) && "/api/node/aicore/generate".equals(req.path)) {
                    handleAiCoreGenerate(req, out);
                    return;
                }

                if ("POST".equals(req.method) && "/api/node/sd/generate".equals(req.path)) {
                    handleSdGenerate(req, out);
                    return;
                }

                if ("POST".equals(req.method) && "/api/node/sd/upscale".equals(req.path)) {
                    handleSdUpscale(req, out);
                    return;
                }

                if ("POST".equals(req.method) && "/api/node/cancel".equals(req.path)) {
                    cancelActiveWorkInternal();
                    JSONObject res = new JSONObject();
                    res.put("ok", true);
                    res.put("cancelled", true);
                    writeJsonResponse(out, 200, res);
                    return;
                }

                writeJsonResponse(out, 404, errorJson("요청한 모바일 노드 경로를 찾을 수 없습니다: " + req.path, "NOT_FOUND"));
            } finally {
                KoraKeepAliveService.releaseTask("mobile_node_request");
            }
        } catch (SocketTimeoutException ste) {
            Log.w(TAG, "클라이언트 요청 타임아웃");
        } catch (Throwable t) {
            Log.w(TAG, "요청 처리 오류: " + t.getMessage());
            if (trackedOut == null || !trackedOut.hasWritten()) {
                try {
                    writeJsonResponse(
                        socket.getOutputStream(),
                        500,
                        errorJson("모바일 노드 처리 중 오류: " + (t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName()), "INTERNAL_ERROR")
                    );
                } catch (Throwable ignored) {
                }
            }
        } finally {
            closeQuietly(socket);
        }
    }

    private JSONObject parseJsonBody(byte[] body) throws Exception {
        if (body == null || body.length == 0) return new JSONObject();
        String text = new String(body, StandardCharsets.UTF_8).trim();
        if (text.isEmpty()) return new JSONObject();
        return new JSONObject(text);
    }

    private void handleLlmChat(HttpRequest req, OutputStream out) throws Exception {
        JSONObject body = parseJsonBody(req.body);
        boolean stream = body.optBoolean("stream", false);

        if (delegate.isLlamaRunning()) {
            int port = delegate.getLlamaPort();
            String localToken = delegate.getLocalLlmApiToken();
            URL url = new URL("http://127.0.0.1:" + port + "/v1/chat/completions");
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            activeUpstreamConns.add(conn);
            try {
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(15_000);
                conn.setReadTimeout(300_000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                if (localToken != null && !localToken.isEmpty()) {
                    conn.setRequestProperty("Authorization", "Bearer " + localToken);
                }
                byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(payload.length);
                try (OutputStream upOut = conn.getOutputStream()) {
                    upOut.write(payload);
                }
                int code = conn.getResponseCode();
                InputStream upIn = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
                if (stream && code >= 200 && code < 300 && upIn != null) {
                    writeSseHeader(out);
                    byte[] buf = new byte[4096];
                    int n;
                    while ((n = upIn.read(buf)) != -1) {
                        out.write(buf, 0, n);
                        out.flush();
                    }
                } else {
                    byte[] respBytes = readAllBytes(upIn);
                    String contentType = conn.getContentType();
                    if (contentType == null || contentType.isEmpty()) {
                        contentType = "application/json; charset=utf-8";
                    }
                    writeRawResponse(out, code, contentType, respBytes);
                }
            } finally {
                activeUpstreamConns.remove(conn);
                conn.disconnect();
            }
            return;
        }

        if (delegate.isLiteRtLoaded()) {
            JSONObject liteRes = delegate.chatLiteRtSync(body);
            String text = liteRes.optString("text", "");
            String modelName = liteRes.optString("model", "litert-lm");
            if (stream) {
                writeSseHeader(out);
                JSONObject delta = new JSONObject();
                delta.put("content", text);
                JSONObject choice = new JSONObject();
                choice.put("index", 0);
                choice.put("delta", delta);
                choice.put("finish_reason", "stop");
                JSONObject chunk = new JSONObject();
                chunk.put("object", "chat.completion.chunk");
                chunk.put("model", modelName);
                chunk.put("choices", new JSONArray().put(choice));
                out.write(("data: " + chunk.toString() + "\n\ndata: [DONE]\n\n").getBytes(StandardCharsets.UTF_8));
                out.flush();
            } else {
                JSONObject msg = new JSONObject();
                msg.put("role", "assistant");
                msg.put("content", text);
                JSONObject choice = new JSONObject();
                choice.put("index", 0);
                choice.put("message", msg);
                choice.put("finish_reason", "stop");
                JSONObject resp = new JSONObject();
                resp.put("object", "chat.completion");
                resp.put("model", modelName);
                resp.put("choices", new JSONArray().put(choice));
                writeJsonResponse(out, 200, resp);
            }
            return;
        }

        writeJsonResponse(
            out,
            503,
            errorJson("모바일 기기에서 실행 중인 온디바이스 LLM(llama.cpp · LiteRT-LM)이 없습니다. 먼저 폰에서 모델을 로드해 주세요.", "LLM_NOT_LOADED")
        );
    }

    private void handleAiCoreGenerate(HttpRequest req, OutputStream out) throws Exception {
        JSONObject body = parseJsonBody(req.body);
        try {
            JSONObject res = delegate.generateAiCoreSync(body);
            writeJsonResponse(out, 200, res);
        } catch (AiCoreUnavailableException aue) {
            writeJsonResponse(out, aue.httpStatus, errorJson(aue.getMessage(), aue.errorCode));
        }
    }

    private void handleSdGenerate(HttpRequest req, OutputStream out) throws Exception {
        if (!delegate.isSdRunning()) {
            writeJsonResponse(
                out,
                503,
                errorJson("모바일 기기에서 SD 이미지 엔진이 실행 중이지 않습니다. 먼저 폰에서 SD 모델을 로드해 주세요.", "SD_NOT_RUNNING")
            );
            return;
        }
        JSONObject body = parseJsonBody(req.body);
        int port = delegate.getSdPort();
        String token = delegate.getLocalSdApiToken();
        boolean hasInitImage = body.has("init_image") && !body.optString("init_image", "").trim().isEmpty();
        String endpoint = hasInitImage ? "/sdcpp/v1/img2img" : "/sdcpp/v1/txt2img";

        JSONObject payload = new JSONObject();
        payload.put("prompt", body.optString("prompt", ""));
        if (body.has("negative_prompt")) payload.put("negative_prompt", body.optString("negative_prompt", ""));
        payload.put("width", body.optInt("width", 1024));
        payload.put("height", body.optInt("height", 1024));
        payload.put("steps", body.optInt("steps", 20));
        double cfgScale = body.optDouble("cfg_scale", 6.5);
        payload.put("cfg_scale", Double.isFinite(cfgScale) ? cfgScale : 6.5);
        if (body.has("seed") && !body.isNull("seed")) payload.put("seed", body.optLong("seed", -1L));
        if (body.has("sampler") && !body.isNull("sampler")) payload.put("sample_method", body.optString("sampler", ""));
        if (body.has("scheduler") && !body.isNull("scheduler")) payload.put("scheduler", body.optString("scheduler", ""));
        if (body.has("clip_skip") && !body.isNull("clip_skip") && body.optInt("clip_skip", -1) > 0) payload.put("clip_skip", body.optInt("clip_skip"));
        if (body.has("flow_shift") && !body.isNull("flow_shift")) {
            double flowShift = body.optDouble("flow_shift", Double.NaN);
            if (Double.isFinite(flowShift)) payload.put("flow_shift", flowShift);
        }
        if (body.has("distilled_guidance") && !body.isNull("distilled_guidance")) {
            double dg = body.optDouble("distilled_guidance", Double.NaN);
            if (Double.isFinite(dg)) payload.put("distilled_guidance", dg);
        }
        if (hasInitImage) {
            String rawInit = body.optString("init_image", "").trim();
            int comma = rawInit.indexOf(',');
            payload.put("init_image", comma >= 0 ? rawInit.substring(comma + 1) : rawInit);
            double strength = body.optDouble("denoising_strength", 0.65);
            payload.put("strength", Double.isFinite(strength) ? strength : 0.65);
        }

        HttpResult submitRes = callLocalSdServer(port, token, "POST", endpoint, payload.toString(), 300_000);
        if (submitRes.status < 200 || submitRes.status >= 300) {
            writeRawResponse(out, submitRes.status, "application/json; charset=utf-8", submitRes.bytes);
            return;
        }
        JSONObject submitJson = new JSONObject(new String(submitRes.bytes, StandardCharsets.UTF_8));
        String jobId = submitJson.optString("job_id", submitJson.optString("id", ""));
        if (jobId != null && !jobId.isEmpty()) {
            activeSdUpstreamJobId = jobId;
            try {
                String pollUrl = submitJson.optString("poll_url", "/sdcpp/v1/jobs/" + jobId);
                JSONObject finalJob = pollLocalSdJob(port, token, pollUrl);
                JSONObject outObj = extractImageResponse(finalJob);
                writeJsonResponse(out, 200, outObj);
            } finally {
                if (jobId.equals(activeSdUpstreamJobId)) activeSdUpstreamJobId = "";
            }
            return;
        }
        JSONObject outObj = extractImageResponse(submitJson);
        writeJsonResponse(out, 200, outObj);
    }

    private void handleSdUpscale(HttpRequest req, OutputStream out) throws Exception {
        if (!delegate.isSdRunning()) {
            writeJsonResponse(
                out,
                503,
                errorJson("모바일 기기에서 SD 이미지 엔진이 실행 중이지 않습니다. 먼저 폰에서 SD 서버를 시작해 주세요.", "SD_NOT_RUNNING")
            );
            return;
        }
        JSONObject body = parseJsonBody(req.body);
        int port = delegate.getSdPort();
        String token = delegate.getLocalSdApiToken();
        JSONObject payload = new JSONObject();
        String rawImage = body.optString("image", body.optString("image_b64", "")).trim();
        if (rawImage.isEmpty()) {
            writeJsonResponse(out, 400, errorJson("업스케일할 원본 이미지(image)가 필요합니다.", "INVALID_REQUEST"));
            return;
        }
        int comma = rawImage.indexOf(',');
        payload.put("image", comma >= 0 ? rawImage.substring(comma + 1) : rawImage);
        if (body.has("upscaler_model")) payload.put("upscaler_model", body.optString("upscaler_model", ""));
        if (body.has("upscale_factor")) payload.put("upscale_factor", body.optInt("upscale_factor", 2));
        if (body.has("tile_size")) payload.put("tile_size", body.optInt("tile_size", 128));

        HttpResult res = callLocalSdServer(port, token, "POST", "/sdcpp/v1/upscale", payload.toString(), 300_000);
        if (res.status < 200 || res.status >= 300) {
            writeRawResponse(out, res.status, "application/json; charset=utf-8", res.bytes);
            return;
        }
        JSONObject parsed = new JSONObject(new String(res.bytes, StandardCharsets.UTF_8));
        String jobId = parsed.optString("job_id", parsed.optString("id", ""));
        if (jobId != null && !jobId.isEmpty()) {
            activeSdUpstreamJobId = jobId;
            try {
                String pollUrl = parsed.optString("poll_url", "/sdcpp/v1/jobs/" + jobId);
                JSONObject finalJob = pollLocalSdJob(port, token, pollUrl);
                writeJsonResponse(out, 200, extractImageResponse(finalJob));
            } finally {
                if (jobId.equals(activeSdUpstreamJobId)) activeSdUpstreamJobId = "";
            }
            return;
        }
        writeJsonResponse(out, 200, extractImageResponse(parsed));
    }

    private JSONObject pollLocalSdJob(int port, String token, String pollPath) throws Exception {
        long deadline = System.currentTimeMillis() + 300_000L;
        while (System.currentTimeMillis() < deadline && running.get()) {
            HttpResult res = callLocalSdServer(port, token, "GET", pollPath, null, 20_000);
            if (res.status < 200 || res.status >= 300) {
                throw new IOException("모바일 SD 작업 조회 실패 (HTTP " + res.status + ")");
            }
            JSONObject obj = new JSONObject(new String(res.bytes, StandardCharsets.UTF_8));
            String st = obj.optString("status", "").toLowerCase(Locale.US);
            if ("completed".equals(st) || "done".equals(st) || "succeeded".equals(st)) {
                return obj;
            }
            if ("failed".equals(st) || "error".equals(st) || "cancelled".equals(st)) {
                JSONObject errObj = obj.optJSONObject("error");
                String msg = errObj != null ? errObj.optString("message", "모바일 SD 작업 실패") : obj.optString("error", "모바일 SD 작업 실패");
                throw new IOException(msg);
            }
            Thread.sleep(350);
        }
        throw new IOException("모바일 SD 작업 시간이 초과되었습니다.");
    }

    private JSONObject extractImageResponse(JSONObject raw) throws Exception {
        String b64 = "";
        JSONObject result = raw.optJSONObject("result");
        if (result != null) {
            b64 = result.optString("b64_json", "");
            if (b64.isEmpty()) {
                JSONArray imgs = result.optJSONArray("images");
                if (imgs != null && imgs.length() > 0) {
                    JSONObject first = imgs.optJSONObject(0);
                    if (first != null) b64 = first.optString("b64_json", "");
                }
            }
        }
        if (b64.isEmpty()) {
            b64 = raw.optString("b64_json", "");
        }
        if (b64.isEmpty()) {
            JSONArray data = raw.optJSONArray("data");
            if (data != null && data.length() > 0) {
                JSONObject first = data.optJSONObject(0);
                if (first != null) b64 = first.optString("b64_json", "");
            }
        }
        JSONObject out = new JSONObject();
        out.put("ok", !b64.isEmpty());
        out.put("b64_json", b64);
        out.put("dataUrl", b64.isEmpty() ? "" : ("data:image/png;base64," + b64));
        out.put("mimeType", "image/png");
        out.put("backend", delegate.getSdActiveBackend());
        out.put("model", delegate.getSdLoadedModel());
        if (raw.has("seed")) out.put("seed", raw.optLong("seed", -1L));
        if (raw.has("width")) out.put("width", raw.optInt("width", 0));
        if (raw.has("height")) out.put("height", raw.optInt("height", 0));
        return out;
    }

    private static final class HttpResult {
        final int status;
        final byte[] bytes;

        HttpResult(int status, byte[] bytes) {
            this.status = status;
            this.bytes = bytes;
        }
    }

    private HttpResult callLocalSdServer(
        int port,
        String token,
        String method,
        String path,
        String jsonBody,
        int readTimeoutMs
    ) throws IOException {
        String normalizedPath = path.startsWith("/") ? path : ("/" + path);
        URL url = new URL("http://127.0.0.1:" + port + normalizedPath);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        activeUpstreamConns.add(conn);
        try {
            conn.setRequestMethod(method);
            conn.setConnectTimeout(15_000);
            conn.setReadTimeout(readTimeoutMs);
            if (token != null && !token.isEmpty()) {
                conn.setRequestProperty("Authorization", "Bearer " + token);
            }
            if (jsonBody != null) {
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                byte[] payload = jsonBody.getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(payload.length);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(payload);
                }
            }
            int status = conn.getResponseCode();
            InputStream is = (status >= 200 && status < 300) ? conn.getInputStream() : conn.getErrorStream();
            return new HttpResult(status, readAllBytes(is));
        } finally {
            activeUpstreamConns.remove(conn);
            conn.disconnect();
        }
    }

    private void cancelActiveWorkInternal() {
        try {
            delegate.cancelAiCore();
        } catch (Throwable ignored) {
        }
        try {
            delegate.cancelLiteRt();
        } catch (Throwable ignored) {
        }
        String jobId = activeSdUpstreamJobId;
        activeSdUpstreamJobId = "";
        if (jobId != null && !jobId.isEmpty() && delegate.isSdRunning()) {
            try {
                callLocalSdServer(
                    delegate.getSdPort(),
                    delegate.getLocalSdApiToken(),
                    "POST",
                    "/sdcpp/v1/jobs/" + jobId + "/cancel",
                    "{}",
                    5_000
                );
            } catch (Throwable ignored) {
            }
        }
        for (HttpURLConnection conn : activeUpstreamConns) {
            try {
                conn.disconnect();
            } catch (Throwable ignored) {
            }
        }
        activeUpstreamConns.clear();
    }

    private static byte[] readAllBytes(InputStream is) throws IOException {
        if (is == null) return new byte[0];
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = is.read(buf)) != -1) {
            baos.write(buf, 0, n);
        }
        return baos.toByteArray();
    }

    private static JSONObject errorJson(String message, String code) {
        JSONObject err = new JSONObject();
        JSONObject inner = new JSONObject();
        try {
            inner.put("message", message != null ? message : "오류가 발생했습니다.");
            inner.put("code", code != null ? code : "ERROR");
            err.put("ok", false);
            err.put("error", inner);
        } catch (Throwable ignored) {
        }
        return err;
    }

    private static void writeEmptyResponse(OutputStream out, int status) throws IOException {
        String header = "HTTP/1.1 " + status + " No Content\r\n"
            + "Access-Control-Allow-Origin: *\r\n"
            + "Access-Control-Allow-Methods: GET,POST,OPTIONS\r\n"
            + "Access-Control-Allow-Headers: Authorization, Content-Type\r\n"
            + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private static void writeSseHeader(OutputStream out) throws IOException {
        String header = "HTTP/1.1 200 OK\r\n"
            + "Content-Type: text/event-stream; charset=utf-8\r\n"
            + "Cache-Control: no-cache\r\n"
            + "Access-Control-Allow-Origin: *\r\n"
            + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private static void writeJsonResponse(OutputStream out, int status, JSONObject body) throws IOException {
        byte[] bytes = (body != null ? body.toString() : "{}").getBytes(StandardCharsets.UTF_8);
        writeRawResponse(out, status, "application/json; charset=utf-8", bytes);
    }

    private static void writeRawResponse(OutputStream out, int status, String contentType, byte[] bytes) throws IOException {
        String reason = status == 200 ? "OK"
            : status == 400 ? "Bad Request"
            : status == 401 ? "Unauthorized"
            : status == 404 ? "Not Found"
            : status == 501 ? "Not Implemented"
            : status == 503 ? "Service Unavailable"
            : "Error";
        String header = "HTTP/1.1 " + status + " " + reason + "\r\n"
            + "Content-Type: " + contentType + "\r\n"
            + "Content-Length: " + bytes.length + "\r\n"
            + "Cache-Control: no-store\r\n"
            + "Access-Control-Allow-Origin: *\r\n"
            + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.US_ASCII));
        out.write(bytes);
        out.flush();
    }

    private static void closeQuietly(Socket s) {
        if (s == null) return;
        try {
            s.close();
        } catch (Throwable ignored) {
        }
    }
}
