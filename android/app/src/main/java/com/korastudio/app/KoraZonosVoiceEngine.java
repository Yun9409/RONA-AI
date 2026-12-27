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
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Android ZONOS3-Mini voice cloning engine powered by static ARM64 audio.cpp v0.9.9 CLI binary
 * (libaudio_cli.so) extracted into nativeLibraryDir.
 */
public final class KoraZonosVoiceEngine {
    private static final String TAG = "KoraZonosVoice";
    private static final String MODEL_SUBDIR = "voice_models/zonos3-mini";
    private static final String VOICES_SUBDIR = "voices";
    private static final int DEFAULT_SAMPLE_RATE = 44100;
    private static final int LOG_TAIL_MAX_LINES = 50;
    private static final long CLI_TIMEOUT_SECONDS = 180L;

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
            "https://raw.githubusercontent.com/0xShug0/audio.cpp/v0.9.9/model_specs/zonos3.json",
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
        return resolveNativeBinary("libaudio_cli.so") != null;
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
        final boolean binaryReady = cliBin != null;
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
            throw new IllegalStateException("목소리 모델 폴더를 생성할 수 없습니다: " + dir.getAbsolutePath());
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
            listener.onProgress("무료 목소리 모델 설치 완료", 100, 0.0, 0.0, "");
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
                cli.destroy();
                if (!cli.waitFor(300, TimeUnit.MILLISECONDS)) {
                    cli.destroyForcibly();
                }
            } catch (Throwable ignored) {
                try {
                    cli.destroyForcibly();
                } catch (Throwable ignored2) {}
            }
            activeCliProcess = null;
        }
    }

    /** Kept for lifecycle compatibility with KoraOnDevicePlugin.handleOnDestroy(). */
    public void shutdownServer() {
        stop();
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
        final File cliBin = resolveNativeBinary("libaudio_cli.so");
        if (cliBin == null) {
            throw new IllegalStateException("기기에서 바로 쓰는 목소리 실행 파일(libaudio_cli.so)이 설치되어 있지 않습니다.");
        }
        if (!isModelInstalled()) {
            throw new IllegalStateException("무료 목소리 모델(ZONOS3-Mini)이 아직 설치되지 않았습니다. 보이스 스튜디오에서 모델을 먼저 내려받아 주세요.");
        }

        // Cancel any previous synthesis or playback cleanly before entering synthLock
        stop();

        synchronized (synthLock) {
            stopRequested.set(false);

            final File voicesDir = getVoicesDir();
            if (!voicesDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                voicesDir.mkdirs();
            }
            final String safeId = sanitizeVoiceKey(rawVoiceId);
            final File refWavFile = resolveOrWriteReferenceWav(voicesDir, safeId, referenceWavBase64, referenceWavPath);
            if (refWavFile == null || !refWavFile.exists() || refWavFile.length() < 44L) {
                throw new IllegalStateException("저장된 목소리 파일을 찾을 수 없습니다. 보이스 스튜디오에서 목소리를 다시 추가해 주세요.");
            }

            final File backboneFile = new File(getModelDir(), "backbone-ptq.gguf");
            if (!backboneFile.exists() || !backboneFile.isFile()) {
                throw new IllegalStateException("무료 목소리 모델 파일(backbone-ptq.gguf)을 찾을 수 없습니다.");
            }

            if (stopRequested.get()) {
                if (listener != null) listener.onStopped();
                return;
            }

            // Single reliable execution path: one cold load via libaudio_cli.so writing directly to --out <wav>
            final byte[] wavBytes = synthesizeViaCli(cliBin, backboneFile, cleanText, refWavFile);

            if (stopRequested.get()) {
                if (listener != null) listener.onStopped();
                return;
            }
            if (wavBytes == null || wavBytes.length < 44) {
                throw new IllegalStateException("목소리 합성 결과가 비어 있습니다.");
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

    private byte[] synthesizeViaCli(
        File cliBin,
        File backboneFile,
        String text,
        File refWavFile
    ) throws Exception {
        final File outDir = new File(appContext.getCacheDir(), "zonos_out_" + System.currentTimeMillis());
        final File outWav = new File(outDir, "output.wav");
        try {
            //noinspection ResultOfMethodCallIgnored
            outDir.mkdirs();

            final int threads = Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors() / 2));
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
            cmd.add("--threads");
            cmd.add(String.valueOf(threads));
            cmd.add("--session-option");
            cmd.add("zonos3.encoder_backend=cpu");
            cmd.add("--text");
            cmd.add(text);
            cmd.add("--voice-ref");
            cmd.add(refWavFile.getAbsolutePath());
            cmd.add("--request-option");
            cmd.add("language=ko");
            cmd.add("--request-option");
            cmd.add("text_normalization=false");
            cmd.add("--out-format");
            cmd.add("pcm16");
            cmd.add("--out");
            cmd.add(outWav.getAbsolutePath());

            final ProcessBuilder pb = new ProcessBuilder(cmd);
            pb.directory(getModelDir());
            pb.redirectErrorStream(true);

            final Map<String, String> env = pb.environment();
            final String nativeLibDir = appContext.getApplicationInfo().nativeLibraryDir;
            if (nativeLibDir != null && !nativeLibDir.isEmpty()) {
                final String prevLd = env.get("LD_LIBRARY_PATH");
                env.put(
                    "LD_LIBRARY_PATH",
                    (prevLd != null && !prevLd.isEmpty()) ? (nativeLibDir + ":" + prevLd) : nativeLibDir
                );
            }
            final File cacheDir = appContext.getCacheDir();
            if (cacheDir != null) {
                env.put("TMPDIR", cacheDir.getAbsolutePath());
            }

            final Process proc = pb.start();
            activeCliProcess = proc;

            // Collect stdout/stderr asynchronously on a daemon thread so pipe never blocks
            // and the last 50 lines are always preserved even on signal termination.
            final ArrayDeque<String> logRing = new ArrayDeque<>(LOG_TAIL_MAX_LINES + 2);
            final Thread logThread = new Thread(() -> {
                try (BufferedReader br = new BufferedReader(
                    new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8)
                )) {
                    String line;
                    while ((line = br.readLine()) != null) {
                        final String trimmed = line.trim();
                        if (trimmed.isEmpty()) continue;
                        Log.d(TAG, trimmed);
                        synchronized (logRing) {
                            if (logRing.size() >= LOG_TAIL_MAX_LINES) {
                                logRing.removeFirst();
                            }
                            logRing.addLast(trimmed);
                        }
                    }
                } catch (Throwable ignored) {
                    // Stream closed on process exit/kill; keep collected lines intact
                }
            }, "zonos3-cli-log");
            logThread.setDaemon(true);
            logThread.start();

            boolean finished = false;
            try {
                finished = proc.waitFor(CLI_TIMEOUT_SECONDS, TimeUnit.SECONDS);
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            } finally {
                if (activeCliProcess == proc) {
                    activeCliProcess = null;
                }
            }

            if (!finished) {
                try {
                    proc.destroyForcibly();
                } catch (Throwable ignored) {}
                joinQuietly(logThread, 1500L);
                if (stopRequested.get()) {
                    return null;
                }
                final String logTail = formatLogTail(logRing);
                throw new IllegalStateException(
                    "목소리 생성 시간이 초과되었습니다." + (logTail.isEmpty() ? "" : "\n" + logTail)
                );
            }

            joinQuietly(logThread, 2000L);
            final int exitCode = proc.exitValue();
            final String logTail = formatLogTail(logRing);

            // Quietly treat SIGTERM(143) / SIGKILL(137) or any exit during user cancellation as normal stop
            if (stopRequested.get()) {
                return null;
            }

            if (exitCode != 0) {
                final String reason;
                if (!logTail.isEmpty()) {
                    reason = logTail;
                } else if (exitCode == 137) {
                    reason = "메모리 부족으로 시스템이 작업을 종료했습니다 (SIGKILL · 코드 137)";
                } else if (exitCode == 143) {
                    reason = "외부 종료 신호(SIGTERM · 코드 143)로 중단되었습니다";
                } else {
                    reason = "엔진 로그 없음 (종료 코드 " + exitCode + ")";
                }
                Log.e(TAG, "libaudio_cli.so failed rc=" + exitCode + "\n" + reason);
                throw new IllegalStateException("ZONOS3-Mini 합성 실패 (코드 " + exitCode + "): " + reason);
            }

            if (outWav.exists() && outWav.isFile() && outWav.length() >= 44L) {
                return readAllBytes(new FileInputStream(outWav));
            }
            throw new IllegalStateException(
                "목소리 음성 파일이 생성되지 않았습니다." + (logTail.isEmpty() ? "" : "\n" + logTail)
            );
        } finally {
            deleteRecursively(outDir);
        }
    }

    private static void joinQuietly(Thread t, long timeoutMs) {
        try {
            t.join(timeoutMs);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
    }

    private static String formatLogTail(ArrayDeque<String> ring) {
        final StringBuilder sb = new StringBuilder();
        synchronized (ring) {
            for (String line : ring) {
                if (sb.length() > 0) sb.append('\n');
                sb.append(line);
            }
        }
        return sb.toString().trim();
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
