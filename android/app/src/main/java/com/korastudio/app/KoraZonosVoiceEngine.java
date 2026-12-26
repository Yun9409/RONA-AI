package com.korastudio.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.util.Base64;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.ServerSocket;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Android on-device ZONOS3-Mini voice cloning engine powered by static ARM64 audio.cpp binaries
 * (libaudio_server.so / libaudio_cli.so) extracted into nativeLibraryDir.
 */
public final class KoraZonosVoiceEngine {
    private static final String TAG = "KoraZonosVoice";
    private static final String MODEL_SUBDIR = "voice_models/zonos3-mini";
    private static final String VOICES_SUBDIR = "voices";
    private static final int DEFAULT_SAMPLE_RATE = 44100;

    public interface DownloadProgressListener {
        void onProgress(String phase, int percent, double downloadedMb, double totalMb, String fileName);
    }

    public interface SynthesisListener {
        void onStarted(int sampleRate);
        void onCompleted();
        void onStopped();
        void onError(String message);
    }

    private static final class ModelFileSpec {
        final String fileName;
        final String url;
        final long minBytes;

        ModelFileSpec(String fileName, String url, long minBytes) {
            this.fileName = fileName;
            this.url = url;
            this.minBytes = minBytes;
        }
    }

    private static final ModelFileSpec[] ZONOS3_FILES = new ModelFileSpec[] {
        new ModelFileSpec(
            "backbone-ptq.gguf",
            "https://huggingface.co/Zyphra/ZONOS3-Mini/resolve/main/gguf/backbone-ptq.gguf",
            100L * 1024L * 1024L
        ),
        new ModelFileSpec(
            "zac-keep2.gguf",
            "https://huggingface.co/Zyphra/ZONOS3-Mini/resolve/main/gguf/zac-keep2.gguf",
            10L * 1024L * 1024L
        ),
        new ModelFileSpec(
            "spk-encoder.gguf",
            "https://huggingface.co/Zyphra/ZONOS3-Mini/resolve/main/gguf/spk-encoder.gguf",
            5L * 1024L * 1024L
        ),
        new ModelFileSpec(
            "zonos3.json",
            "https://raw.githubusercontent.com/0xShug0/audio.cpp/main/model_specs/zonos3.json",
            100L
        ),
    };

    private static final String[] REQUIRED_MODEL_FILES = new String[] {
        "backbone-ptq.gguf",
        "zac-keep2.gguf",
        "spk-encoder.gguf",
    };

    private final Context appContext;
    private final File vaultRoot;
    private final Object synthLock = new Object();
    private final AtomicBoolean stopRequested = new AtomicBoolean(false);
    private volatile AudioTrack activeTrack = null;
    private volatile Process activeCliProcess = null;
    private volatile Process serverProcess = null;
    private volatile int serverPort = 0;

    public KoraZonosVoiceEngine(Context context, File vaultRoot) {
        this.appContext = context.getApplicationContext() != null ? context.getApplicationContext() : context;
        this.vaultRoot = vaultRoot;
    }

    public File getModelDir() {
        return new File(vaultRoot, MODEL_SUBDIR);
    }

    public File getVoicesDir() {
        return new File(vaultRoot, VOICES_SUBDIR);
    }

    private File resolveNativeBinary(String soName) {
        final String nativeLibDir = appContext.getApplicationInfo().nativeLibraryDir;
        if (nativeLibDir == null || nativeLibDir.isEmpty()) return null;
        final File f = new File(nativeLibDir, soName);
        return (f.exists() && f.isFile()) ? f : null;
    }

    public boolean isBinaryReady() {
        return resolveNativeBinary("libaudio_cli.so") != null || resolveNativeBinary("libaudio_server.so") != null;
    }

    public boolean isModelInstalled() {
        final File dir = getModelDir();
        for (String name : REQUIRED_MODEL_FILES) {
            final File f = new File(dir, name);
            if (!f.exists() || !f.isFile() || f.length() < 1024L) {
                return false;
            }
        }
        return true;
    }

    public JSONObject getStatusJson(boolean downloadActive, int downloadPercent, String downloadPhase) throws Exception {
        final File dir = getModelDir();
        final File cliBin = resolveNativeBinary("libaudio_cli.so");
        final File srvBin = resolveNativeBinary("libaudio_server.so");
        final JSONArray missing = new JSONArray();
        long totalBytes = 0L;
        for (String name : REQUIRED_MODEL_FILES) {
            final File f = new File(dir, name);
            if (!f.exists() || !f.isFile() || f.length() < 1024L) {
                missing.put(name);
            } else {
                totalBytes += f.length();
            }
        }
        final boolean installed = missing.length() == 0;
        final boolean binaryReady = cliBin != null || srvBin != null;
        final JSONObject obj = new JSONObject();
        obj.put("available", binaryReady);
        obj.put("binaryReady", binaryReady);
        obj.put("cliBinaryReady", cliBin != null);
        obj.put("serverBinaryReady", srvBin != null);
        obj.put("installed", installed);
        obj.put("ready", binaryReady && installed);
        obj.put("modelDir", dir.getAbsolutePath());
        obj.put("missingFiles", missing);
        obj.put("totalBytes", totalBytes);
        final JSONObject dl = new JSONObject();
        dl.put("active", downloadActive);
        dl.put("percent", Math.max(0, Math.min(100, downloadPercent)));
        dl.put("phase", downloadPhase != null ? downloadPhase : "");
        obj.put("activeDownload", dl);
        return obj;
    }

    public void downloadModels(AtomicBoolean cancelFlag, DownloadProgressListener listener) throws Exception {
        final File dir = getModelDir();
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IllegalStateException("ZONOS3 모델 폴더를 생성할 수 없습니다: " + dir.getAbsolutePath());
        }
        final int totalFiles = ZONOS3_FILES.length;
        for (int i = 0; i < totalFiles; i++) {
            if (cancelFlag.get()) {
                throw new IllegalStateException("모델 다운로드가 취소되었습니다.");
            }
            final ModelFileSpec spec = ZONOS3_FILES[i];
            final File dest = new File(dir, spec.fileName);
            if (dest.exists() && dest.isFile() && dest.length() >= spec.minBytes) {
                final int pct = (int) Math.round(((i + 1) * 100.0) / totalFiles);
                if (listener != null) {
                    listener.onProgress(spec.fileName + " 이미 설치됨", pct, dest.length() / (1024.0 * 1024.0), dest.length() / (1024.0 * 1024.0), spec.fileName);
                }
                continue;
            }
            final int fileIdx = i;
            downloadSingleFileWithRedirects(spec, dest, cancelFlag, (received, total) -> {
                if (listener == null) return;
                final double fileFrac = total > 0 ? Math.min(1.0, (double) received / (double) total) : 0.0;
                final int overallPct = (int) Math.min(99, Math.round(((fileIdx + fileFrac) * 100.0) / totalFiles));
                final double dlMb = received / (1024.0 * 1024.0);
                final double totMb = total > 0 ? total / (1024.0 * 1024.0) : 0.0;
                listener.onProgress(
                    spec.fileName + " 내려받는 중 (" + (fileIdx + 1) + "/" + totalFiles + ")",
                    overallPct,
                    dlMb,
                    totMb,
                    spec.fileName
                );
            });
        }
        if (listener != null) {
            listener.onProgress("ZONOS3-Mini 설치 완료", 100, 0.0, 0.0, "");
        }
    }

    private interface ByteProgressCallback {
        void onBytes(long received, long total);
    }

    private void downloadSingleFileWithRedirects(
        ModelFileSpec spec,
        File destFile,
        AtomicBoolean cancelFlag,
        ByteProgressCallback cb
    ) throws Exception {
        final File partFile = new File(destFile.getParentFile(), spec.fileName + ".part");
        HttpURLConnection conn = null;
        try {
            String currentUrl = spec.url;
            int status = -1;
            for (int hop = 0; hop < 8; hop++) {
                if (cancelFlag.get()) {
                    throw new IllegalStateException("모델 다운로드가 취소되었습니다.");
                }
                final URL u = new URL(currentUrl);
                conn = (HttpURLConnection) u.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(60000);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("User-Agent", "RONA-Android-Zonos3/1.0");
                status = conn.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    final String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.trim().isEmpty()) {
                        throw new IllegalStateException("리다이렉트 위치 헤더가 비어 있습니다: " + spec.fileName);
                    }
                    currentUrl = new URL(u, loc.trim()).toString();
                    continue;
                }
                break;
            }
            if (conn == null || status < 200 || status >= 300) {
                throw new IllegalStateException(spec.fileName + " 다운로드 실패 (HTTP " + status + ")");
            }
            long totalLen = -1L;
            final String clHeader = conn.getHeaderField("Content-Length");
            if (clHeader != null) {
                try {
                    totalLen = Long.parseLong(clHeader.trim());
                } catch (NumberFormatException ignored) {}
            }
            long received = 0L;
            long lastEmit = 0L;
            try (InputStream is = new BufferedInputStream(conn.getInputStream(), 65536);
                 FileOutputStream fos = new FileOutputStream(partFile)) {
                final byte[] buf = new byte[65536];
                int n;
                while ((n = is.read(buf)) >= 0) {
                    if (cancelFlag.get()) {
                        throw new IllegalStateException("모델 다운로드가 취소되었습니다.");
                    }
                    if (n == 0) continue;
                    fos.write(buf, 0, n);
                    received += n;
                    final long now = System.currentTimeMillis();
                    if (now - lastEmit >= 250L || (totalLen > 0 && received >= totalLen)) {
                        lastEmit = now;
                        if (cb != null) cb.onBytes(received, totalLen);
                    }
                }
                fos.flush();
            }
            if (totalLen > 0 && received != totalLen) {
                throw new IllegalStateException(spec.fileName + " 크기 불일치 (" + received + "/" + totalLen + ")");
            }
            if (received < spec.minBytes) {
                throw new IllegalStateException(spec.fileName + " 파일 크기가 너무 작습니다 (" + received + " bytes)");
            }
            if (destFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                destFile.delete();
            }
            if (!partFile.renameTo(destFile)) {
                throw new IllegalStateException(spec.fileName + " 저장 파일 이동에 실패했습니다.");
            }
        } catch (Exception e) {
            if (partFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                partFile.delete();
            }
            throw e;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    public void stop() {
        stopRequested.set(true);
        final AudioTrack track = activeTrack;
        if (track != null) {
            try {
                track.pause();
                track.flush();
                track.stop();
            } catch (Throwable ignored) {}
            try {
                track.release();
            } catch (Throwable ignored) {}
            activeTrack = null;
        }
        final Process cli = activeCliProcess;
        if (cli != null) {
            try {
                cli.destroyForcibly();
            } catch (Throwable ignored) {}
            activeCliProcess = null;
        }
    }

    public void shutdownServer() {
        final Process srv = serverProcess;
        serverProcess = null;
        serverPort = 0;
        if (srv != null) {
            try {
                srv.destroyForcibly();
            } catch (Throwable ignored) {}
        }
    }

    public void synthesizeAndPlay(
        String text,
        String rawVoiceId,
        String referenceWavBase64,
        String referenceWavPath,
        float speed,
        SynthesisListener listener
    ) throws Exception {
        final String cleanText = text != null ? text.trim() : "";
        if (cleanText.isEmpty()) {
            if (listener != null) listener.onCompleted();
            return;
        }
        if (!isBinaryReady()) {
            throw new IllegalStateException("안드로이드 온디바이스 ZONOS3-Mini 실행 바이너리가 설치되어 있지 않습니다.");
        }
        if (!isModelInstalled()) {
            throw new IllegalStateException("모바일 온디바이스 ZONOS3-Mini 무료 복제 모델이 아직 설치되지 않았습니다. 보이스 스튜디오 구역 1에서 모델을 설치해 주세요.");
        }

        stop();
        stopRequested.set(false);

        synchronized (synthLock) {
            final File voicesDir = getVoicesDir();
            if (!voicesDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                voicesDir.mkdirs();
            }
            final String safeId = sanitizeVoiceKey(rawVoiceId);
            final File refWavFile = resolveOrWriteReferenceWav(voicesDir, safeId, referenceWavBase64, referenceWavPath);
            if (refWavFile == null || !refWavFile.exists() || refWavFile.length() < 44L) {
                throw new IllegalStateException("복제할 레퍼런스 WAV 음성 파일을 찾을 수 없습니다. 보이스 스튜디오에서 음성을 다시 등록해 주세요.");
            }

            final File backboneFile = new File(getModelDir(), "backbone-ptq.gguf");
            final File embCacheFile = new File(voicesDir, safeId + ".embedding.npy");

            // Cache speaker embedding once per voice so subsequent lines synthesize much faster
            if (!embCacheFile.exists() || embCacheFile.length() < 64L) {
                extractSpeakerEmbeddingBestEffort(backboneFile, refWavFile, embCacheFile);
            }

            if (stopRequested.get()) {
                if (listener != null) listener.onStopped();
                return;
            }

            byte[] wavBytes = null;
            // Try persistent local server first for low latency; fall back to crash-isolated CLI
            final File srvBin = resolveNativeBinary("libaudio_server.so");
            if (srvBin != null) {
                try {
                    wavBytes = synthesizeViaPersistentServer(
                        srvBin,
                        backboneFile,
                        voicesDir,
                        cleanText,
                        refWavFile,
                        embCacheFile.exists() ? embCacheFile : null,
                        speed
                    );
                } catch (Throwable srvErr) {
                    Log.w(TAG, "libaudio_server.so failed, falling back to libaudio_cli.so: " + srvErr.getMessage());
                    shutdownServer();
                }
            }
            if ((wavBytes == null || wavBytes.length < 44) && !stopRequested.get()) {
                final File cliBin = resolveNativeBinary("libaudio_cli.so");
                if (cliBin == null) {
                    throw new IllegalStateException("ZONOS3-Mini 음성 합성 엔진(libaudio_cli.so)을 찾을 수 없습니다.");
                }
                wavBytes = synthesizeViaCli(
                    cliBin,
                    backboneFile,
                    cleanText,
                    refWavFile,
                    embCacheFile.exists() ? embCacheFile : null
                );
            }

            if (stopRequested.get()) {
                if (listener != null) listener.onStopped();
                return;
            }
            if (wavBytes == null || wavBytes.length < 44) {
                throw new IllegalStateException("ZONOS3-Mini 음성 합성 결과가 비어 있습니다.");
            }

            playWavWithAudioTrack(wavBytes, listener);
        }
    }

    private static String sanitizeVoiceKey(String raw) {
        final String base = (raw != null ? raw.trim() : "").replaceAll("[^a-zA-Z0-9_-]+", "_");
        return base.isEmpty() ? "default_voice" : base.substring(0, Math.min(48, base.length()));
    }

    private File resolveOrWriteReferenceWav(
        File voicesDir,
        String safeId,
        String wavBase64,
        String existingPath
    ) throws Exception {
        if (existingPath != null && !existingPath.trim().isEmpty()) {
            final File existing = new File(existingPath.trim());
            if (existing.exists() && existing.isFile() && existing.length() >= 44L) {
                return existing;
            }
        }
        final File target = new File(voicesDir, safeId + ".wav");
        if (wavBase64 != null && !wavBase64.trim().isEmpty()) {
            final String cleanB64 = wavBase64.contains(",")
                ? wavBase64.substring(wavBase64.indexOf(',') + 1).trim()
                : wavBase64.trim();
            final byte[] bytes = Base64.decode(cleanB64, Base64.DEFAULT);
            if (bytes != null && bytes.length >= 44) {
                try (FileOutputStream fos = new FileOutputStream(target)) {
                    fos.write(bytes);
                    fos.flush();
                }
                return target;
            }
        }
        return target.exists() ? target : null;
    }

    private void extractSpeakerEmbeddingBestEffort(File backboneFile, File refWavFile, File targetEmbFile) {
        final File cliBin = resolveNativeBinary("libaudio_cli.so");
        if (cliBin == null) return;
        final File tmpDir = new File(appContext.getCacheDir(), "zonos_emb_" + System.currentTimeMillis());
        try {
            //noinspection ResultOfMethodCallIgnored
            tmpDir.mkdirs();
            final List<String> cmd = Arrays.asList(
                cliBin.getAbsolutePath(),
                "--task", "clon",
                "--family", "zonos3",
                "--model", backboneFile.getAbsolutePath(),
                "--backend", "cpu",
                "--voice-ref", refWavFile.getAbsolutePath(),
                "--request-option", "encode_reference_only=true",
                "--out-dir", tmpDir.getAbsolutePath()
            );
            final ProcessBuilder pb = new ProcessBuilder(cmd);
            pb.directory(getModelDir());
            pb.redirectErrorStream(true);
            final Process proc = pb.start();
            activeCliProcess = proc;
            final String output = drainStream(proc.getInputStream());
            final boolean finished = proc.waitFor(90, TimeUnit.SECONDS);
            activeCliProcess = null;
            if (!finished) {
                proc.destroyForcibly();
                return;
            }
            if (proc.exitValue() != 0) {
                Log.w(TAG, "Speaker embedding pre-cache skipped (rc=" + proc.exitValue() + "): " + output);
                return;
            }
            File found = new File(tmpDir, "zonos3_speaker_embedding.npy");
            if (!found.exists()) {
                final File[] files = tmpDir.listFiles();
                if (files != null) {
                    for (File f : files) {
                        if (f.getName().toLowerCase(Locale.ROOT).endsWith(".npy")) {
                            found = f;
                            break;
                        }
                    }
                }
            }
            if (found.exists() && found.length() >= 64L) {
                copyFile(found, targetEmbFile);
            }
        } catch (Throwable t) {
            Log.w(TAG, "Speaker embedding cache error: " + t.getMessage());
        } finally {
            deleteRecursively(tmpDir);
        }
    }

    private int ensurePersistentServer(File srvBin, File backboneFile, File voicesDir) throws Exception {
        if (serverProcess != null && serverProcess.isAlive() && serverPort > 0) {
            return serverPort;
        }
        shutdownServer();
        int port;
        try (ServerSocket ss = new ServerSocket(0)) {
            port = ss.getLocalPort();
        }
        final File cfgFile = new File(appContext.getCacheDir(), "zonos3-server-" + port + ".json");
        final JSONObject sessionOpts = new JSONObject();
        sessionOpts.put("zonos3.voice_cache_slots", 4);
        sessionOpts.put("zonos3.encoder_backend", "cpu");
        final JSONObject modelEntry = new JSONObject();
        modelEntry.put("id", "zonos3");
        modelEntry.put("family", "zonos3");
        modelEntry.put("model", backboneFile.getAbsolutePath());
        modelEntry.put("backend", "cpu");
        modelEntry.put("session_options", sessionOpts);
        final JSONObject cfgRoot = new JSONObject();
        cfgRoot.put("models", new JSONArray().put(modelEntry));
        try (FileOutputStream fos = new FileOutputStream(cfgFile)) {
            fos.write(cfgRoot.toString(2).getBytes(StandardCharsets.UTF_8));
        }

        final int threads = Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors() / 2));
        final List<String> cmd = Arrays.asList(
            srvBin.getAbsolutePath(),
            "--host", "127.0.0.1",
            "--port", String.valueOf(port),
            "--no-ui",
            "--backend", "cpu",
            "--threads", String.valueOf(threads),
            "--voice-dir", voicesDir.getAbsolutePath(),
            "--model", backboneFile.getAbsolutePath(),
            "--family", "zonos3",
            "--config", cfgFile.getAbsolutePath()
        );
        final ProcessBuilder pb = new ProcessBuilder(cmd);
        pb.directory(getModelDir());
        pb.redirectErrorStream(true);
        final Process proc = pb.start();
        serverProcess = proc;
        serverPort = port;
        // Drain server logs in background so pipe never blocks
        new Thread(() -> {
            try {
                drainStream(proc.getInputStream());
            } catch (Throwable ignored) {}
        }, "zonos3-srv-log").start();

        final long deadline = System.currentTimeMillis() + 20_000L;
        while (System.currentTimeMillis() < deadline) {
            if (!proc.isAlive() || stopRequested.get()) {
                shutdownServer();
                throw new IllegalStateException("ZONOS3-Mini 내부 서버 프로세스가 조기 종료되었습니다.");
            }
            if (isServerHealthy(port)) {
                return port;
            }
            Thread.sleep(250L);
        }
        shutdownServer();
        throw new IllegalStateException("ZONOS3-Mini 내부 서버 준비 시간 초과");
    }

    private boolean isServerHealthy(int port) {
        for (String path : new String[] { "/health", "/v1/models" }) {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL("http://127.0.0.1:" + port + path).openConnection();
                c.setConnectTimeout(1000);
                c.setReadTimeout(1000);
                c.setRequestMethod("GET");
                final int code = c.getResponseCode();
                if (code >= 200 && code < 400) return true;
            } catch (Throwable ignored) {
            } finally {
                if (c != null) c.disconnect();
            }
        }
        return false;
    }

    private byte[] synthesizeViaPersistentServer(
        File srvBin,
        File backboneFile,
        File voicesDir,
        String text,
        File refWavFile,
        File embFile,
        float speed
    ) throws Exception {
        final int port = ensurePersistentServer(srvBin, backboneFile, voicesDir);
        final JSONObject options = new JSONObject();
        options.put("language", "ko");
        options.put("text_normalization", "false");
        if (embFile != null && embFile.exists()) {
            options.put("speaker_embedding_file", embFile.getAbsolutePath());
        }
        final JSONObject payload = new JSONObject();
        payload.put("model", "zonos3");
        payload.put("input", text);
        payload.put("text", text);
        payload.put("response_format", "wav");
        payload.put("voice_ref", refWavFile.getAbsolutePath());
        if (speed > 0.4f && speed < 2.1f) {
            payload.put("speed", speed);
        }
        payload.put("options", options);
        final byte[] reqBody = payload.toString().getBytes(StandardCharsets.UTF_8);

        for (String endpoint : new String[] { "/v1/audio/speech", "/synthesize" }) {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL("http://127.0.0.1:" + port + endpoint).openConnection();
                c.setConnectTimeout(5000);
                c.setReadTimeout(120_000);
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                try (OutputStream os = c.getOutputStream()) {
                    os.write(reqBody);
                    os.flush();
                }
                final int code = c.getResponseCode();
                if (code == 404) continue;
                if (code < 200 || code >= 300) {
                    final String err = c.getErrorStream() != null ? drainStream(c.getErrorStream()) : "";
                    throw new IllegalStateException("서버 합성 오류 (" + code + "): " + err);
                }
                final byte[] respBytes = readAllBytes(c.getInputStream());
                final String ct = c.getContentType() != null ? c.getContentType().toLowerCase(Locale.ROOT) : "";
                if (ct.contains("application/json")) {
                    final JSONObject j = new JSONObject(new String(respBytes, StandardCharsets.UTF_8));
                    final String b64 = j.optString("audioBase64", j.optString("audio", ""));
                    if (!b64.isEmpty()) {
                        return Base64.decode(b64, Base64.DEFAULT);
                    }
                    throw new IllegalStateException("서버가 빈 오디오 응답을 반환했습니다.");
                }
                return respBytes;
            } finally {
                if (c != null) c.disconnect();
            }
        }
        throw new IllegalStateException("ZONOS3-Mini 서버 합성 엔드포인트를 찾지 못했습니다.");
    }

    private byte[] synthesizeViaCli(
        File cliBin,
        File backboneFile,
        String text,
        File refWavFile,
        File embFile
    ) throws Exception {
        final File outDir = new File(appContext.getCacheDir(), "zonos_out_" + System.currentTimeMillis());
        try {
            //noinspection ResultOfMethodCallIgnored
            outDir.mkdirs();
            final List<String> cmd = new ArrayList<>();
            cmd.add(cliBin.getAbsolutePath());
            cmd.add("--task");
            cmd.add("clon");
            cmd.add("--family");
            cmd.add("zonos3");
            cmd.add("--model");
            cmd.add(backboneFile.getAbsolutePath());
            cmd.add("--backend");
            cmd.add("cpu");
            cmd.add("--text");
            cmd.add(text);
            cmd.add("--request-option");
            cmd.add("language=ko");
            cmd.add("--request-option");
            cmd.add("text_normalization=false");
            if (embFile != null && embFile.exists() && embFile.length() >= 64L) {
                cmd.add("--request-option");
                cmd.add("speaker_embedding_file=" + embFile.getAbsolutePath());
            } else {
                cmd.add("--voice-ref");
                cmd.add(refWavFile.getAbsolutePath());
            }
            cmd.add("--out-dir");
            cmd.add(outDir.getAbsolutePath());

            final ProcessBuilder pb = new ProcessBuilder(cmd);
            pb.directory(getModelDir());
            pb.redirectErrorStream(true);
            final Process proc = pb.start();
            activeCliProcess = proc;
            final String log = drainStream(proc.getInputStream());
            final boolean finished = proc.waitFor(120, TimeUnit.SECONDS);
            activeCliProcess = null;
            if (!finished) {
                proc.destroyForcibly();
                throw new IllegalStateException("ZONOS3-Mini 음성 합성 시간이 초과되었습니다.");
            }
            if (proc.exitValue() != 0) {
                throw new IllegalStateException("ZONOS3-Mini 합성 실패 (코드 " + proc.exitValue() + "): " + log.trim());
            }
            final File[] files = outDir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (f.getName().toLowerCase(Locale.ROOT).endsWith(".wav") && f.length() >= 44L) {
                        return readAllBytes(new FileInputStream(f));
                    }
                }
            }
            throw new IllegalStateException("ZONOS3-Mini 엔진이 WAV 출력 파일을 생성하지 않았습니다.");
        } finally {
            deleteRecursively(outDir);
        }
    }

    private void playWavWithAudioTrack(byte[] wavBytes, SynthesisListener listener) throws Exception {
        int sampleRate = DEFAULT_SAMPLE_RATE;
        int channels = 1;
        int bitsPerSample = 16;
        int audioFormatCode = 1;
        int dataOffset = 44;
        int dataSize = Math.max(0, wavBytes.length - 44);

        if (wavBytes.length >= 44
            && wavBytes[0] == 'R' && wavBytes[1] == 'I' && wavBytes[2] == 'F' && wavBytes[3] == 'F'
            && wavBytes[8] == 'W' && wavBytes[9] == 'A' && wavBytes[10] == 'V' && wavBytes[11] == 'E') {
            final ByteBuffer bb = ByteBuffer.wrap(wavBytes).order(ByteOrder.LITTLE_ENDIAN);
            int offset = 12;
            while (offset + 8 <= wavBytes.length) {
                final String chunkId = new String(wavBytes, offset, 4, StandardCharsets.US_ASCII);
                final int chunkSize = bb.getInt(offset + 4);
                final int bodyStart = offset + 8;
                if ("fmt ".equals(chunkId) && chunkSize >= 16 && bodyStart + 16 <= wavBytes.length) {
                    audioFormatCode = bb.getShort(bodyStart) & 0xFFFF;
                    channels = Math.max(1, bb.getShort(bodyStart + 2) & 0xFFFF);
                    sampleRate = Math.max(8000, bb.getInt(bodyStart + 4));
                    bitsPerSample = Math.max(8, bb.getShort(bodyStart + 14) & 0xFFFF);
                } else if ("data".equals(chunkId)) {
                    dataOffset = bodyStart;
                    dataSize = Math.min(Math.max(0, chunkSize), wavBytes.length - bodyStart);
                    break;
                }
                offset = bodyStart + Math.max(0, chunkSize) + (chunkSize & 1);
            }
        }

        final byte[] pcm16Bytes;
        if (audioFormatCode == 3 && bitsPerSample == 32) {
            // Convert IEEE float32 WAV to PCM_16BIT
            final int sampleCount = dataSize / 4;
            pcm16Bytes = new byte[sampleCount * 2];
            final ByteBuffer inBb = ByteBuffer.wrap(wavBytes, dataOffset, sampleCount * 4).order(ByteOrder.LITTLE_ENDIAN);
            final ByteBuffer outBb = ByteBuffer.wrap(pcm16Bytes).order(ByteOrder.LITTLE_ENDIAN);
            for (int i = 0; i < sampleCount; i++) {
                final float v = Math.max(-1.0f, Math.min(1.0f, inBb.getFloat()));
                outBb.putShort((short) Math.round(v * 32767.0f));
            }
        } else {
            pcm16Bytes = Arrays.copyOfRange(wavBytes, dataOffset, Math.min(wavBytes.length, dataOffset + dataSize));
        }

        final int channelMask = channels >= 2 ? AudioFormat.CHANNEL_OUT_STEREO : AudioFormat.CHANNEL_OUT_MONO;
        final int minBuf = AudioTrack.getMinBufferSize(sampleRate, channelMask, AudioFormat.ENCODING_PCM_16BIT);
        final int bufferBytes = Math.max(Math.max(minBuf, 8192), 16384);

        final AudioTrack track = new AudioTrack.Builder()
            .setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build())
            .setAudioFormat(new AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(sampleRate)
                .setChannelMask(channelMask)
                .build())
            .setTransferMode(AudioTrack.MODE_STREAM)
            .setBufferSizeInBytes(bufferBytes)
            .build();

        activeTrack = track;
        try {
            track.play();
            if (listener != null) listener.onStarted(sampleRate);
            int written = 0;
            while (written < pcm16Bytes.length && !stopRequested.get()) {
                final int chunk = Math.min(8192, pcm16Bytes.length - written);
                final int n = track.write(pcm16Bytes, written, chunk);
                if (n <= 0) break;
                written += n;
            }
            if (stopRequested.get()) {
                if (listener != null) listener.onStopped();
            } else {
                // Allow hardware audio buffer tail to drain cleanly
                try {
                    Thread.sleep(160L);
                } catch (InterruptedException ignored) {}
                if (listener != null) listener.onCompleted();
            }
        } finally {
            if (activeTrack == track) {
                activeTrack = null;
            }
            try {
                track.stop();
            } catch (Throwable ignored) {}
            try {
                track.release();
            } catch (Throwable ignored) {}
        }
    }

    private static String drainStream(InputStream is) {
        try (InputStream in = is) {
            final byte[] bytes = readAllBytes(in);
            return new String(bytes, StandardCharsets.UTF_8);
        } catch (Throwable t) {
            return "";
        }
    }

    private static byte[] readAllBytes(InputStream is) throws Exception {
        try (InputStream in = is; ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            final byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) >= 0) {
                if (n > 0) bos.write(buf, 0, n);
            }
            return bos.toByteArray();
        }
    }

    private static void copyFile(File src, File dst) throws Exception {
        try (FileInputStream fis = new FileInputStream(src);
             FileOutputStream fos = new FileOutputStream(dst)) {
            final byte[] buf = new byte[16384];
            int n;
            while ((n = fis.read(buf)) >= 0) {
                if (n > 0) fos.write(buf, 0, n);
            }
            fos.flush();
        }
    }

    private static void deleteRecursively(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            final File[] kids = f.listFiles();
            if (kids != null) {
                for (File k : kids) deleteRecursively(k);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}
