package com.korastudio.app;

import android.app.ActivityManager;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.util.Base64;
import android.util.Log;
import com.google.ai.edge.litert.Accelerator;
import com.google.ai.edge.litert.CompiledModel;
import com.google.ai.edge.litert.Environment;
import com.google.ai.edge.litert.TensorBuffer;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * On-device Neodragon 320x512 video generation engine.
 *
 * Architecture:
 * - Backend adapter interface ({@link NeodragonBackend}) cleanly separates runtime execution
 *   so LiteRT CPU (.tflite) runs immediately while QAIRT/Hexagon NPU
 *   compiled context binaries can plug into the same contract.
 * - LiteRT GPU delegate is intentionally never used because Neodragon uses 5D (B,C,T,H,W)
 *   latents that fail rank-4 GPU delegate constraints.
 * - Each .tflite graph is loaded, executed, and immediately closed sequentially to stay
 *   within mobile RAM limits.
 */
final class NeodragonVideoEngine {

    static final int VIDEO_HEIGHT = 320;
    static final int VIDEO_WIDTH = 512;
    static final int LATENT_C = 16;
    static final int LATENT_H = VIDEO_HEIGHT / 8; // 40
    static final int LATENT_W = VIDEO_WIDTH / 8;  // 64
    static final int VIDEO_FRAMES = 9;            // 1 chunk: 2 latent units -> 9 decoded frames
    static final int FRAMES_PER_EXTRA_CHUNK = 8;  // Each chained chunk appends 8 new frames (1 + 8 * chunks)
    static final int NATIVE_MAX_FPS = 8;          // Native Neodragon generation FPS ceiling (decoupled from output FPS)

    /**
     * Computes Neodragon's native generation FPS, capped at {@link #NATIVE_MAX_FPS} so high-FPS outputs
     * (e.g. 24/30/60fps) do not explode autoregressive chunk counts and drift.
     */
    static int computeGenerationFps(int outputFps) {
        int safeOut = outputFps > 0 ? outputFps : NATIVE_MAX_FPS;
        return Math.max(1, Math.min(NATIVE_MAX_FPS, safeOut));
    }

    /**
     * Maps requested output frame count at {@code outputFps} to the native generation frame count
     * at {@code computeGenerationFps(outputFps)}. When {@code outputFps <= NATIVE_MAX_FPS}, returns
     * {@code outputTargetFrames} 1:1 with no interpolation.
     */
    static int computeGenerationTargetFrames(int outputTargetFrames, int outputFps) {
        int safeOutFrames = Math.max(1, outputTargetFrames);
        int safeOutFps = outputFps > 0 ? outputFps : NATIVE_MAX_FPS;
        int genFps = computeGenerationFps(safeOutFps);
        if (safeOutFps <= genFps || safeOutFrames <= 1) {
            return safeOutFrames;
        }
        int genFrames = (int) Math.ceil(((double) safeOutFrames * (double) genFps) / (double) safeOutFps) + 1;
        return Math.min(safeOutFrames, Math.max(2, genFrames));
    }

    /**
     * Computes the actual autoregressive chunk count after FPS decoupling.
     */
    static int computeDecoupledChunkCount(int outputTargetFrames, int outputFps) {
        return computeChunkCount(computeGenerationTargetFrames(outputTargetFrames, outputFps));
    }

    /**
     * Computes the exact number of Neodragon chunks (1 + 8*k generated frames) needed
     * to cover {@code targetFrames} without any hard upper cap.
     * Trailing surplus frames beyond {@code targetFrames} are trimmed during streaming write.
     */
    static int computeChunkCount(int targetFrames) {
        int safeTarget = Math.max(1, targetFrames);
        if (safeTarget <= VIDEO_FRAMES) return 1;
        return 1 + (safeTarget - VIDEO_FRAMES + FRAMES_PER_EXTRA_CHUNK - 1) / FRAMES_PER_EXTRA_CHUNK;
    }

    /**
     * Total raw frames decoded across all chunks (1 + 8 * chunks) before trimming to targetFrames.
     */
    static int computeGeneratedFrameCount(int targetFrames) {
        return 1 + computeChunkCount(targetFrames) * FRAMES_PER_EXTRA_CHUNK;
    }

    /**
     * Preserves the exact requested frame count (>= 1) without clamping or shrinking.
     */
    static int snapFrameCount(int targetFrames) {
        return Math.max(1, targetFrames);
    }

    /**
     * Computes how many frames a given 0-based chunk index writes before reaching targetFrames.
     */
    static int computeFramesWrittenInChunk(int chunkIndex, int targetFrames) {
        int safeTarget = Math.max(1, targetFrames);
        int priorFrames = chunkIndex <= 0 ? 0 : (1 + chunkIndex * FRAMES_PER_EXTRA_CHUNK);
        int remaining = Math.max(0, safeTarget - priorFrames);
        int chunkCapacity = chunkIndex <= 0 ? VIDEO_FRAMES : FRAMES_PER_EXTRA_CHUNK;
        return Math.min(chunkCapacity, remaining);
    }

    static final class CropRect {
        final int left;
        final int top;
        final int width;
        final int height;

        CropRect(int left, int top, int width, int height) {
            this.left = left;
            this.top = top;
            this.width = width;
            this.height = height;
        }
    }

    /**
     * Computes even-aligned reverse-crop coordinates from contain-pad placement
     * so padded letterbox/pillarbox bars are removed right after VAE decode.
     * Returns null when the image already fills the full canvas.
     */
    static CropRect computeReverseCropRect(FitPlacement place, int canvasW, int canvasH) {
        if (place == null || canvasW < 16 || canvasH < 16) return null;
        int rawW = Math.max(16, Math.min(canvasW, place.dstRight - place.dstLeft));
        int rawH = Math.max(16, Math.min(canvasH, place.dstBottom - place.dstTop));
        if (rawW >= canvasW - 1 && rawH >= canvasH - 1) {
            return null;
        }
        int evenW = Math.max(16, rawW & ~1);
        int evenH = Math.max(16, rawH & ~1);
        int left = Math.max(0, Math.min(canvasW - evenW, place.dstLeft + (rawW - evenW) / 2));
        int top = Math.max(0, Math.min(canvasH - evenH, place.dstTop + (rawH - evenH) / 2));
        return new CropRect(left, top, evenW, evenH);
    }

    private static final float VAE_SCALE_FACTOR = 0.5430f;
    private static final float VAE_SHIFT_FACTOR = 0.1490f;
    private static final float VAE_VIDEO_SCALE_FACTOR = 0.3031f;
    private static final float VAE_VIDEO_SHIFT_FACTOR = -0.2343f;
    private static final float SSD1B_VAE_SCALE_FACTOR = 0.13025f;
    private static final double PYRAMID_GAMMA = 1.0 / 3.0;
    private static final int PYRAMID_STAGES = 3;
    private static final int NUM_TRAIN_TIMESTEPS = 1000;
    private static final int[] SSD1B_TIMESTEPS = new int[] { 999, 749, 499, 249 };
    private static final String DEFAULT_PROMPT_MODIFIER =
        ", cinematic, realistic textures, high detail, natural colours";

    interface ProgressListener {
        void onProgress(String stage, String phase, int percent, int step, int totalSteps);
    }

    interface ChunkProgressListener {
        void onChunkProgress(int chunkIndex, int totalChunks, int framesDone, int targetFrames);
    }

    interface FrameSink {
        void acceptFrame(Bitmap frame, int frameIndex, int totalFrames) throws IOException;
    }

    interface DiagnosticsListener {
        void onStageTiming(long teMs, long ditMs, int ditSteps, long vaeMs, String logLine);
    }

    static final class StageTimings {
        long teMs;
        long ditMs;
        int ditSteps;
        long vaeMs;
        long encodeMs;
        int chunkCount;
    }

    static final class Request {
        final String prompt;
        final String inputMode; // "t2v" or "i2v"
        final String initImageBase64;
        final String fitMode; // "contain_pad" (default safe pad + reverse-crop) or "crop_frame"
        final String padColorHex;
        final int fps;
        final int targetFrames;
        final int steps;
        final float cfgScale;
        final String negativePrompt;
        final long seed;
        final String preferredBackend; // "auto", "litert_cpu", "qairt_htp"
        final ModelPaths paths;
        final File outputMp4;

        Request(
            String prompt,
            String inputMode,
            String initImageBase64,
            int fps,
            long seed,
            String preferredBackend,
            ModelPaths paths,
            File outputMp4
        ) {
            this(prompt, inputMode, initImageBase64, "contain_pad", "#000000", fps, VIDEO_FRAMES, 3, 1.0f, "", seed, preferredBackend, paths, outputMp4);
        }

        Request(
            String prompt,
            String inputMode,
            String initImageBase64,
            String fitMode,
            String padColorHex,
            int fps,
            long seed,
            String preferredBackend,
            ModelPaths paths,
            File outputMp4
        ) {
            this(prompt, inputMode, initImageBase64, fitMode, padColorHex, fps, VIDEO_FRAMES, 3, 1.0f, "", seed, preferredBackend, paths, outputMp4);
        }

        Request(
            String prompt,
            String inputMode,
            String initImageBase64,
            String fitMode,
            String padColorHex,
            int fps,
            int targetFrames,
            long seed,
            String preferredBackend,
            ModelPaths paths,
            File outputMp4
        ) {
            this(prompt, inputMode, initImageBase64, fitMode, padColorHex, fps, targetFrames, 3, 1.0f, "", seed, preferredBackend, paths, outputMp4);
        }

        Request(
            String prompt,
            String inputMode,
            String initImageBase64,
            String fitMode,
            String padColorHex,
            int fps,
            int targetFrames,
            int steps,
            float cfgScale,
            String negativePrompt,
            long seed,
            String preferredBackend,
            ModelPaths paths,
            File outputMp4
        ) {
            this.prompt = prompt != null ? prompt.trim() : "";
            this.inputMode = "i2v".equalsIgnoreCase(inputMode) ? "i2v" : "t2v";
            this.initImageBase64 = initImageBase64 != null ? initImageBase64.trim() : "";
            this.fitMode = "crop_frame".equalsIgnoreCase(fitMode) ? "crop_frame" : "contain_pad";
            this.padColorHex = (padColorHex != null && !padColorHex.trim().isEmpty()) ? padColorHex.trim() : "#000000";
            this.fps = Math.max(1, Math.min(240, fps > 0 ? fps : 8));
            this.targetFrames = Math.max(1, targetFrames > 0 ? targetFrames : VIDEO_FRAMES);
            this.steps = Math.max(PYRAMID_STAGES, Math.min(60, steps > 0 ? steps : PYRAMID_STAGES));
            this.cfgScale = (Float.isNaN(cfgScale) || Float.isInfinite(cfgScale))
                ? 1.0f
                : Math.max(0.0f, Math.min(20.0f, cfgScale));
            this.negativePrompt = negativePrompt != null ? negativePrompt.trim() : "";
            this.seed = seed >= 0 ? seed : System.nanoTime();
            this.preferredBackend = preferredBackend != null ? preferredBackend.trim() : "auto";
            this.paths = paths;
            this.outputMp4 = outputMp4;
        }
    }

    static final class ModelPaths {
        final String dt5Encoder;
        final String contextAdapter;
        final String clipLEncoder;
        final String clipGEncoder;
        final String ditStage0;
        final String ditStage1;
        final String ditStage2;
        final String vaeEncoder;
        final String vaeDecoder;
        final String clipVocab;
        final String clipMerges;
        final String t5SpieceModel;
        // Optional first-frame T2V components (SSD1B)
        final String ssd1bClipL;
        final String ssd1bClipG;
        final String ssd1bUnet;
        final String ssd1bVaeDecoder;
        // Optional QAIRT/Hexagon NPU context binary directory
        final String qairtContextDir;

        ModelPaths(
            String dt5Encoder,
            String contextAdapter,
            String clipLEncoder,
            String clipGEncoder,
            String ditStage0,
            String ditStage1,
            String ditStage2,
            String vaeEncoder,
            String vaeDecoder,
            String clipVocab,
            String clipMerges,
            String t5SpieceModel,
            String ssd1bClipL,
            String ssd1bClipG,
            String ssd1bUnet,
            String ssd1bVaeDecoder,
            String qairtContextDir
        ) {
            this.dt5Encoder = safePath(dt5Encoder);
            this.contextAdapter = safePath(contextAdapter);
            this.clipLEncoder = safePath(clipLEncoder);
            this.clipGEncoder = safePath(clipGEncoder);
            this.ditStage0 = safePath(ditStage0);
            this.ditStage1 = safePath(ditStage1);
            this.ditStage2 = safePath(ditStage2);
            this.vaeEncoder = safePath(vaeEncoder);
            this.vaeDecoder = safePath(vaeDecoder);
            this.clipVocab = safePath(clipVocab);
            this.clipMerges = safePath(clipMerges);
            this.t5SpieceModel = safePath(t5SpieceModel);
            this.ssd1bClipL = safePath(ssd1bClipL);
            this.ssd1bClipG = safePath(ssd1bClipG);
            this.ssd1bUnet = safePath(ssd1bUnet);
            this.ssd1bVaeDecoder = safePath(ssd1bVaeDecoder);
            this.qairtContextDir = safePath(qairtContextDir);
        }

        private static String safePath(String p) {
            return p != null ? p.trim() : "";
        }

        boolean hasCoreLiteRtFiles() {
            return fileExists(dt5Encoder)
                && fileExists(contextAdapter)
                && fileExists(clipLEncoder)
                && fileExists(clipGEncoder)
                && fileExists(ditStage0)
                && fileExists(ditStage1)
                && fileExists(ditStage2)
                && fileExists(vaeEncoder)
                && fileExists(vaeDecoder)
                && fileExists(clipVocab)
                && fileExists(clipMerges)
                && fileExists(t5SpieceModel);
        }

        boolean hasSsd1bFiles() {
            return fileExists(ssd1bClipL)
                && fileExists(ssd1bClipG)
                && fileExists(ssd1bUnet)
                && fileExists(ssd1bVaeDecoder);
        }

        private static boolean fileExists(String path) {
            if (path == null || path.isEmpty()) return false;
            File f = new File(path);
            return f.isFile() && f.length() > 0L;
        }
    }

    static final class Result {
        final File videoFile;
        final String mimeType;
        final String backendId;
        final RonaVideoTranscoder.VideoInfo videoInfo;
        final StageTimings timings;

        Result(File videoFile, String mimeType, String backendId, RonaVideoTranscoder.VideoInfo videoInfo, StageTimings timings) {
            this.videoFile = videoFile;
            this.mimeType = mimeType;
            this.backendId = backendId;
            this.videoInfo = videoInfo;
            this.timings = timings != null ? timings : new StageTimings();
        }
    }

    static final class CancelledException extends IOException {
        CancelledException() {
            super("Neodragon 영상 생성을 중단했습니다.");
        }
    }

    /**
     * Pluggable runtime interface for Neodragon inference backends.
     */
    interface NeodragonBackend {
        String id();
        boolean isAvailable(Context ctx, ModelPaths paths);
        int generateStreaming(
            Context ctx,
            Request req,
            AtomicBoolean cancelled,
            ProgressListener listener,
            ChunkProgressListener chunkListener,
            DiagnosticsListener diagListener,
            StageTimings timings,
            FrameSink sink
        ) throws IOException;
    }

    /**
     * Future-ready QAIRT / Hexagon NPU context binary backend adapter.
     * Activates only when compiled HTP context binaries and native QNN HTP runtime are present.
     */
    static final class QairtHtpBackend implements NeodragonBackend {
        @Override
        public String id() {
            return "qairt_htp";
        }

        @Override
        public boolean isAvailable(Context ctx, ModelPaths paths) {
            if (paths == null || paths.qairtContextDir.isEmpty()) return false;
            File dir = new File(paths.qairtContextDir);
            File manifest = new File(dir, "qnn_neodragon_manifest.json");
            return dir.isDirectory() && manifest.isFile() && manifest.length() > 0L;
        }

        @Override
        public int generateStreaming(
            Context ctx,
            Request req,
            AtomicBoolean cancelled,
            ProgressListener listener,
            ChunkProgressListener chunkListener,
            DiagnosticsListener diagListener,
            StageTimings timings,
            FrameSink sink
        ) throws IOException {
            throw new IOException(
                "QAIRT Hexagon NPU 컨텍스트 바이너리 런타임이 아직 기기에 구성되지 않았습니다. LiteRT CPU 경로를 사용해 주세요."
            );
        }
    }

    /**
     * Production LiteRT 2.x CPU backend executing published litert-community/Neo_Dragon .tflite graphs.
     * Strictly uses Accelerator.CPU (never GPU delegate) to avoid 5D tensor rank-4 crashes.
     * Supports arbitrary-length multi-chunk autoregressive chaining (1 + 8*k generated, trimmed to exact
     * targetFrames), chunk-by-chunk streaming encoding with O(1) bitmap RAM, and reverse-crop
     * restoration of padded aspect ratios right after VAE decoding.
     */
    static final class LiteRtCpuBackend implements NeodragonBackend {
        @Override
        public String id() {
            return "litert_cpu";
        }

        @Override
        public boolean isAvailable(Context ctx, ModelPaths paths) {
            return paths != null && paths.hasCoreLiteRtFiles();
        }

        @Override
        public int generateStreaming(
            Context ctx,
            Request req,
            AtomicBoolean cancelled,
            ProgressListener listener,
            ChunkProgressListener chunkListener,
            DiagnosticsListener diagListener,
            StageTimings timings,
            FrameSink sink
        ) throws IOException {
            ModelPaths p = req.paths;
            if (!p.hasCoreLiteRtFiles()) {
                throw new IOException("Neodragon LiteRT 필수 모델 파일이 부족합니다.");
            }
            // Guard against accidentally wiring SSD1B CLIP encoders into Neodragon's DiT text path
            if (isSsd1bClipPath(p.clipLEncoder) || isSsd1bClipPath(p.clipGEncoder)) {
                throw new IOException(
                    "Neodragon DiT 전용 CLIP 인코더(clip_l_text_encoder / clip_g_text_encoder) 경로에 "
                        + "SSD1B 인코더가 잘못 연결되었습니다. 모델 구성품을 확인해 주세요."
                );
            }
            boolean useInitImage = "i2v".equals(req.inputMode) && !req.initImageBase64.isEmpty();
            if (!useInitImage && !p.hasSsd1bFiles()) {
                throw new IOException(
                    "텍스트→영상(T2V) 첫 프레임 생성용 SSD1B(.tflite) 4개 파일이 누락되었습니다. "
                        + "모델허브에서 SSD1B 첫 프레임 세트를 추가 받거나 이미지→영상(I2V) 모드를 사용해 주세요."
                );
            }

            checkCancelled(cancelled);
            if (ctx != null) {
                try {
                    ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
                    if (am != null) {
                        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                        am.getMemoryInfo(mi);
                        long availMb = mi.availMem / (1024L * 1024L);
                        if (mi.lowMemory || (availMb > 0L && availMb < 900L)) {
                            throw new IOException(
                                String.format(
                                    Locale.US,
                                    "기기 여유 메모리가 부족합니다(현재 여유 약 %dMB). 다른 앱을 닫고 다시 시도하거나 PC 서버 모드를 이용해 주세요.",
                                    availMb
                                )
                            );
                        }
                    }
                } catch (IOException memErr) {
                    throw memErr;
                } catch (Throwable ignored) {
                    // Ignore ActivityManager lookup errors
                }
            }

            final int outputFps = Math.max(1, Math.min(240, req.fps > 0 ? req.fps : NATIVE_MAX_FPS));
            final int outputTargetFrames = Math.max(1, req.targetFrames);
            final int genFps = computeGenerationFps(outputFps);
            final int targetFrames = computeGenerationTargetFrames(outputTargetFrames, outputFps);
            final boolean decoupledFps = outputFps > genFps && outputTargetFrames > targetFrames;
            final int numChunks = computeChunkCount(targetFrames);
            final int rawGeneratedFrames = computeGeneratedFrameCount(targetFrames);
            final int[] stageSteps = distributeStepsAcrossStages(req.steps);
            final int stepsPerChunk = stageSteps[0] + stageSteps[1] + stageSteps[2];
            final boolean useCfg = Math.abs(req.cfgScale - 1.0f) > 1e-3f;
            timings.chunkCount = numChunks;
            // Base steps: (firstFrame: 1 or 4) + TE(2 or 3 with CFG) + per-chunk(VAE_enc + DiT(stepsPerChunk) + VAE_dec)
            final int totalSteps = (useInitImage ? 1 : 4) + (useCfg ? 3 : 2) + numChunks * (2 + stepsPerChunk);
            int step = 0;

            emitChunk(chunkListener, 0, numChunks, 0, targetFrames);
            emit(listener, "loading", "토크나이저 및 LiteRT CPU 런타임 초기화 중…", 3, step, totalSteps);
            emitDiag(
                diagListener,
                timings,
                String.format(
                    Locale.US,
                    "[Neodragon] 시작 mode=%s genFrames=%d(%d청크, 원시 %d프레임, %dfps) outputFrames=%d(%dfps%s) steps=%d(%d/%d/%d) cfg=%.2f seed=%d fitMode=%s",
                    useInitImage ? "i2v" : "t2v",
                    targetFrames,
                    numChunks,
                    rawGeneratedFrames,
                    genFps,
                    outputTargetFrames,
                    outputFps,
                    decoupledFps ? ", 선형보간" : "",
                    stepsPerChunk,
                    stageSteps[0],
                    stageSteps[1],
                    stageSteps[2],
                    req.cfgScale,
                    req.seed,
                    req.fitMode
                )
            );
            ClipBpeTokenizer clipTok = new ClipBpeTokenizer(new File(p.clipVocab), new File(p.clipMerges));
            T5SentencePieceTokenizer t5Tok = new T5SentencePieceTokenizer(new File(p.t5SpieceModel));

            String basePrompt = req.prompt.isEmpty() ? "cinematic motion scene" : req.prompt;
            String fullPrompt = basePrompt + DEFAULT_PROMPT_MODIFIER;
            Random rng = new Random(req.seed);

            int cpuThreads = Math.max(2, Math.min(6, Runtime.getRuntime().availableProcessors()));
            Environment env = null;
            Bitmap firstFrameBmp = null;
            float[] nextChunkSeedFrame = null;
            int writtenFrames = 0;
            try {
                try {
                    env = Environment.create(ctx);
                } catch (Throwable t) {
                    throw new IOException("LiteRT 런타임 환경 초기화 실패: " + t.getMessage(), t);
                }

                // Step 1: First frame (I2V user image or T2V SSD1B 4-step LCM)
                CropRect reverseCropRect = null;
                if (useInitImage) {
                    emit(listener, "conditioning", "참조 이미지 준비 중 (512×320)…", 6, ++step, totalSteps);
                    firstFrameBmp = decodeBase64Bitmap(req.initImageBase64);
                    if (firstFrameBmp == null) {
                        throw new IOException("참조 이미지를 디코딩하지 못했습니다.");
                    }
                    if (!"crop_frame".equals(req.fitMode)) {
                        FitPlacement place = computeFitPlacement(
                            firstFrameBmp.getWidth(),
                            firstFrameBmp.getHeight(),
                            VIDEO_WIDTH,
                            VIDEO_HEIGHT,
                            false
                        );
                        reverseCropRect = computeReverseCropRect(place, VIDEO_WIDTH, VIDEO_HEIGHT);
                    }
                } else {
                    long ssdStart = System.currentTimeMillis();
                    firstFrameBmp = runSsd1bFirstFrame(
                        env, cpuThreads, p, clipTok, fullPrompt, rng, cancelled, listener, step, totalSteps
                    );
                    step += 4;
                    long ssdElapsed = Math.max(1L, System.currentTimeMillis() - ssdStart);
                    timings.teMs += ssdElapsed;
                    emitDiag(diagListener, timings, String.format(Locale.US, "[Neodragon] SSD1B 첫 프레임 생성 완료 (%.2fs)", ssdElapsed / 1000.0));
                }
                checkCancelled(cancelled);

                // Step 2: Text encoders (CLIP-L, CLIP-G, DT5, ContextAdapter) run once for all chunks
                long teStartMs = System.currentTimeMillis();
                emit(listener, "conditioning", "텍스트 인코딩 중 (CLIP-L/G · DT5)…", 14, ++step, totalSteps);
                long[] clipLIds = clipTok.encodeLong(fullPrompt, ClipBpeTokenizer.PAD_ID_CLIP_L, 77);
                long[] clipGIds = clipTok.encodeLong(fullPrompt, ClipBpeTokenizer.PAD_ID_CLIP_G, 77);

                float[] pooledL = runSingleFloatOutput(
                    env, p.clipLEncoder, cpuThreads, Collections.singletonList(TensorInput.ofLong(clipLIds))
                );
                checkCancelled(cancelled);

                float[] pooledG = runSingleFloatOutput(
                    env, p.clipGEncoder, cpuThreads, Collections.singletonList(TensorInput.ofLong(clipGIds))
                );
                checkCancelled(cancelled);

                float[] pooled = new float[2048];
                System.arraycopy(pooledL, 0, pooled, 0, Math.min(768, pooledL.length));
                System.arraycopy(pooledG, 0, pooled, 768, Math.min(1280, pooledG.length));

                T5SentencePieceTokenizer.Encoded t5Encoded = t5Tok.encode(fullPrompt);
                float[] promptEmbeds = runSingleFloatOutput(
                    env,
                    p.dt5Encoder,
                    cpuThreads,
                    Arrays.asList(
                        TensorInput.ofLong(t5Encoded.idsLong),
                        TensorInput.ofLong(t5Encoded.maskLong)
                    )
                );
                checkCancelled(cancelled);

                emit(listener, "conditioning", "컨텍스트 어댑터 변환 중…", 18, ++step, totalSteps);
                float[] context = runSingleFloatOutput(
                    env,
                    p.contextAdapter,
                    cpuThreads,
                    Collections.singletonList(TensorInput.ofFloat(promptEmbeds))
                );

                // Optional unconditional/negative conditioning pass for experimental CFG != 1
                float[] uncondPooled = null;
                float[] uncondContext = null;
                float[] uncondMaskFloat = null;
                if (useCfg) {
                    checkCancelled(cancelled);
                    emit(listener, "conditioning", "CFG 비조건부 텍스트 인코딩 중…", 20, ++step, totalSteps);
                    String uncondText = req.negativePrompt;
                    long[] negClipLIds = clipTok.encodeLong(uncondText, ClipBpeTokenizer.PAD_ID_CLIP_L, 77);
                    long[] negClipGIds = clipTok.encodeLong(uncondText, ClipBpeTokenizer.PAD_ID_CLIP_G, 77);
                    float[] negPooledL = runSingleFloatOutput(
                        env, p.clipLEncoder, cpuThreads, Collections.singletonList(TensorInput.ofLong(negClipLIds))
                    );
                    checkCancelled(cancelled);
                    float[] negPooledG = runSingleFloatOutput(
                        env, p.clipGEncoder, cpuThreads, Collections.singletonList(TensorInput.ofLong(negClipGIds))
                    );
                    checkCancelled(cancelled);
                    uncondPooled = new float[2048];
                    System.arraycopy(negPooledL, 0, uncondPooled, 0, Math.min(768, negPooledL.length));
                    System.arraycopy(negPooledG, 0, uncondPooled, 768, Math.min(1280, negPooledG.length));

                    T5SentencePieceTokenizer.Encoded negT5 = t5Tok.encode(uncondText);
                    uncondMaskFloat = negT5.maskFloat;
                    float[] negPromptEmbeds = runSingleFloatOutput(
                        env,
                        p.dt5Encoder,
                        cpuThreads,
                        Arrays.asList(
                            TensorInput.ofLong(negT5.idsLong),
                            TensorInput.ofLong(negT5.maskLong)
                        )
                    );
                    checkCancelled(cancelled);
                    uncondContext = runSingleFloatOutput(
                        env,
                        p.contextAdapter,
                        cpuThreads,
                        Collections.singletonList(TensorInput.ofFloat(negPromptEmbeds))
                    );
                }

                long teElapsed = Math.max(1L, System.currentTimeMillis() - teStartMs);
                timings.teMs += teElapsed;
                emitDiag(diagListener, timings, String.format(Locale.US, "[Neodragon] TE 완료 (%.2fs%s)", teElapsed / 1000.0, useCfg ? ", CFG 이중 인코딩" : ""));
                checkCancelled(cancelled);

                // Step 3: Multi-chunk Pyramid Flow-Matching DiT (configurable steps/CFG) + Causal VAE
                PyramidSchedule schedule = new PyramidSchedule(NUM_TRAIN_TIMESTEPS, PYRAMID_STAGES, PYRAMID_GAMMA);
                float[][] blockChol = computeBlockNoiseCholesky(PYRAMID_GAMMA);
                String[] stagePaths = new String[] { p.ditStage0, p.ditStage1, p.ditStage2 };
                String[] stageLabels = new String[] { "10×16", "20×32", "40×64" };
                int expectedUnitLen = LATENT_C * LATENT_H * LATENT_W;
                int plane = LATENT_H * LATENT_W;
                int framePixels = VIDEO_HEIGHT * VIDEO_WIDTH;
                int expectedVideoLen = 3 * VIDEO_FRAMES * framePixels;
                boolean cropMode = useInitImage && "crop_frame".equals(req.fitMode);
                int padColor = parsePadColor(req.padColorHex);
                // Reused single ARGB scratch buffer across all chunks (constant memory regardless of duration)
                int[] argb = new int[framePixels];
                // Anchor color & latent envelopes captured on chunk 0 to stop autoregressive multi-chunk drift
                FrameColorStats refFrameStats = null;
                LatentChannelStats refLatentStats = null;

                for (int chunk = 0; chunk < numChunks; chunk++) {
                    checkCancelled(cancelled);
                    String chunkPrefix = String.format(
                        Locale.ROOT,
                        "청크 %d/%d · %d/%d프레임 · ",
                        chunk + 1,
                        numChunks,
                        writtenFrames,
                        targetFrames
                    );
                    emitChunk(chunkListener, chunk + 1, numChunks, writtenFrames, targetFrames);
                    int chunkPctStart = 20 + (int) (((long) chunk * 76L) / (long) numChunks);
                    int chunkPctSpan = Math.max(1, (int) (76L / (long) numChunks));

                    // Encode anchor frame into Causal Video VAE latent [1,16,1,40,64]
                    emit(
                        listener,
                        "conditioning",
                        chunkPrefix + "기준 프레임 VAE 인코딩 중 (512×320)…",
                        chunkPctStart,
                        ++step,
                        totalSteps
                    );
                    long vaeEncStart = System.currentTimeMillis();
                    float[] anchorInput;
                    if (chunk == 0) {
                        anchorInput = bitmapToCthwNormalized(
                            firstFrameBmp,
                            VIDEO_WIDTH,
                            VIDEO_HEIGHT,
                            cropMode,
                            padColor,
                            reverseCropRect != null
                        );
                        refFrameStats = computeFrameColorStats(anchorInput, VIDEO_WIDTH, VIDEO_HEIGHT, reverseCropRect);
                        if (firstFrameBmp != null && !firstFrameBmp.isRecycled()) {
                            firstFrameBmp.recycle();
                        }
                        firstFrameBmp = null;
                    } else {
                        // Reuse raw float32 frame 8 from previous chunk (eliminating 8-bit Bitmap/Canvas quantization loss),
                        // stabilize color/exposure/grid drift relative to chunk 0 anchor, and re-apply border edge padding.
                        anchorInput = nextChunkSeedFrame;
                        nextChunkSeedFrame = null;
                        if (refFrameStats != null) {
                            stabilizeSeedFrameFloat(anchorInput, VIDEO_WIDTH, VIDEO_HEIGHT, reverseCropRect, refFrameStats);
                        }
                        if (reverseCropRect != null) {
                            replicateEdgePaddingFloat(anchorInput, VIDEO_WIDTH, VIDEO_HEIGHT, reverseCropRect);
                        }
                    }

                    float[] unit0Raw = runSingleFloatOutput(
                        env,
                        p.vaeEncoder,
                        cpuThreads,
                        Collections.singletonList(TensorInput.ofFloat(anchorInput))
                    );
                    anchorInput = null;
                    long vaeEncElapsed = Math.max(1L, System.currentTimeMillis() - vaeEncStart);
                    timings.vaeMs += vaeEncElapsed;
                    if (unit0Raw.length < expectedUnitLen) {
                        throw new IOException("VAE 인코더 출력 크기가 예상과 다릅니다: " + unit0Raw.length);
                    }
                    float[] unit0 = new float[expectedUnitLen];
                    for (int i = 0; i < expectedUnitLen; i++) {
                        unit0[i] = (unit0Raw[i] - VAE_SHIFT_FACTOR) * VAE_SCALE_FACTOR;
                    }
                    unit0Raw = null;
                    if (chunk == 0) {
                        refLatentStats = computeLatentChannelStats(unit0, LATENT_C, plane);
                    } else if (refLatentStats != null) {
                        stabilizeLatentUnit(unit0, LATENT_C, plane, refLatentStats);
                    }
                    checkCancelled(cancelled);

                    // Build conditioning pyramid [stage0 (10x16), stage1 (20x32), stage2 (40x64)]
                    Latent4D unit0Lat = new Latent4D(LATENT_C, 1, LATENT_H, LATENT_W, unit0);
                    Latent4D[] condPyramid = buildPyramid(unit0Lat, PYRAMID_STAGES);

                    // Prepare initial Gaussian noise at 40x64 and downsample 2x twice -> 10x16
                    Latent4D noiseFull = new Latent4D(LATENT_C, 1, LATENT_H, LATENT_W);
                    for (int i = 0; i < noiseFull.data.length; i++) {
                        noiseFull.data[i] = (float) rng.nextGaussian();
                    }
                    Latent4D lat = downsampleNoise2x(noiseFull, PYRAMID_STAGES - 1);
                    noiseFull = null;

                    int chunkDitDone = 0;
                    for (int s = 0; s < PYRAMID_STAGES; s++) {
                        checkCancelled(cancelled);
                        if (s > 0) {
                            lat = upsamplePyramidal(lat, 1.0 - schedule.origStartSigmas[s], PYRAMID_GAMMA, blockChol, rng);
                        }
                        int nStageSteps = stageSteps[s];
                        float[] stageTimesteps = schedule.getStageTimesteps(s, nStageSteps);
                        float[] stageSigmas = schedule.getStageSigmas(s, nStageSteps);

                        long ditStageStart = System.currentTimeMillis();
                        CompiledModel ditModel = null;
                        List<TensorBuffer> inBufs = null;
                        List<TensorBuffer> outBufs = null;
                        try {
                            ditModel = openCpuModel(env, stagePaths[s], cpuThreads);
                            inBufs = ditModel.createInputBuffers();
                            outBufs = ditModel.createOutputBuffers();
                            if (inBufs.size() < 6) {
                                throw new IOException("DiT 입력 텐서 수 부족(" + stageLabels[s] + "): " + inBufs.size());
                            }
                            inBufs.get(0).writeFloat(condPyramid[s].data);
                            if (!useCfg) {
                                inBufs.get(2).writeFloat(context);
                                inBufs.get(3).writeFloat(t5Encoded.maskFloat);
                                inBufs.get(4).writeFloat(pooled);
                            }

                            for (int k = 0; k < nStageSteps; k++) {
                                checkCancelled(cancelled);
                                chunkDitDone++;
                                int stagePct = chunkPctStart + Math.round((chunkPctSpan * (float) chunkDitDone) / (float) (stepsPerChunk + 1.5f));
                                String stepLabel = nStageSteps > 1
                                    ? String.format(Locale.ROOT, "%sDiT %d/3 단계 %d/%d (%s)…", chunkPrefix, s + 1, k + 1, nStageSteps, stageLabels[s])
                                    : String.format(Locale.ROOT, "%sDiT %d/3 단계 생성 중 (%s)…", chunkPrefix, s + 1, stageLabels[s]);
                                emit(
                                    listener,
                                    "sampling",
                                    stepLabel,
                                    Math.min(93, stagePct),
                                    ++step,
                                    totalSteps
                                );

                                float[] tVal = new float[] { stageTimesteps[k] };
                                inBufs.get(1).writeFloat(lat.data);
                                if (useCfg) {
                                    inBufs.get(2).writeFloat(context);
                                    inBufs.get(3).writeFloat(t5Encoded.maskFloat);
                                    inBufs.get(4).writeFloat(pooled);
                                }
                                inBufs.get(5).writeFloat(tVal);
                                ditModel.run(inBufs, outBufs);
                                float[] pred = outBufs.get(0).readFloat();
                                if (pred.length != lat.data.length) {
                                    throw new IOException(
                                        "DiT 단계 " + s + " 출력 크기 불일치: " + pred.length + " vs " + lat.data.length
                                    );
                                }
                                if (useCfg) {
                                    checkCancelled(cancelled);
                                    inBufs.get(2).writeFloat(uncondContext);
                                    inBufs.get(3).writeFloat(uncondMaskFloat);
                                    inBufs.get(4).writeFloat(uncondPooled);
                                    ditModel.run(inBufs, outBufs);
                                    float[] predUncond = outBufs.get(0).readFloat();
                                    if (predUncond.length != lat.data.length) {
                                        throw new IOException(
                                            "DiT CFG 비조건부 출력 크기 불일치: " + predUncond.length + " vs " + lat.data.length
                                        );
                                    }
                                    float cfg = req.cfgScale;
                                    for (int i = 0; i < pred.length; i++) {
                                        pred[i] = predUncond[i] + cfg * (pred[i] - predUncond[i]);
                                    }
                                }

                                // PyramidFlow Euler step: for 1-step DMD, sigmaNext - sigma == -1.0f (lat -= pred)
                                float dt = stageSigmas[k + 1] - stageSigmas[k];
                                for (int i = 0; i < lat.data.length; i++) {
                                    lat.data[i] += dt * pred[i];
                                }
                                timings.ditSteps += 1;
                            }
                        } catch (Throwable t) {
                            if (t instanceof IOException) throw (IOException) t;
                            throw new IOException("DiT 단계 " + (s + 1) + " 추론 실패: " + t.getMessage(), t);
                        } finally {
                            closeBuffers(inBufs);
                            closeBuffers(outBufs);
                            closeQuietly(ditModel);
                        }
                        long ditStageElapsed = Math.max(1L, System.currentTimeMillis() - ditStageStart);
                        timings.ditMs += ditStageElapsed;
                        emitDiag(
                            diagListener,
                            timings,
                            String.format(
                                Locale.US,
                                "[Neodragon] %sDiT stage %d/3 (%s, %d스텝%s) 완료 (%.2fs)",
                                chunkPrefix,
                                s + 1,
                                stageLabels[s],
                                nStageSteps,
                                useCfg ? String.format(Locale.US, ", CFG=%.2f", req.cfgScale) : "",
                                ditStageElapsed / 1000.0
                            )
                        );
                    }
                    condPyramid = null;
                    checkCancelled(cancelled);

                    // Guard against latent NaN/Inf or runaway spikes before Causal VAE decode
                    sanitizeLatentForDecode(lat.data);

                    // Unscale [unit0, unit1] and decode 9 frames via Causal Video VAE Decoder
                    int vaePct = Math.min(95, chunkPctStart + Math.round(chunkPctSpan * 0.88f));
                    emit(
                        listener,
                        "vae_decode",
                        String.format(Locale.ROOT, "%s영상 프레임 디코딩 중 (9프레임)…", chunkPrefix),
                        vaePct,
                        ++step,
                        totalSteps
                    );
                    long vaeDecStart = System.currentTimeMillis();
                    float[] decInput = new float[LATENT_C * 2 * LATENT_H * LATENT_W];
                    for (int c = 0; c < LATENT_C; c++) {
                        int srcBase = c * plane;
                        int dstT0 = (c * 2) * plane;
                        int dstT1 = (c * 2 + 1) * plane;
                        for (int i = 0; i < plane; i++) {
                            decInput[dstT0 + i] = (unit0[srcBase + i] / VAE_SCALE_FACTOR) + VAE_SHIFT_FACTOR;
                            decInput[dstT1 + i] = (lat.data[srcBase + i] / VAE_VIDEO_SCALE_FACTOR) + VAE_VIDEO_SHIFT_FACTOR;
                        }
                    }
                    unit0 = null;
                    lat = null;

                    float[] videoTensor = runSingleFloatOutput(
                        env,
                        p.vaeDecoder,
                        cpuThreads,
                        Collections.singletonList(TensorInput.ofFloat(decInput))
                    );
                    decInput = null;
                    long vaeDecElapsed = Math.max(1L, System.currentTimeMillis() - vaeDecStart);
                    timings.vaeMs += vaeDecElapsed;
                    emitDiag(
                        diagListener,
                        timings,
                        String.format(Locale.US, "[Neodragon] %sVAE 디코딩 완료 (%.2fs)", chunkPrefix, vaeDecElapsed / 1000.0)
                    );
                    checkCancelled(cancelled);

                    if (videoTensor.length < expectedVideoLen) {
                        throw new IOException("VAE 디코더 출력 크기가 부족합니다: " + videoTensor.length);
                    }

                    // videoTensor layout: [1, 3, 9, 320, 512] in [-1, 1]
                    // Stream each decoded frame straight to sink (MP4 encoder) and immediately recycle bitmaps.
                    // For chained chunks, preserve frame 8 in raw float32 without 8-bit Bitmap round-trip.
                    int startFrameIdx = (chunk == 0) ? 0 : 1; // Drop duplicate anchor frame on chained chunks
                    boolean needSeedFromThisChunk = (chunk < numChunks - 1);
                    for (int f = startFrameIdx; f < VIDEO_FRAMES; f++) {
                        if (writtenFrames >= targetFrames) {
                            // Trim trailing surplus frames on final chunk so output matches exact targetFrames
                            break;
                        }
                        checkCancelled(cancelled);
                        int rBase = (0 * VIDEO_FRAMES + f) * framePixels;
                        int gBase = (1 * VIDEO_FRAMES + f) * framePixels;
                        int bBase = (2 * VIDEO_FRAMES + f) * framePixels;
                        // Copy raw float32 frame 8 BEFORE output stabilization to avoid double stabilization on chunk seeds
                        if (needSeedFromThisChunk && f == VIDEO_FRAMES - 1) {
                            nextChunkSeedFrame = new float[3 * framePixels];
                            System.arraycopy(videoTensor, rBase, nextChunkSeedFrame, 0, framePixels);
                            System.arraycopy(videoTensor, gBase, nextChunkSeedFrame, framePixels, framePixels);
                            System.arraycopy(videoTensor, bBase, nextChunkSeedFrame, 2 * framePixels, framePixels);
                        }
                        if (chunk > 0 && refFrameStats != null) {
                            stabilizeOutputFrameFloat(videoTensor, f, VIDEO_WIDTH, VIDEO_HEIGHT, reverseCropRect, refFrameStats);
                        }
                        for (int i = 0; i < framePixels; i++) {
                            int r = toUint8(videoTensor[rBase + i]);
                            int g = toUint8(videoTensor[gBase + i]);
                            int b = toUint8(videoTensor[bBase + i]);
                            argb[i] = 0xFF000000 | (r << 16) | (g << 8) | b;
                        }
                        Bitmap fullBmp = Bitmap.createBitmap(argb, VIDEO_WIDTH, VIDEO_HEIGHT, Bitmap.Config.ARGB_8888);
                        if (reverseCropRect != null) {
                            Bitmap cropped = Bitmap.createBitmap(
                                fullBmp,
                                reverseCropRect.left,
                                reverseCropRect.top,
                                reverseCropRect.width,
                                reverseCropRect.height
                            );
                            try {
                                sink.acceptFrame(cropped, writtenFrames, targetFrames);
                            } finally {
                                if (!cropped.isRecycled()) {
                                    cropped.recycle();
                                }
                                if (!fullBmp.isRecycled()) {
                                    fullBmp.recycle();
                                }
                            }
                        } else {
                            try {
                                sink.acceptFrame(fullBmp, writtenFrames, targetFrames);
                            } finally {
                                if (!fullBmp.isRecycled()) {
                                    fullBmp.recycle();
                                }
                            }
                        }
                        writtenFrames++;
                    }
                    videoTensor = null;
                    int chunkDonePct = Math.min(96, 20 + (int) (((long) (chunk + 1) * 76L) / (long) numChunks));
                    emitChunk(chunkListener, chunk + 1, numChunks, writtenFrames, targetFrames);
                    emit(
                        listener,
                        "encoding",
                        String.format(
                            Locale.ROOT,
                            "청크 %d/%d · %d/%d프레임 스트리밍 저장 완료",
                            chunk + 1,
                            numChunks,
                            writtenFrames,
                            targetFrames
                        ),
                        chunkDonePct,
                        step,
                        totalSteps
                    );
                }

                if (reverseCropRect != null) {
                    emitDiag(
                        diagListener,
                        timings,
                        String.format(
                            Locale.US,
                            "[Neodragon] 여백 역크롭 복원 (%d×%d → %d×%d, offset=%d,%d)",
                            VIDEO_WIDTH,
                            VIDEO_HEIGHT,
                            reverseCropRect.width,
                            reverseCropRect.height,
                            reverseCropRect.left,
                            reverseCropRect.top
                        )
                    );
                }

                return writtenFrames;
            } finally {
                if (firstFrameBmp != null && !firstFrameBmp.isRecycled()) {
                    firstFrameBmp.recycle();
                }
                nextChunkSeedFrame = null;
                if (env != null) {
                    try { env.close(); } catch (Throwable ignored) {}
                }
            }
        }

        private static boolean isSsd1bClipPath(String path) {
            if (path == null || path.isEmpty()) return false;
            String name = new File(path).getName().toLowerCase(Locale.ROOT);
            return name.contains("ssd_1b_clip");
        }

        private static Bitmap runSsd1bFirstFrame(
            Environment env,
            int cpuThreads,
            ModelPaths p,
            ClipBpeTokenizer clipTok,
            String fullPrompt,
            Random rng,
            AtomicBoolean cancelled,
            ProgressListener listener,
            int baseStep,
            int totalSteps
        ) throws IOException {
            emit(listener, "conditioning", "첫 프레임 텍스트 인코딩 중 (SSD1B CLIP)…", 8, baseStep + 1, totalSteps);
            long[] idsL = clipTok.encodeLong(fullPrompt, ClipBpeTokenizer.PAD_ID_CLIP_L, 77);
            long[] idsG = clipTok.encodeLong(fullPrompt, ClipBpeTokenizer.PAD_ID_CLIP_G, 77);

            float[] hiddenL = runSingleFloatOutput(
                env, p.ssd1bClipL, cpuThreads, Collections.singletonList(TensorInput.ofLong(idsL))
            );
            checkCancelled(cancelled);

            List<float[]> gOuts = runMultiFloatOutputs(
                env, p.ssd1bClipG, cpuThreads, Collections.singletonList(TensorInput.ofLong(idsG))
            );
            checkCancelled(cancelled);
            if (gOuts.size() < 2) {
                throw new IOException("SSD1B CLIP-G 출력 텐서가 부족합니다.");
            }
            float[] textEmbeds; // [1, 1280]
            float[] hiddenG;    // [1, 77, 1280]
            if (gOuts.get(0).length == 1280 && gOuts.get(1).length >= 77 * 1280) {
                textEmbeds = gOuts.get(0);
                hiddenG = gOuts.get(1);
            } else if (gOuts.get(1).length == 1280 && gOuts.get(0).length >= 77 * 1280) {
                textEmbeds = gOuts.get(1);
                hiddenG = gOuts.get(0);
            } else {
                textEmbeds = gOuts.get(0);
                hiddenG = gOuts.get(1);
            }

            // Concat hiddenL [77, 768] and hiddenG [77, 1280] -> ehs [77, 2048]
            float[] ehs = new float[77 * 2048];
            for (int tok = 0; tok < 77; tok++) {
                System.arraycopy(hiddenL, tok * 768, ehs, tok * 2048, 768);
                System.arraycopy(hiddenG, tok * 1280, ehs, tok * 2048 + 768, 1280);
            }
            float[] timeIds = new float[] { 640f, 1024f, 0f, 0f, 640f, 1024f };

            // 4-step LCM UNet at 640x1024 (latent [1, 4, 80, 128])
            LcmScheduler lcm = new LcmScheduler(SSD1B_TIMESTEPS);
            float[] sample = new float[4 * 80 * 128];
            for (int i = 0; i < sample.length; i++) {
                sample[i] = (float) rng.nextGaussian();
            }

            CompiledModel unet = null;
            List<TensorBuffer> inBufs = null;
            List<TensorBuffer> outBufs = null;
            try {
                emit(listener, "conditioning", "첫 프레임 생성 모델 로드 중 (SSD1B UNet)…", 12, baseStep + 2, totalSteps);
                unet = openCpuModel(env, p.ssd1bUnet, cpuThreads);
                inBufs = unet.createInputBuffers();
                outBufs = unet.createOutputBuffers();
                inBufs.get(2).writeFloat(ehs);
                inBufs.get(3).writeFloat(textEmbeds);
                inBufs.get(4).writeFloat(timeIds);

                float[] denoised = sample;
                for (int si = 0; si < SSD1B_TIMESTEPS.length; si++) {
                    checkCancelled(cancelled);
                    int t = SSD1B_TIMESTEPS[si];
                    emit(
                        listener,
                        "conditioning",
                        String.format(Locale.ROOT, "첫 프레임 샘플링 중 (%d/%d)…", si + 1, SSD1B_TIMESTEPS.length),
                        13 + si * 2,
                        baseStep + 3,
                        totalSteps
                    );
                    inBufs.get(0).writeFloat(sample);
                    inBufs.get(1).writeFloat(new float[] { (float) t });
                    unet.run(inBufs, outBufs);
                    float[] noisePred = outBufs.get(0).readFloat();
                    LcmScheduler.StepResult sr = lcm.step(noisePred, t, sample, si, rng);
                    sample = sr.prevSample;
                    denoised = sr.denoised;
                }
                sample = denoised;
            } catch (Throwable t) {
                if (t instanceof IOException) throw (IOException) t;
                throw new IOException("SSD1B UNet 실행 실패: " + t.getMessage(), t);
            } finally {
                closeBuffers(inBufs);
                closeBuffers(outBufs);
                closeQuietly(unet);
            }
            checkCancelled(cancelled);

            // Decode 640x1024 first frame
            emit(listener, "conditioning", "첫 프레임 VAE 디코딩 중…", 20, baseStep + 4, totalSteps);
            float[] scaledLatent = new float[sample.length];
            for (int i = 0; i < sample.length; i++) {
                scaledLatent[i] = sample[i] / SSD1B_VAE_SCALE_FACTOR;
            }
            float[] imgTensor = runSingleFloatOutput(
                env,
                p.ssd1bVaeDecoder,
                cpuThreads,
                Collections.singletonList(TensorInput.ofFloat(scaledLatent))
            );
            int w = 1024;
            int h = 640;
            int plane = w * h;
            if (imgTensor.length < 3 * plane) {
                throw new IOException("SSD1B VAE 디코더 출력 크기가 부족합니다: " + imgTensor.length);
            }
            int[] argb = new int[plane];
            for (int i = 0; i < plane; i++) {
                int r = toUint8(imgTensor[i]);
                int g = toUint8(imgTensor[plane + i]);
                int b = toUint8(imgTensor[2 * plane + i]);
                argb[i] = 0xFF000000 | (r << 16) | (g << 8) | b;
            }
            return Bitmap.createBitmap(argb, w, h, Bitmap.Config.ARGB_8888);
        }

        private static CompiledModel openCpuModel(Environment env, String path, int threads) throws IOException {
            try {
                CompiledModel.Options opts = new CompiledModel.Options(Accelerator.CPU);
                opts.setCpuOptions(new CompiledModel.CpuOptions(threads, null, null));
                return CompiledModel.create(path, opts, env);
            } catch (Throwable t) {
                throw new IOException("LiteRT 모델 로드 실패(" + new File(path).getName() + "): " + t.getMessage(), t);
            }
        }

        private static float[] runSingleFloatOutput(
            Environment env,
            String modelPath,
            int threads,
            List<TensorInput> inputs
        ) throws IOException {
            List<float[]> outs = runMultiFloatOutputs(env, modelPath, threads, inputs);
            if (outs.isEmpty()) {
                throw new IOException("LiteRT 모델 출력이 비어 있습니다: " + new File(modelPath).getName());
            }
            return outs.get(0);
        }

        private static List<float[]> runMultiFloatOutputs(
            Environment env,
            String modelPath,
            int threads,
            List<TensorInput> inputs
        ) throws IOException {
            CompiledModel model = null;
            List<TensorBuffer> inBufs = null;
            List<TensorBuffer> outBufs = null;
            try {
                model = openCpuModel(env, modelPath, threads);
                inBufs = model.createInputBuffers();
                outBufs = model.createOutputBuffers();
                if (inBufs.size() < inputs.size()) {
                    throw new IOException(
                        "입력 텐서 수 불일치(" + new File(modelPath).getName() + "): expected "
                            + inputs.size() + ", got " + inBufs.size()
                    );
                }
                for (int i = 0; i < inputs.size(); i++) {
                    inputs.get(i).writeTo(inBufs.get(i));
                }
                model.run(inBufs, outBufs);
                List<float[]> results = new ArrayList<>(outBufs.size());
                for (TensorBuffer out : outBufs) {
                    results.add(out.readFloat());
                }
                return results;
            } catch (Throwable t) {
                if (t instanceof IOException) throw (IOException) t;
                throw new IOException("LiteRT 추론 실패(" + new File(modelPath).getName() + "): " + t.getMessage(), t);
            } finally {
                closeBuffers(inBufs);
                closeBuffers(outBufs);
                closeQuietly(model);
            }
        }

        private static void closeBuffers(List<TensorBuffer> buffers) {
            if (buffers == null) return;
            for (TensorBuffer b : buffers) {
                if (b != null) {
                    try { b.close(); } catch (Throwable ignored) {}
                }
            }
        }

        private static void closeQuietly(AutoCloseable c) {
            if (c != null) {
                try { c.close(); } catch (Throwable ignored) {}
            }
        }
    }

    private static final class TensorInput {
        private final float[] floats;
        private final long[] longs;

        private TensorInput(float[] floats, long[] longs) {
            this.floats = floats;
            this.longs = longs;
        }

        static TensorInput ofFloat(float[] data) {
            return new TensorInput(data, null);
        }

        static TensorInput ofLong(long[] data) {
            return new TensorInput(null, data);
        }

        void writeTo(TensorBuffer buf) throws Exception {
            if (floats != null) {
                buf.writeFloat(floats);
            } else if (longs != null) {
                buf.writeLong(longs);
            }
        }
    }

    static Result generate(
        Context ctx,
        Request req,
        AtomicBoolean cancelled,
        ProgressListener listener
    ) throws IOException {
        return generate(ctx, req, cancelled, listener, null, null);
    }

    static Result generate(
        Context ctx,
        Request req,
        AtomicBoolean cancelled,
        ProgressListener listener,
        DiagnosticsListener diagListener
    ) throws IOException {
        return generate(ctx, req, cancelled, listener, null, diagListener);
    }

    static Result generate(
        Context ctx,
        Request req,
        AtomicBoolean cancelled,
        ProgressListener listener,
        ChunkProgressListener chunkListener,
        DiagnosticsListener diagListener
    ) throws IOException {
        NeodragonBackend backend = selectBackend(ctx, req);
        StageTimings timings = new StageTimings();
        final RonaVideoTranscoder.StreamingMp4Encoder[] encHolder = new RonaVideoTranscoder.StreamingMp4Encoder[1];
        final long[] encodeMsHolder = new long[1];
        boolean finished = false;
        try {
            File parent = req.outputMp4.getParentFile();
            if (parent != null && !parent.exists()) {
                //noinspection ResultOfMethodCallIgnored
                parent.mkdirs();
            }

            final int outputFps = Math.max(1, Math.min(240, req.fps > 0 ? req.fps : NATIVE_MAX_FPS));
            final int outputTargetFrames = Math.max(1, req.targetFrames);
            final int genTargetFrames = computeGenerationTargetFrames(outputTargetFrames, outputFps);

            FrameSink streamingSink = (frame, frameIndex, totalFrames) -> {
                long t0 = System.currentTimeMillis();
                if (encHolder[0] == null) {
                    encHolder[0] = new RonaVideoTranscoder.StreamingMp4Encoder(
                        req.outputMp4,
                        frame.getWidth(),
                        frame.getHeight(),
                        outputFps,
                        genTargetFrames,
                        outputTargetFrames,
                        cancelled
                    );
                }
                encHolder[0].writeFrame(frame);
                encodeMsHolder[0] += Math.max(0L, System.currentTimeMillis() - t0);
            };

            int writtenFrames = backend.generateStreaming(
                ctx, req, cancelled, listener, chunkListener, diagListener, timings, streamingSink
            );
            checkCancelled(cancelled);
            if (encHolder[0] == null || writtenFrames <= 0) {
                throw new IOException("스트리밍 인코딩할 영상 프레임이 생성되지 않았습니다.");
            }
            emit(listener, "encoding", "MP4 컨테이너 마무리 중…", 98, 1, 1);
            long finStart = System.currentTimeMillis();
            RonaVideoTranscoder.VideoInfo info = encHolder[0].finish();
            encodeMsHolder[0] += Math.max(1L, System.currentTimeMillis() - finStart);
            timings.encodeMs = Math.max(1L, encodeMsHolder[0]);
            emitDiag(
                diagListener,
                timings,
                String.format(
                    Locale.US,
                    "[Neodragon] MP4 스트리밍 인코딩 완료 (%dx%d · %dfps · %d프레임 · 재생 %.2fs · 인코딩 %.2fs)",
                    info.width,
                    info.height,
                    info.fps,
                    info.frameCount,
                    info.durationSec,
                    timings.encodeMs / 1000.0
                )
            );
            emit(listener, "done", "Neodragon 영상 생성 완료", 100, 1, 1);
            finished = true;
            return new Result(req.outputMp4, "video/mp4", backend.id(), info, timings);
        } finally {
            if (encHolder[0] != null) {
                encHolder[0].close();
            }
            if (!finished && req.outputMp4 != null && req.outputMp4.exists()) {
                //noinspection ResultOfMethodCallIgnored
                req.outputMp4.delete();
            }
        }
    }

    private static void emitChunk(
        ChunkProgressListener listener,
        int chunkIndex,
        int totalChunks,
        int framesDone,
        int targetFrames
    ) {
        if (listener != null) {
            listener.onChunkProgress(chunkIndex, totalChunks, framesDone, targetFrames);
        }
    }

    /**
     * JVM-testable simulation of chunk-by-chunk streaming generation, trailing surplus trimming,
     * O(1) immediate per-frame disposal (keeping only 1 next-chunk seed), and cancellation checks.
     */
    static int simulateStreamingLoopForTest(
        int targetFrames,
        AtomicBoolean cancelled,
        int[] outPeakLiveFrames,
        int[] outChunksRun
    ) throws IOException {
        int safeTarget = Math.max(1, targetFrames);
        int numChunks = computeChunkCount(safeTarget);
        int written = 0;
        int liveFrames = 0;
        int peakLive = 0;
        int chunksRun = 0;
        boolean hasSeed = false;

        try {
            for (int chunk = 0; chunk < numChunks; chunk++) {
                checkCancelled(cancelled);
                chunksRun++;
                if (hasSeed) {
                    // Consumed previous chunk seed into VAE encoder and immediately released
                    liveFrames--;
                    hasSeed = false;
                }
                int startIdx = (chunk == 0) ? 0 : 1;
                for (int f = startIdx; f < VIDEO_FRAMES; f++) {
                    if (written >= safeTarget) {
                        break;
                    }
                    checkCancelled(cancelled);
                    // Allocate decoded frame
                    liveFrames++;
                    if (liveFrames > peakLive) peakLive = liveFrames;
                    boolean needSeed = (chunk < numChunks - 1) && (f == VIDEO_FRAMES - 1);
                    // Stream to encoder and release immediately unless retained as next-chunk seed
                    written++;
                    if (needSeed) {
                        hasSeed = true;
                    } else {
                        liveFrames--;
                    }
                }
            }
            return written;
        } finally {
            if (hasSeed) {
                liveFrames--;
                hasSeed = false;
            }
            if (outPeakLiveFrames != null && outPeakLiveFrames.length > 0) {
                outPeakLiveFrames[0] = peakLive;
            }
            if (outChunksRun != null && outChunksRun.length > 0) {
                outChunksRun[0] = chunksRun;
            }
        }
    }

    private static void emitDiag(DiagnosticsListener diagListener, StageTimings t, String logLine) {
        if (diagListener != null && t != null) {
            diagListener.onStageTiming(t.teMs, t.ditMs, t.ditSteps, t.vaeMs, logLine);
        }
    }

    private static NeodragonBackend selectBackend(Context ctx, Request req) throws IOException {
        QairtHtpBackend qairt = new QairtHtpBackend();
        LiteRtCpuBackend cpu = new LiteRtCpuBackend();

        if ("qairt_htp".equalsIgnoreCase(req.preferredBackend)) {
            if (qairt.isAvailable(ctx, req.paths)) return qairt;
            throw new IOException("QAIRT Hexagon NPU 컨텍스트 바이너리가 설치되지 않았습니다.");
        }
        if ("auto".equalsIgnoreCase(req.preferredBackend) && qairt.isAvailable(ctx, req.paths)) {
            // Keep LiteRT CPU fallback ready if QAIRT binary bundle is not fully wired yet
            if (cpu.isAvailable(ctx, req.paths)) return cpu;
            return qairt;
        }
        if (cpu.isAvailable(ctx, req.paths)) {
            return cpu;
        }
        throw new IOException("Neodragon 실행에 필요한 LiteRT(.tflite) 모델 세트가 설치되지 않았습니다.");
    }

    private static void checkCancelled(AtomicBoolean cancelled) throws CancelledException {
        if (cancelled != null && cancelled.get()) {
            throw new CancelledException();
        }
    }

    private static void emit(
        ProgressListener listener,
        String stage,
        String phase,
        int percent,
        int step,
        int totalSteps
    ) {
        if (listener != null) {
            listener.onProgress(stage, phase, percent, step, totalSteps);
        }
    }

    private static int toUint8(float v) {
        if (Float.isNaN(v) || Float.isInfinite(v)) return 0;
        int x = Math.round((v + 1f) * 127.5f);
        if (x < 0) return 0;
        if (x > 255) return 255;
        return x;
    }

    private static Bitmap decodeBase64Bitmap(String raw) throws IOException {
        if (raw == null || raw.trim().isEmpty()) {
            throw new IOException("참조 이미지가 비어 있습니다. 이미지를 다시 선택해 주세요.");
        }
        String clean = raw.trim();
        int comma = clean.indexOf(',');
        if (clean.startsWith("data:") && comma >= 0) {
            clean = clean.substring(comma + 1);
        }
        byte[] bytes;
        try {
            bytes = Base64.decode(clean, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            throw new IOException("참조 이미지 형식을 해석하지 못했습니다. PNG 또는 JPG 이미지를 선택해 주세요.", e);
        }
        if (bytes == null || bytes.length == 0) {
            throw new IOException("참조 이미지 데이터가 비어 있습니다.");
        }
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
        int srcW = bounds.outWidth;
        int srcH = bounds.outHeight;
        if (srcW <= 0 || srcH <= 0) {
            throw new IOException("참조 이미지 크기를 읽지 못했습니다. 다른 이미지를 선택해 주세요.");
        }
        int sampleSize = 1;
        while ((srcW / (sampleSize * 2)) >= VIDEO_WIDTH * 2 && (srcH / (sampleSize * 2)) >= VIDEO_HEIGHT * 2) {
            sampleSize *= 2;
        }
        BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
        decodeOpts.inSampleSize = sampleSize;
        decodeOpts.inPreferredConfig = Bitmap.Config.ARGB_8888;
        Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, decodeOpts);
        if (bmp == null || bmp.getWidth() <= 0 || bmp.getHeight() <= 0) {
            throw new IOException("참조 이미지를 디코딩하지 못했습니다.");
        }
        return bmp;
    }

    static final class FitPlacement {
        final int srcLeft;
        final int srcTop;
        final int srcRight;
        final int srcBottom;
        final int dstLeft;
        final int dstTop;
        final int dstRight;
        final int dstBottom;

        FitPlacement(
            int srcLeft,
            int srcTop,
            int srcRight,
            int srcBottom,
            int dstLeft,
            int dstTop,
            int dstRight,
            int dstBottom
        ) {
            this.srcLeft = srcLeft;
            this.srcTop = srcTop;
            this.srcRight = srcRight;
            this.srcBottom = srcBottom;
            this.dstLeft = dstLeft;
            this.dstTop = dstTop;
            this.dstRight = dstRight;
            this.dstBottom = dstBottom;
        }
    }

    /**
     * Computes distortion-free resize/padding (contain) or center-crop placement
     * from any input dimensions (e.g. 832x624 4:3) into fixed model dimensions (512x320).
     */
    static FitPlacement computeFitPlacement(int srcW, int srcH, int targetW, int targetH, boolean crop) {
        int safeSrcW = Math.max(1, srcW);
        int safeSrcH = Math.max(1, srcH);
        int safeDstW = Math.max(1, targetW);
        int safeDstH = Math.max(1, targetH);

        if (crop) {
            double want = (double) safeDstW / (double) safeDstH;
            double have = (double) safeSrcW / (double) safeSrcH;
            if (Math.abs(want - have) < 1e-3) {
                return new FitPlacement(0, 0, safeSrcW, safeSrcH, 0, 0, safeDstW, safeDstH);
            }
            if (have > want) {
                int cw = Math.min(safeSrcW, Math.max(1, (int) Math.round(safeSrcH * want)));
                int x0 = Math.max(0, (safeSrcW - cw) / 2);
                return new FitPlacement(x0, 0, x0 + cw, safeSrcH, 0, 0, safeDstW, safeDstH);
            }
            int ch = Math.min(safeSrcH, Math.max(1, (int) Math.round(safeSrcW / want)));
            int y0 = Math.max(0, (safeSrcH - ch) / 2);
            return new FitPlacement(0, y0, safeSrcW, y0 + ch, 0, 0, safeDstW, safeDstH);
        }

        // Default contain-and-pad: preserves full subject and exact aspect ratio without distortion
        double scale = Math.min((double) safeDstW / (double) safeSrcW, (double) safeDstH / (double) safeSrcH);
        int drawW = Math.min(safeDstW, Math.max(1, (int) Math.round(safeSrcW * scale)));
        int drawH = Math.min(safeDstH, Math.max(1, (int) Math.round(safeSrcH * scale)));
        int dx = Math.max(0, (safeDstW - drawW) / 2);
        int dy = Math.max(0, (safeDstH - drawH) / 2);
        return new FitPlacement(0, 0, safeSrcW, safeSrcH, dx, dy, dx + drawW, dy + drawH);
    }

    private static int parsePadColor(String hex) {
        if (hex == null || hex.trim().isEmpty()) return Color.BLACK;
        try {
            return Color.parseColor(hex.trim());
        } catch (IllegalArgumentException ignored) {
            return Color.BLACK;
        }
    }

    private static float[] bitmapToCthwNormalized(
        Bitmap src,
        int targetW,
        int targetH,
        boolean crop,
        int padColor,
        boolean replicateEdgePad
    ) throws IOException {
        if (src == null || src.isRecycled() || src.getWidth() <= 0 || src.getHeight() <= 0) {
            throw new IOException("참조 이미지가 올바르지 않습니다.");
        }
        Bitmap canvasBmp = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888);
        try {
            Canvas canvas = new Canvas(canvasBmp);
            canvas.drawColor(padColor);
            FitPlacement place = computeFitPlacement(src.getWidth(), src.getHeight(), targetW, targetH, crop);
            Rect srcRect = new Rect(place.srcLeft, place.srcTop, place.srcRight, place.srcBottom);
            RectF dstRect = new RectF(place.dstLeft, place.dstTop, place.dstRight, place.dstBottom);
            Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);
            canvas.drawBitmap(src, srcRect, dstRect, paint);

            // Replicate border pixels into padded margins when reverse-crop is active so VAE 3x3 convolutions
            // do not bleed solid black/white bar edges into the cropped output boundary.
            if (replicateEdgePad && !crop) {
                if (place.dstLeft > 0) {
                    canvas.drawBitmap(
                        canvasBmp,
                        new Rect(place.dstLeft, place.dstTop, place.dstLeft + 1, place.dstBottom),
                        new Rect(0, place.dstTop, place.dstLeft, place.dstBottom),
                        null
                    );
                }
                if (place.dstRight < targetW) {
                    canvas.drawBitmap(
                        canvasBmp,
                        new Rect(place.dstRight - 1, place.dstTop, place.dstRight, place.dstBottom),
                        new Rect(place.dstRight, place.dstTop, targetW, place.dstBottom),
                        null
                    );
                }
                if (place.dstTop > 0) {
                    canvas.drawBitmap(
                        canvasBmp,
                        new Rect(0, place.dstTop, targetW, place.dstTop + 1),
                        new Rect(0, 0, targetW, place.dstTop),
                        null
                    );
                }
                if (place.dstBottom < targetH) {
                    canvas.drawBitmap(
                        canvasBmp,
                        new Rect(0, place.dstBottom - 1, targetW, place.dstBottom),
                        new Rect(0, place.dstBottom, targetW, targetH),
                        null
                    );
                }
            }

            int plane = targetW * targetH;
            int[] px = new int[plane];
            canvasBmp.getPixels(px, 0, targetW, 0, 0, targetW, targetH);
            float[] out = new float[3 * plane];
            for (int i = 0; i < plane; i++) {
                int p = px[i];
                out[i] = ((p >> 16) & 0xFF) / 127.5f - 1f;
                out[plane + i] = ((p >> 8) & 0xFF) / 127.5f - 1f;
                out[2 * plane + i] = (p & 0xFF) / 127.5f - 1f;
            }
            return out;
        } finally {
            if (!canvasBmp.isRecycled()) {
                canvasBmp.recycle();
            }
        }
    }

    /**
     * Writes full stack trace to diagnostic log and maps any JVM/class/native Throwable
     * into natural Korean user guidance without exposing raw Java class names.
     */
    static String recordAndFormatUserError(Context ctx, Throwable t) {
        if (ctx != null && t != null) {
            writeDiagnosticErrorLog(ctx, t);
        }
        return formatUserErrorMessage(t);
    }

    static String formatUserErrorMessage(Throwable t) {
        if (t == null) {
            return "영상 생성 중 알 수 없는 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.";
        }
        Throwable root = t;
        int depth = 0;
        while (root.getCause() != null && root.getCause() != root && depth < 8) {
            root = root.getCause();
            depth++;
        }

        if (t instanceof OutOfMemoryError || root instanceof OutOfMemoryError) {
            return "기기 메모리가 부족해 영상 생성을 계속할 수 없습니다. 다른 앱을 닫고 다시 시도해 주세요.";
        }
        if (t instanceof UnsatisfiedLinkError || root instanceof UnsatisfiedLinkError) {
            return "로컬 영상 실행 라이브러리를 불러오지 못했습니다. 앱을 최신 버전으로 다시 설치해 주세요.";
        }
        if (
            t instanceof ExceptionInInitializerError
                || t instanceof NoClassDefFoundError
                || root instanceof ExceptionInInitializerError
                || root instanceof NoClassDefFoundError
        ) {
            return "영상 텍스트 분석기 초기화 중 오류가 발생했습니다. 모델 구성 파일을 확인한 뒤 다시 시도해 주세요.";
        }

        String msg = t.getMessage() != null ? t.getMessage().trim() : "";
        String rootMsg = root.getMessage() != null ? root.getMessage().trim() : "";
        String candidate = !msg.isEmpty() ? msg : rootMsg;

        if (isRawTechnicalErrorText(candidate)) {
            if (candidate.contains("Tokenizer") || candidate.contains("Pattern") || candidate.contains("vocab") || candidate.contains("merges")) {
                return "프롬프트 토크나이저를 준비하는 중 문제가 발생했습니다. 토크나이저 파일을 확인하고 다시 시도해 주세요.";
            }
            if (candidate.toLowerCase(Locale.ROOT).contains("out of memory") || candidate.toLowerCase(Locale.ROOT).contains("oom")) {
                return "기기 메모리가 부족해 영상 생성을 계속할 수 없습니다. 다른 앱을 닫고 다시 시도해 주세요.";
            }
            return "로컬 영상 생성 중 내부 처리 오류가 발생했습니다. 진단 로그를 확인하거나 모델 구성품을 점검해 주세요.";
        }
        return candidate;
    }

    static boolean isRawTechnicalErrorText(String text) {
        if (text == null || text.trim().isEmpty()) return true;
        String s = text.trim();
        if (s.contains("com.korastudio.") || s.contains("java.lang.") || s.contains("android.") || s.contains("dalvik.")) {
            return true;
        }
        if (s.contains("$ClipBpeTokenizer") || s.contains("$T5SentencePieceTokenizer") || s.contains("$LiteRtCpuBackend")) {
            return true;
        }
        return s.matches("^[A-Za-z0-9_.]+\\$[A-Za-z0-9_$]+$");
    }

    private static void writeDiagnosticErrorLog(Context ctx, Throwable t) {
        try {
            Log.e("KoraNeodragon", "Neodragon generation failed", t);
        } catch (Throwable ignored) {
            // Ignore when running in non-Android unit test JVM
        }
        try {
            File logDir = new File(ctx.getFilesDir(), "rona_logs");
            if (!logDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                logDir.mkdirs();
            }
            File logFile = new File(logDir, "neodragon_last_error.log");
            StringWriter sw = new StringWriter();
            PrintWriter pw = new PrintWriter(sw);
            pw.println("timestamp=" + System.currentTimeMillis());
            t.printStackTrace(pw);
            pw.flush();
            try (FileOutputStream fos = new FileOutputStream(logFile, false)) {
                fos.write(sw.toString().getBytes(StandardCharsets.UTF_8));
            }
        } catch (Throwable ignored) {
            // Best-effort diagnostic log only
        }
    }

    // ==================== Latent Math & Pyramid Flow Scheduler ====================

    private static final class Latent4D {
        final int c;
        final int t;
        final int h;
        final int w;
        final float[] data;

        Latent4D(int c, int t, int h, int w) {
            this(c, t, h, w, new float[c * t * h * w]);
        }

        Latent4D(int c, int t, int h, int w, float[] data) {
            this.c = c;
            this.t = t;
            this.h = h;
            this.w = w;
            this.data = data;
        }
    }

    private static Latent4D bilinearResize(Latent4D x, int newH, int newW) {
        if (x.h == newH && x.w == newW) return x;
        Latent4D out = new Latent4D(x.c, x.t, newH, newW);
        double sy = (double) x.h / (double) newH;
        double sx = (double) x.w / (double) newW;

        int[] ys0 = new int[newH];
        int[] ys1 = new int[newH];
        double[] wy = new double[newH];
        for (int i = 0; i < newH; i++) {
            double src = (i + 0.5) * sy - 0.5;
            double fl = Math.floor(src);
            int y0 = (int) fl;
            wy[i] = src - fl;
            ys0[i] = Math.max(0, Math.min(x.h - 1, y0));
            ys1[i] = Math.max(0, Math.min(x.h - 1, y0 + 1));
            if (y0 < 0 || y0 > x.h - 1) wy[i] = 0.0;
        }

        int[] xs0 = new int[newW];
        int[] xs1 = new int[newW];
        double[] wx = new double[newW];
        for (int j = 0; j < newW; j++) {
            double src = (j + 0.5) * sx - 0.5;
            double fl = Math.floor(src);
            int x0 = (int) fl;
            wx[j] = src - fl;
            xs0[j] = Math.max(0, Math.min(x.w - 1, x0));
            xs1[j] = Math.max(0, Math.min(x.w - 1, x0 + 1));
            if (x0 < 0 || x0 > x.w - 1) wx[j] = 0.0;
        }

        int sPlane = x.h * x.w;
        int dPlane = newH * newW;
        for (int ci = 0; ci < x.c; ci++) {
            for (int ti = 0; ti < x.t; ti++) {
                int sBase = (ci * x.t + ti) * sPlane;
                int dBase = (ci * out.t + ti) * dPlane;
                for (int i = 0; i < newH; i++) {
                    double a = wy[i];
                    int r0 = sBase + ys0[i] * x.w;
                    int r1 = sBase + ys1[i] * x.w;
                    int dRow = dBase + i * newW;
                    for (int j = 0; j < newW; j++) {
                        double b = wx[j];
                        float v00 = x.data[r0 + xs0[j]];
                        float v01 = x.data[r0 + xs1[j]];
                        float v10 = x.data[r1 + xs0[j]];
                        float v11 = x.data[r1 + xs1[j]];
                        double top = v00 + (v01 - v00) * b;
                        double bot = v10 + (v11 - v10) * b;
                        out.data[dRow + j] = (float) (top + (bot - top) * a);
                    }
                }
            }
        }
        return out;
    }

    private static Latent4D nearest2x(Latent4D x) {
        Latent4D out = new Latent4D(x.c, x.t, x.h * 2, x.w * 2);
        int sPlane = x.h * x.w;
        int dPlane = out.h * out.w;
        for (int ci = 0; ci < x.c; ci++) {
            for (int ti = 0; ti < x.t; ti++) {
                int sBase = (ci * x.t + ti) * sPlane;
                int dBase = (ci * out.t + ti) * dPlane;
                for (int i = 0; i < out.h; i++) {
                    int sRow = sBase + (i >> 1) * x.w;
                    int dRow = dBase + i * out.w;
                    for (int j = 0; j < out.w; j++) {
                        out.data[dRow + j] = x.data[sRow + (j >> 1)];
                    }
                }
            }
        }
        return out;
    }

    private static Latent4D[] buildPyramid(Latent4D x, int numStages) {
        Latent4D[] res = new Latent4D[numStages];
        Latent4D cur = x;
        res[numStages - 1] = cur;
        for (int s = numStages - 2; s >= 0; s--) {
            cur = bilinearResize(cur, cur.h / 2, cur.w / 2);
            res[s] = cur;
        }
        return res;
    }

    private static Latent4D downsampleNoise2x(Latent4D x, int times) {
        Latent4D cur = x;
        for (int k = 0; k < times; k++) {
            cur = bilinearResize(cur, cur.h / 2, cur.w / 2);
            for (int i = 0; i < cur.data.length; i++) {
                cur.data[i] *= 2.0f;
            }
        }
        return cur;
    }

    private static float[][] computeBlockNoiseCholesky(double gamma) {
        double[][] cov = new double[4][4];
        for (int i = 0; i < 4; i++) {
            for (int j = 0; j < 4; j++) {
                cov[i][j] = (i == j ? (1.0 + gamma) : 0.0) - gamma;
            }
        }
        double[][] L = new double[4][4];
        for (int i = 0; i < 4; i++) {
            for (int j = 0; j <= i; j++) {
                double sum = cov[i][j];
                for (int k = 0; k < j; k++) {
                    sum -= L[i][k] * L[j][k];
                }
                if (i == j) {
                    L[i][j] = sum > 1e-12 ? Math.sqrt(sum) : 0.0;
                } else {
                    L[i][j] = L[j][j] > 1e-12 ? (sum / L[j][j]) : 0.0;
                }
            }
        }
        float[][] out = new float[4][4];
        for (int i = 0; i < 4; i++) {
            for (int j = 0; j < 4; j++) {
                out[i][j] = (float) L[i][j];
            }
        }
        return out;
    }

    private static Latent4D upsamplePyramidal(
        Latent4D x,
        double origSigma,
        double gamma,
        float[][] chol,
        Random rng
    ) {
        Latent4D up = nearest2x(x);
        double alpha = 1.0 / (Math.sqrt(1.0 + (1.0 / gamma)) * (1.0 - origSigma) + origSigma);
        double beta = alpha * (1.0 - origSigma) / Math.sqrt(gamma);

        float[] z = new float[4];
        float[] v = new float[4];
        int plane = up.h * up.w;
        for (int ci = 0; ci < up.c; ci++) {
            for (int ti = 0; ti < up.t; ti++) {
                int base = (ci * up.t + ti) * plane;
                for (int by = 0; by < up.h / 2; by++) {
                    for (int bx = 0; bx < up.w / 2; bx++) {
                        for (int k = 0; k < 4; k++) z[k] = (float) rng.nextGaussian();
                        for (int r = 0; r < 4; r++) {
                            float acc = 0f;
                            for (int k = 0; k <= r; k++) acc += chol[r][k] * z[k];
                            v[r] = acc;
                        }
                        int i00 = base + (2 * by) * up.w + (2 * bx);
                        int i01 = i00 + 1;
                        int i10 = base + (2 * by + 1) * up.w + (2 * bx);
                        int i11 = i10 + 1;
                        up.data[i00] = (float) (alpha * up.data[i00] + beta * v[0]);
                        up.data[i01] = (float) (alpha * up.data[i01] + beta * v[1]);
                        up.data[i10] = (float) (alpha * up.data[i10] + beta * v[2]);
                        up.data[i11] = (float) (alpha * up.data[i11] + beta * v[3]);
                    }
                }
            }
        }
        return up;
    }

    /**
     * Distributes total requested sampling steps across the 3 PyramidFlow spatial stages
     * (minimum 1 step per stage; remainder allocated from highest-resolution stage downward).
     */
    static int[] distributeStepsAcrossStages(int requestedSteps) {
        int clamped = Math.max(PYRAMID_STAGES, Math.min(60, requestedSteps));
        int base = clamped / PYRAMID_STAGES;
        int rem = clamped % PYRAMID_STAGES;
        int[] out = new int[PYRAMID_STAGES];
        for (int s = 0; s < PYRAMID_STAGES; s++) {
            out[s] = base;
        }
        for (int s = PYRAMID_STAGES - 1; s >= 0 && rem > 0; s--, rem--) {
            out[s] += 1;
        }
        return out;
    }

    static final class FrameColorStats {
        final float[] mean = new float[3];
        final float[] std = new float[3];
        final float chromaRms;

        FrameColorStats(float mR, float mG, float mB, float sR, float sG, float sB, float chromaRms) {
            this.mean[0] = mR;
            this.mean[1] = mG;
            this.mean[2] = mB;
            this.std[0] = Math.max(0.05f, sR);
            this.std[1] = Math.max(0.05f, sG);
            this.std[2] = Math.max(0.05f, sB);
            this.chromaRms = Math.max(0.08f, chromaRms);
        }
    }

    static final class LatentChannelStats {
        final float[] mean;
        final float[] std;

        LatentChannelStats(float[] mean, float[] std) {
            this.mean = mean;
            this.std = std;
        }
    }

    private static float softKneeUnit(float v, float knee) {
        if (Float.isNaN(v) || Float.isInfinite(v)) return 0f;
        float av = Math.abs(v);
        if (av <= knee) return v;
        float span = Math.max(1e-4f, 1.0f - knee);
        float compressed = knee + span * (float) Math.tanh((av - knee) / span);
        return v >= 0f ? compressed : -compressed;
    }

    /**
     * Computes per-channel RGB mean, std, and chroma RMS on the active (non-padded) region
     * of a single [3, H, W] float32 frame in [-1, 1].
     */
    static FrameColorStats computeFrameColorStats(float[] frameCthw, int w, int h, CropRect activeRect) {
        int plane = w * h;
        int x0 = activeRect != null ? Math.max(0, activeRect.left) : 0;
        int y0 = activeRect != null ? Math.max(0, activeRect.top) : 0;
        int x1 = activeRect != null ? Math.min(w, activeRect.left + activeRect.width) : w;
        int y1 = activeRect != null ? Math.min(h, activeRect.top + activeRect.height) : h;
        if (x1 <= x0 || y1 <= y0) {
            x0 = 0; y0 = 0; x1 = w; y1 = h;
        }
        double sumR = 0.0, sumG = 0.0, sumB = 0.0;
        long count = 0L;
        for (int y = y0; y < y1; y++) {
            int row = y * w;
            for (int x = x0; x < x1; x++) {
                int idx = row + x;
                float r = frameCthw[idx];
                float g = frameCthw[plane + idx];
                float b = frameCthw[2 * plane + idx];
                if (Float.isNaN(r) || Float.isInfinite(r)) r = 0f;
                if (Float.isNaN(g) || Float.isInfinite(g)) g = 0f;
                if (Float.isNaN(b) || Float.isInfinite(b)) b = 0f;
                sumR += r;
                sumG += g;
                sumB += b;
                count++;
            }
        }
        if (count <= 0L) {
            return new FrameColorStats(0f, 0f, 0f, 0.4f, 0.4f, 0.4f, 0.25f);
        }
        float mR = (float) (sumR / count);
        float mG = (float) (sumG / count);
        float mB = (float) (sumB / count);
        double varR = 0.0, varG = 0.0, varB = 0.0, chromaSq = 0.0;
        for (int y = y0; y < y1; y++) {
            int row = y * w;
            for (int x = x0; x < x1; x++) {
                int idx = row + x;
                float r = frameCthw[idx];
                float g = frameCthw[plane + idx];
                float b = frameCthw[2 * plane + idx];
                if (Float.isNaN(r) || Float.isInfinite(r)) r = mR;
                if (Float.isNaN(g) || Float.isInfinite(g)) g = mG;
                if (Float.isNaN(b) || Float.isInfinite(b)) b = mB;
                double dr = r - mR;
                double dg = g - mG;
                double db = b - mB;
                varR += dr * dr;
                varG += dg * dg;
                varB += db * db;
                double luma = 0.299 * r + 0.587 * g + 0.114 * b;
                double cr = r - luma;
                double cg = g - luma;
                double cb = b - luma;
                chromaSq += (cr * cr + cg * cg + cb * cb) / 3.0;
            }
        }
        return new FrameColorStats(
            mR,
            mG,
            mB,
            (float) Math.sqrt(varR / count),
            (float) Math.sqrt(varG / count),
            (float) Math.sqrt(varB / count),
            (float) Math.sqrt(chromaSq / count)
        );
    }

    /**
     * Re-replicates clean border pixels into padded letterbox/pillarbox margins in float32 space
     * so Causal VAE 3x3 convolutions never bleed margin drift inward on chained chunks.
     */
    static void replicateEdgePaddingFloat(float[] frameCthw, int w, int h, CropRect rect) {
        if (frameCthw == null || rect == null) return;
        int left = Math.max(0, Math.min(w - 1, rect.left));
        int top = Math.max(0, Math.min(h - 1, rect.top));
        int right = Math.max(left + 1, Math.min(w, rect.left + rect.width));
        int bottom = Math.max(top + 1, Math.min(h, rect.top + rect.height));
        int plane = w * h;
        for (int c = 0; c < 3; c++) {
            int base = c * plane;
            if (left > 0) {
                for (int y = top; y < bottom; y++) {
                    int row = base + y * w;
                    float edge = frameCthw[row + left];
                    for (int x = 0; x < left; x++) {
                        frameCthw[row + x] = edge;
                    }
                }
            }
            if (right < w) {
                for (int y = top; y < bottom; y++) {
                    int row = base + y * w;
                    float edge = frameCthw[row + right - 1];
                    for (int x = right; x < w; x++) {
                        frameCthw[row + x] = edge;
                    }
                }
            }
            if (top > 0) {
                int srcRow = base + top * w;
                for (int y = 0; y < top; y++) {
                    System.arraycopy(frameCthw, srcRow, frameCthw, base + y * w, w);
                }
            }
            if (bottom < h) {
                int srcRow = base + (bottom - 1) * w;
                for (int y = bottom; y < h; y++) {
                    System.arraycopy(frameCthw, srcRow, frameCthw, base + y * w, w);
                }
            }
        }
    }

    /**
     * Stabilizes the raw float32 frame-8 seed before re-encoding into the next chunk:
     * 1) Re-anchors per-channel (mean, std) toward chunk-0 reference to stop shadow crush & color shift.
     * 2) Applies mid-saturation chroma damping and luminance-preserving magenta-tint drift suppression.
     * 3) Suppresses 8px vertical banding via column-phase mean correction and horizontal 5-tap smoothing.
     */
    static void stabilizeSeedFrameFloat(
        float[] frameCthw,
        int w,
        int h,
        CropRect activeRect,
        FrameColorStats refStats
    ) {
        if (frameCthw == null || refStats == null) return;
        applyFrameColorStabilization(
            frameCthw, 0, w * h, 2 * w * h, w, h, activeRect, refStats,
            0.85f, 0.75f, 0.90f, true
        );
    }

    /**
     * Applies milder exposure/color/chroma drift stabilization to decoded output frames on chunk > 0
     * so multi-chunk videos keep natural color continuity without visible chunk jumps.
     */
    static void stabilizeOutputFrameFloat(
        float[] videoTensor,
        int frameIdx,
        int w,
        int h,
        CropRect activeRect,
        FrameColorStats refStats
    ) {
        if (videoTensor == null || refStats == null) return;
        int plane = w * h;
        int rBase = (0 * VIDEO_FRAMES + frameIdx) * plane;
        int gBase = (1 * VIDEO_FRAMES + frameIdx) * plane;
        int bBase = (2 * VIDEO_FRAMES + frameIdx) * plane;
        applyFrameColorStabilization(
            videoTensor, rBase, gBase, bBase, w, h, activeRect, refStats,
            0.40f, 0.35f, 0.94f, false
        );
    }

    private static void applyFrameColorStabilization(
        float[] buf,
        int rBase,
        int gBase,
        int bBase,
        int w,
        int h,
        CropRect activeRect,
        FrameColorStats refStats,
        float meanPull,
        float stdPull,
        float knee,
        boolean applyAntiGrid
    ) {
        int plane = w * h;
        int x0 = activeRect != null ? Math.max(0, activeRect.left) : 0;
        int y0 = activeRect != null ? Math.max(0, activeRect.top) : 0;
        int x1 = activeRect != null ? Math.min(w, activeRect.left + activeRect.width) : w;
        int y1 = activeRect != null ? Math.min(h, activeRect.top + activeRect.height) : h;
        if (x1 <= x0 || y1 <= y0) {
            x0 = 0; y0 = 0; x1 = w; y1 = h;
        }

        double sumR = 0.0, sumG = 0.0, sumB = 0.0;
        long count = 0L;
        for (int y = y0; y < y1; y++) {
            int row = y * w;
            for (int x = x0; x < x1; x++) {
                int i = row + x;
                float r = buf[rBase + i];
                float g = buf[gBase + i];
                float b = buf[bBase + i];
                if (Float.isNaN(r) || Float.isInfinite(r)) r = 0f;
                if (Float.isNaN(g) || Float.isInfinite(g)) g = 0f;
                if (Float.isNaN(b) || Float.isInfinite(b)) b = 0f;
                sumR += r;
                sumG += g;
                sumB += b;
                count++;
            }
        }
        if (count <= 0L) return;

        float curMeanR = (float) (sumR / count);
        float curMeanG = (float) (sumG / count);
        float curMeanB = (float) (sumB / count);
        double varR = 0.0, varG = 0.0, varB = 0.0, chromaSq = 0.0;
        for (int y = y0; y < y1; y++) {
            int row = y * w;
            for (int x = x0; x < x1; x++) {
                int i = row + x;
                float r = buf[rBase + i];
                float g = buf[gBase + i];
                float b = buf[bBase + i];
                if (Float.isNaN(r) || Float.isInfinite(r)) r = curMeanR;
                if (Float.isNaN(g) || Float.isInfinite(g)) g = curMeanG;
                if (Float.isNaN(b) || Float.isInfinite(b)) b = curMeanB;
                double dr = r - curMeanR;
                double dg = g - curMeanG;
                double db = b - curMeanB;
                varR += dr * dr;
                varG += dg * dg;
                varB += db * db;
                double luma = 0.299 * r + 0.587 * g + 0.114 * b;
                double cr = r - luma;
                double cg = g - luma;
                double cb = b - luma;
                chromaSq += (cr * cr + cg * cg + cb * cb) / 3.0;
            }
        }
        float curStdR = Math.max(0.05f, (float) Math.sqrt(varR / count));
        float curStdG = Math.max(0.05f, (float) Math.sqrt(varG / count));
        float curStdB = Math.max(0.05f, (float) Math.sqrt(varB / count));
        float curChroma = Math.max(0.05f, (float) Math.sqrt(chromaSq / count));

        float targetMeanR = curMeanR + meanPull * (refStats.mean[0] - curMeanR);
        float targetMeanG = curMeanG + meanPull * (refStats.mean[1] - curMeanG);
        float targetMeanB = curMeanB + meanPull * (refStats.mean[2] - curMeanB);

        // Luminance-neutral residual magenta-tint ((R+B)/2 - G) re-anchoring toward chunk-0 reference
        float refMagenta = 0.5f * (refStats.mean[0] + refStats.mean[2]) - refStats.mean[1];
        float curTargetMagenta = 0.5f * (targetMeanR + targetMeanB) - targetMeanG;
        float magResidual = curTargetMagenta - refMagenta;
        float magGlobalCorr = magResidual * (applyAntiGrid ? 0.80f : 0.45f);
        targetMeanR -= magGlobalCorr * 0.587f;
        targetMeanG += magGlobalCorr * 0.413f;
        targetMeanB -= magGlobalCorr * 0.587f;

        float targetStdR = curStdR + stdPull * (refStats.std[0] - curStdR);
        float targetStdG = curStdG + stdPull * (refStats.std[1] - curStdG);
        float targetStdB = curStdB + stdPull * (refStats.std[2] - curStdB);

        float gainMin = applyAntiGrid ? 0.65f : 0.72f;
        float gainMax = applyAntiGrid ? 1.50f : 1.38f;
        float gainR = Math.max(gainMin, Math.min(gainMax, targetStdR / curStdR));
        float gainG = Math.max(gainMin, Math.min(gainMax, targetStdG / curStdG));
        float gainB = Math.max(gainMin, Math.min(gainMax, targetStdB / curStdB));

        float maxChroma = refStats.chromaRms * (applyAntiGrid ? 1.05f : 1.12f);
        float chromaGain = curChroma > maxChroma ? Math.max(0.50f, maxChroma / curChroma) : 1.0f;
        float satKnee = applyAntiGrid ? 0.48f : 0.62f;
        float satSlope = applyAntiGrid ? 0.24f : 0.28f;
        float magPixelThreshold = applyAntiGrid ? 0.14f : 0.22f;
        float magPosDamp = applyAntiGrid ? 0.62f : 0.35f;
        float magNegDamp = applyAntiGrid ? 0.35f : 0.20f;

        for (int i = 0; i < plane; i++) {
            float r = buf[rBase + i];
            float g = buf[gBase + i];
            float b = buf[bBase + i];
            if (Float.isNaN(r) || Float.isInfinite(r)) r = curMeanR;
            if (Float.isNaN(g) || Float.isInfinite(g)) g = curMeanG;
            if (Float.isNaN(b) || Float.isInfinite(b)) b = curMeanB;

            r = (r - curMeanR) * gainR + targetMeanR;
            g = (g - curMeanG) * gainG + targetMeanG;
            b = (b - curMeanB) * gainB + targetMeanB;

            // Luminance-neutral per-pixel magenta/green tint drift damping
            float pxMag = (0.5f * (r + b) - g) - refMagenta;
            if (pxMag > magPixelThreshold) {
                float corr = (pxMag - magPixelThreshold) * magPosDamp;
                r -= corr * 0.587f;
                g += corr * 0.413f;
                b -= corr * 0.587f;
            } else if (pxMag < -magPixelThreshold) {
                float corr = (pxMag + magPixelThreshold) * magNegDamp;
                r -= corr * 0.587f;
                g += corr * 0.413f;
                b -= corr * 0.587f;
            }

            // Global + per-pixel mid/high-saturation soft-knee damping (stops neon magenta/cyan creep)
            float luma = 0.299f * r + 0.587f * g + 0.114f * b;
            float cr = (r - luma) * chromaGain;
            float cg = (g - luma) * chromaGain;
            float cb = (b - luma) * chromaGain;
            float satMag = Math.max(Math.abs(cr), Math.max(Math.abs(cg), Math.abs(cb)));
            if (satMag > satKnee) {
                float damp = (satKnee + satSlope * (float) Math.tanh((satMag - satKnee) / 0.35f)) / satMag;
                cr *= damp;
                cg *= damp;
                cb *= damp;
            }

            buf[rBase + i] = softKneeUnit(luma + cr, knee);
            buf[gBase + i] = softKneeUnit(luma + cg, knee);
            buf[bBase + i] = softKneeUnit(luma + cb, knee);
        }

        if (applyAntiGrid && w >= 8 && h >= 3) {
            // Seed-only 8px vertical banding suppression:
            // 1) Remove 8px column-phase periodic mean bias (x % 8 notch)
            // 2) Apply horizontal 5-tap [1,4,6,4,1]/16 smoothing (3-tap at borders) to damp seam ringing
            final float phaseDamp = 0.80f;
            final float hBlend = 0.32f;
            float[] scratch = new float[plane];
            double[] phaseSum = new double[8];
            int[] phaseCnt = new int[8];
            float[] phaseOffset = new float[8];
            int[] bases = new int[] { rBase, gBase, bBase };
            for (int base : bases) {
                Arrays.fill(phaseSum, 0.0);
                Arrays.fill(phaseCnt, 0);
                for (int y = y0; y < y1; y++) {
                    int row = y * w;
                    for (int x = x0; x < x1; x++) {
                        int p = x & 7;
                        phaseSum[p] += buf[base + row + x];
                        phaseCnt[p]++;
                    }
                }
                double meanSum = 0.0;
                int validPhases = 0;
                for (int p = 0; p < 8; p++) {
                    if (phaseCnt[p] > 0) {
                        phaseOffset[p] = (float) (phaseSum[p] / phaseCnt[p]);
                        meanSum += phaseOffset[p];
                        validPhases++;
                    } else {
                        phaseOffset[p] = 0f;
                    }
                }
                if (validPhases == 8) {
                    float overallPhaseMean = (float) (meanSum / 8.0);
                    for (int p = 0; p < 8; p++) {
                        phaseOffset[p] = (phaseOffset[p] - overallPhaseMean) * phaseDamp;
                    }
                    for (int y = 0; y < h; y++) {
                        int row = y * w;
                        for (int x = 0; x < w; x++) {
                            int idx = row + x;
                            float v = buf[base + idx] - phaseOffset[x & 7];
                            buf[base + idx] = Math.max(-1.0f, Math.min(1.0f, v));
                        }
                    }
                }

                System.arraycopy(buf, base, scratch, 0, plane);
                for (int y = 0; y < h; y++) {
                    int row = y * w;
                    for (int x = 1; x < w - 1; x++) {
                        int idx = row + x;
                        float hSmooth;
                        if (x >= 2 && x <= w - 3) {
                            hSmooth = (scratch[idx - 2] + 4.0f * scratch[idx - 1] + 6.0f * scratch[idx]
                                + 4.0f * scratch[idx + 1] + scratch[idx + 2]) * (1.0f / 16.0f);
                        } else {
                            hSmooth = (scratch[idx - 1] + 2.0f * scratch[idx] + scratch[idx + 1]) * 0.25f;
                        }
                        float blended = scratch[idx] * (1.0f - hBlend) + hSmooth * hBlend;
                        buf[base + idx] = Math.max(-1.0f, Math.min(1.0f, blended));
                    }
                }
            }
        }
    }

    /**
     * Captures per-channel (mean, std) of the normalized VAE anchor latent [C, H, W].
     */
    static LatentChannelStats computeLatentChannelStats(float[] unit, int channels, int plane) {
        float[] mean = new float[channels];
        float[] std = new float[channels];
        for (int c = 0; c < channels; c++) {
            int base = c * plane;
            double sum = 0.0;
            for (int i = 0; i < plane; i++) {
                float v = unit[base + i];
                if (Float.isNaN(v) || Float.isInfinite(v)) v = 0f;
                sum += v;
            }
            float m = (float) (sum / plane);
            double var = 0.0;
            for (int i = 0; i < plane; i++) {
                float v = unit[base + i];
                if (Float.isNaN(v) || Float.isInfinite(v)) v = m;
                double d = v - m;
                var += d * d;
            }
            mean[c] = m;
            std[c] = Math.max(0.10f, (float) Math.sqrt(var / plane));
        }
        return new LatentChannelStats(mean, std);
    }

    /**
     * Keeps chained conditioning latents inside INT4 DiT's calibrated activation envelope
     * by softly pulling per-channel (mean, std) toward chunk 0 and soft-clamping >3.5 sigma outliers.
     */
    static void stabilizeLatentUnit(float[] unit, int channels, int plane, LatentChannelStats ref) {
        if (unit == null || ref == null) return;
        for (int c = 0; c < channels; c++) {
            int base = c * plane;
            double sum = 0.0;
            for (int i = 0; i < plane; i++) {
                float v = unit[base + i];
                if (Float.isNaN(v) || Float.isInfinite(v)) v = 0f;
                sum += v;
            }
            float curM = (float) (sum / plane);
            double var = 0.0;
            for (int i = 0; i < plane; i++) {
                float v = unit[base + i];
                if (Float.isNaN(v) || Float.isInfinite(v)) v = curM;
                double d = v - curM;
                var += d * d;
            }
            float curS = Math.max(0.10f, (float) Math.sqrt(var / plane));
            float targetM = curM + 0.70f * (ref.mean[c] - curM);
            float targetS = curS + 0.70f * (ref.std[c] - curS);
            float gain = Math.max(0.65f, Math.min(1.50f, targetS / curS));
            float limit = Math.max(3.5f * ref.std[c], 2.5f);
            for (int i = 0; i < plane; i++) {
                float v = unit[base + i];
                if (Float.isNaN(v) || Float.isInfinite(v)) v = curM;
                float centered = (v - curM) * gain;
                float ac = Math.abs(centered);
                if (ac > limit) {
                    centered = (centered >= 0f ? 1f : -1f) * (limit + 0.5f * (float) Math.tanh((ac - limit) / 1.5f));
                }
                unit[base + i] = targetM + centered;
            }
        }
    }

    /**
     * Guards against NaN/Inf and extreme latent activations before Causal Video VAE decoding.
     */
    static void sanitizeLatentForDecode(float[] latent) {
        if (latent == null) return;
        final float knee = 4.5f;
        for (int i = 0; i < latent.length; i++) {
            float v = latent[i];
            if (Float.isNaN(v) || Float.isInfinite(v)) {
                latent[i] = 0f;
            } else if (Math.abs(v) > knee) {
                float sign = v >= 0f ? 1f : -1f;
                latent[i] = sign * (knee + 1.5f * (float) Math.tanh((Math.abs(v) - knee) / 1.5f));
            }
        }
    }

    /**
     * Exact reproduction of PyramidFlowMatchEulerDiscreteScheduler._init_sigmas_for_each_stage()
     * with support for both 1-step-per-stage DMD (3 total steps) and multi-step Euler integration.
     */
    static final class PyramidSchedule {
        final double[] origStartSigmas;
        final float[] stageMaxTimesteps;
        final float[] stageMinTimesteps;

        PyramidSchedule(int trainingSteps, int stages, double gamma) {
            float[] sigmas = new float[trainingSteps];
            float[] timesteps = new float[trainingSteps];
            for (int i = 0; i < trainingSteps; i++) {
                float t = (float) (trainingSteps - i);
                sigmas[i] = t / (float) trainingSteps;
                timesteps[i] = sigmas[i] * (float) trainingSteps;
            }

            this.origStartSigmas = new double[stages];
            double[] stageDist = new double[stages];
            double totDist = 0.0;

            for (int s = 0; s < stages; s++) {
                double sr0 = (double) s / (double) stages;
                double sr1 = (double) (s + 1) / (double) stages;
                int startIdx = Math.max(0, (int) (sr0 * trainingSteps));
                int endIdx = Math.min(trainingSteps, (int) (sr1 * trainingSteps));
                double startSigma = sigmas[startIdx];
                double endSigma = endIdx < trainingSteps ? sigmas[endIdx] : 0.0;
                this.origStartSigmas[s] = startSigma;

                if (s != 0) {
                    double oriSigma = 1.0 - startSigma;
                    double corrected = (1.0 / (Math.sqrt(1.0 + (1.0 / gamma)) * (1.0 - oriSigma) + oriSigma)) * oriSigma;
                    startSigma = 1.0 - corrected;
                }
                stageDist[s] = startSigma - endSigma;
                totDist += stageDist[s];
            }

            this.stageMaxTimesteps = new float[stages];
            this.stageMinTimesteps = new float[stages];
            double accum = 0.0;
            for (int s = 0; s < stages; s++) {
                double startRatio = (s == 0) ? 0.0 : (accum / totDist);
                int idx = Math.max(0, Math.min(trainingSteps - 1, (int) (startRatio * trainingSteps)));
                this.stageMaxTimesteps[s] = timesteps[idx];
                accum += stageDist[s];
                if (s == stages - 1) {
                    this.stageMinTimesteps[s] = 1.0f;
                } else {
                    double endRatio = Math.min(1.0, accum / totDist);
                    int endIdx = Math.max(0, Math.min(trainingSteps - 1, (int) (endRatio * trainingSteps)));
                    this.stageMinTimesteps[s] = timesteps[endIdx];
                }
            }
        }

        float[] getStageTimesteps(int stage, int nSteps) {
            int n = Math.max(1, nSteps);
            float tMax = stageMaxTimesteps[stage];
            if (n == 1) {
                return new float[] { tMax };
            }
            float tMin = stageMinTimesteps[stage];
            float[] out = new float[n];
            for (int i = 0; i < n; i++) {
                double frac = (double) i / (double) (n - 1);
                out[i] = (float) (tMax + (tMin - tMax) * frac);
            }
            return out;
        }

        float[] getStageSigmas(int stage, int nSteps) {
            int n = Math.max(1, nSteps);
            float[] out = new float[n + 1];
            if (n == 1) {
                out[0] = 1.0f;
                out[1] = 0.0f;
                return out;
            }
            for (int i = 0; i < n; i++) {
                double frac = (double) i / (double) (n - 1);
                out[i] = (float) (1.0 - (1.0 - 0.001) * frac);
            }
            out[n] = 0.0f;
            return out;
        }
    }

    /**
     * Exact reproduction of LCMScheduler(set_alpha_to_one=False, original_inference_steps=4, steps_offset=1).
     */
    private static final class LcmScheduler {
        private static final double BETA_START = 0.00085;
        private static final double BETA_END = 0.012;
        private static final double TIMESTEP_SCALING = 10.0;
        private static final double SIGMA_DATA = 0.5;

        private final int[] timesteps;
        private final double[] alphasCumprod;
        private final double finalAlphaCumprod;

        static final class StepResult {
            final float[] prevSample;
            final float[] denoised;

            StepResult(float[] prevSample, float[] denoised) {
                this.prevSample = prevSample;
                this.denoised = denoised;
            }
        }

        LcmScheduler(int[] timesteps) {
            this.timesteps = timesteps;
            this.alphasCumprod = new double[NUM_TRAIN_TIMESTEPS];
            double bs = Math.sqrt(BETA_START);
            double be = Math.sqrt(BETA_END);
            double acc = 1.0;
            for (int i = 0; i < NUM_TRAIN_TIMESTEPS; i++) {
                double b = bs + (be - bs) * ((double) i / (double) (NUM_TRAIN_TIMESTEPS - 1));
                acc *= (1.0 - b * b);
                this.alphasCumprod[i] = acc;
            }
            this.finalAlphaCumprod = this.alphasCumprod[0];
        }

        StepResult step(float[] modelOutput, int t, float[] sample, int stepIndex, Random rng) {
            int prevT = (stepIndex + 1 < timesteps.length) ? timesteps[stepIndex + 1] : t;
            double alphaT = alphasCumprod[t];
            double alphaPrev = prevT >= 0 ? alphasCumprod[prevT] : finalAlphaCumprod;
            double betaT = 1.0 - alphaT;
            double betaPrev = 1.0 - alphaPrev;

            double st = t * TIMESTEP_SCALING;
            double d2 = SIGMA_DATA * SIGMA_DATA;
            double cSkip = d2 / (st * st + d2);
            double cOut = st / Math.sqrt(st * st + d2);

            double sqrtAlphaT = Math.sqrt(alphaT);
            double sqrtBetaT = Math.sqrt(betaT);
            int n = sample.length;
            float[] denoised = new float[n];
            for (int i = 0; i < n; i++) {
                double x0 = (sample[i] - sqrtBetaT * modelOutput[i]) / sqrtAlphaT;
                denoised[i] = (float) (cOut * x0 + cSkip * sample[i]);
            }
            if (stepIndex == timesteps.length - 1) {
                return new StepResult(denoised, denoised);
            }
            double sa = Math.sqrt(alphaPrev);
            double sb = Math.sqrt(betaPrev);
            float[] prev = new float[n];
            for (int i = 0; i < n; i++) {
                prev[i] = (float) (sa * denoised[i] + sb * rng.nextGaussian());
            }
            return new StepResult(prev, denoised);
        }
    }

    // ==================== CLIP BPE Tokenizer ====================

    static final class ClipBpeTokenizer {
        static final int BOS_ID = 49406;
        static final int EOS_ID = 49407;
        static final int PAD_ID_CLIP_L = 49407;
        static final int PAD_ID_CLIP_G = 0;

        // NOTE: Do NOT pass Pattern.UNICODE_CHARACTER_CLASS on Android.
        // Android's ICU-backed java.util.regex.Pattern throws UnsupportedOperationException
        // when UNICODE_CHARACTER_CLASS is set, causing <clinit> failure and NoClassDefFoundError.
        // \p{L} and \p{N} already use Unicode character classes natively in Android ICU and JVM.
        private static final String TOKEN_REGEX =
            "<\\|startoftext\\|>|<\\|endoftext\\|>|'s|'t|'re|'ve|'m|'ll|'d|"
                + "[\\p{L}]+|[\\p{N}]|[^\\s\\p{L}\\p{N}]+";

        private static volatile Pattern sTokenPattern;

        private static Pattern getTokenPattern() {
            Pattern cached = sTokenPattern;
            if (cached != null) return cached;
            Pattern compiled;
            try {
                compiled = Pattern.compile(TOKEN_REGEX, Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
            } catch (Throwable ignored) {
                compiled = Pattern.compile(TOKEN_REGEX, Pattern.CASE_INSENSITIVE);
            }
            sTokenPattern = compiled;
            return compiled;
        }

        private final Map<String, Integer> vocab = new HashMap<>(50000);
        private final Map<String, Integer> mergeRanks = new HashMap<>(50000);
        private final char[] byteToChar = new char[256];
        private final Map<String, List<String>> bpeCache = new HashMap<>();

        ClipBpeTokenizer(File vocabFile, File mergesFile) throws IOException {
            if (vocabFile == null || !vocabFile.isFile() || vocabFile.length() <= 0L) {
                throw new IOException("CLIP 어휘 파일(clip_vocab.json)이 누락되었거나 비어 있습니다. 누락 구성품을 다시 받아 주세요.");
            }
            if (mergesFile == null || !mergesFile.isFile() || mergesFile.length() <= 0L) {
                throw new IOException("CLIP 병합 규칙 파일(clip_merges.txt)이 누락되었거나 비어 있습니다. 누락 구성품을 다시 받아 주세요.");
            }
            initByteEncoder();
            loadVocab(vocabFile);
            loadMerges(mergesFile);
            if (vocab.isEmpty() || mergeRanks.isEmpty()) {
                throw new IOException("CLIP 토크나이저 파일이 손상되었습니다. 토크나이저 구성품을 다시 받아 주세요.");
            }
        }

        private void initByteEncoder() {
            boolean[] direct = new boolean[256];
            for (int b = 33; b <= 126; b++) direct[b] = true;
            for (int b = 161; b <= 172; b++) direct[b] = true;
            for (int b = 174; b <= 255; b++) direct[b] = true;
            int n = 0;
            for (int b = 0; b < 256; b++) {
                if (direct[b]) {
                    byteToChar[b] = (char) b;
                } else {
                    byteToChar[b] = (char) (256 + n);
                    n++;
                }
            }
        }

        private void loadVocab(File vocabFile) throws IOException {
            String raw = readTextFile(vocabFile);
            if (raw.startsWith("\uFEFF")) {
                raw = raw.substring(1);
            }
            parseFlatStringIntJson(raw, vocab);
        }

        /**
         * Pure-Java RFC 8259 parser for flat {"token": id, ...} CLIP vocab JSON.
         * Avoids Android org.json overhead and runs identically on Android ART and JVM tests.
         */
        private static void parseFlatStringIntJson(String json, Map<String, Integer> out) throws IOException {
            int n = json.length();
            int i = skipJsonWs(json, 0, n);
            if (i >= n || json.charAt(i) != '{') {
                throw new IOException("clip_vocab.json 형식이 올바르지 않습니다. 구성품을 다시 받아 주세요.");
            }
            i++;
            while (i < n) {
                i = skipJsonWs(json, i, n);
                if (i >= n) {
                    throw new IOException("clip_vocab.json 파일이 끝까지 저장되지 않았습니다.");
                }
                char c = json.charAt(i);
                if (c == '}') return;
                if (c != '"') {
                    throw new IOException("clip_vocab.json 키 구문이 손상되었습니다.");
                }
                StringBuilder keyBuf = new StringBuilder(32);
                i = readJsonString(json, i + 1, n, keyBuf);
                i = skipJsonWs(json, i, n);
                if (i >= n || json.charAt(i) != ':') {
                    throw new IOException("clip_vocab.json 구분자가 손상되었습니다.");
                }
                i = skipJsonWs(json, i + 1, n);
                int numStart = i;
                if (i < n && json.charAt(i) == '-') i++;
                while (i < n) {
                    char dc = json.charAt(i);
                    if (dc >= '0' && dc <= '9') {
                        i++;
                    } else {
                        break;
                    }
                }
                if (i == numStart || (i == numStart + 1 && json.charAt(numStart) == '-')) {
                    throw new IOException("clip_vocab.json 토큰 번호 형식이 올바르지 않습니다.");
                }
                int id;
                try {
                    id = Integer.parseInt(json.substring(numStart, i));
                } catch (NumberFormatException nfe) {
                    throw new IOException("clip_vocab.json 토큰 번호 범위를 벗어났습니다.", nfe);
                }
                out.put(keyBuf.toString(), id);
                i = skipJsonWs(json, i, n);
                if (i < n && json.charAt(i) == ',') {
                    i++;
                } else if (i < n && json.charAt(i) == '}') {
                    return;
                } else {
                    throw new IOException("clip_vocab.json 객체 구분이 손상되었습니다.");
                }
            }
            throw new IOException("clip_vocab.json 파일이 완전하지 않습니다.");
        }

        private static int skipJsonWs(String s, int idx, int len) {
            while (idx < len) {
                char c = s.charAt(idx);
                if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
                    idx++;
                } else {
                    break;
                }
            }
            return idx;
        }

        private static int readJsonString(String s, int idx, int len, StringBuilder out) throws IOException {
            while (idx < len) {
                char c = s.charAt(idx++);
                if (c == '"') return idx;
                if (c == '\\') {
                    if (idx >= len) throw new IOException("clip_vocab.json 문자열 이스케이프가 손상되었습니다.");
                    char esc = s.charAt(idx++);
                    switch (esc) {
                        case '"': out.append('"'); break;
                        case '\\': out.append('\\'); break;
                        case '/': out.append('/'); break;
                        case 'b': out.append('\b'); break;
                        case 'f': out.append('\f'); break;
                        case 'n': out.append('\n'); break;
                        case 'r': out.append('\r'); break;
                        case 't': out.append('\t'); break;
                        case 'u':
                            if (idx + 4 > len) {
                                throw new IOException("clip_vocab.json 유니코드 이스케이프가 손상되었습니다.");
                            }
                            try {
                                int cp = Integer.parseInt(s.substring(idx, idx + 4), 16);
                                out.append((char) cp);
                            } catch (NumberFormatException e) {
                                throw new IOException("clip_vocab.json 유니코드 값이 손상되었습니다.", e);
                            }
                            idx += 4;
                            break;
                        default:
                            out.append(esc);
                            break;
                    }
                } else {
                    out.append(c);
                }
            }
            throw new IOException("clip_vocab.json 문자열이 닫히지 않았습니다.");
        }

        private void loadMerges(File mergesFile) throws IOException {
            int rank = 0;
            try (BufferedReader br = new BufferedReader(
                new InputStreamReader(new FileInputStream(mergesFile), StandardCharsets.UTF_8)
            )) {
                String line;
                boolean first = true;
                while ((line = br.readLine()) != null) {
                    if (first) {
                        first = false;
                        if (line.startsWith("\uFEFF")) {
                            line = line.substring(1);
                        }
                        // Skip "#version: 0.2" header line so merge ranks do not shift
                        if (line.startsWith("#version:")) continue;
                    }
                    String trimmed = line.trim();
                    if (trimmed.isEmpty()) continue;
                    int sp = trimmed.indexOf(' ');
                    if (sp <= 0 || sp >= trimmed.length() - 1) continue;
                    mergeRanks.put(trimmed, rank++);
                }
            }
        }

        private List<String> bpe(String token) {
            List<String> cached = bpeCache.get(token);
            if (cached != null) return cached;
            int len = token.length();
            if (len == 0) return Collections.emptyList();
            List<String> word = new ArrayList<>(len);
            for (int i = 0; i < len; i++) {
                String ch = String.valueOf(token.charAt(i));
                word.add(i == len - 1 ? ch + "</w>" : ch);
            }
            while (word.size() > 1) {
                int bestRank = Integer.MAX_VALUE;
                int bestIdx = -1;
                for (int i = 0; i < word.size() - 1; i++) {
                    Integer rk = mergeRanks.get(word.get(i) + " " + word.get(i + 1));
                    if (rk != null && rk < bestRank) {
                        bestRank = rk;
                        bestIdx = i;
                    }
                }
                if (bestIdx < 0) break;
                List<String> merged = new ArrayList<>(word.size() - 1);
                int i = 0;
                while (i < word.size()) {
                    if (i == bestIdx) {
                        merged.add(word.get(i) + word.get(i + 1));
                        i += 2;
                    } else {
                        merged.add(word.get(i));
                        i++;
                    }
                }
                word = merged;
            }
            bpeCache.put(token, word);
            return word;
        }

        long[] encodeLong(String text, int padId, int maxLen) {
            String clean = text == null ? "" : text.trim().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
            List<Integer> rawIds = new ArrayList<>();
            Matcher m = getTokenPattern().matcher(clean);
            while (m.find()) {
                byte[] utf8 = m.group().getBytes(StandardCharsets.UTF_8);
                StringBuilder sb = new StringBuilder(utf8.length);
                for (byte b : utf8) {
                    sb.append(byteToChar[b & 0xFF]);
                }
                for (String piece : bpe(sb.toString())) {
                    Integer id = vocab.get(piece);
                    if (id != null) rawIds.add(id);
                }
            }
            long[] out = new long[maxLen];
            Arrays.fill(out, padId);
            out[0] = BOS_ID;
            int keep = Math.min(rawIds.size(), maxLen - 2);
            for (int i = 0; i < keep; i++) {
                out[i + 1] = rawIds.get(i);
            }
            out[keep + 1] = EOS_ID;
            return out;
        }
    }

    // ==================== SentencePiece Unigram Tokenizer (t5_spiece.model) ====================

    private static final class T5SentencePieceTokenizer {
        static final int PAD_ID = 0;
        static final int EOS_ID = 1;
        static final int MAX_LEN = 128;
        private static final char METASPACE = '\u2581';

        static final class Encoded {
            final long[] idsLong;
            final long[] maskLong;
            final float[] maskFloat;

            Encoded(long[] idsLong, long[] maskLong, float[] maskFloat) {
                this.idsLong = idsLong;
                this.maskLong = maskLong;
                this.maskFloat = maskFloat;
            }
        }

        private final Map<String, Integer> pieceToId = new HashMap<>(40000);
        private final List<Float> pieceScores = new ArrayList<>(32100);
        private int unkId = 2;
        private int maxPieceLen = 1;

        T5SentencePieceTokenizer(File spieceModelFile) throws IOException {
            byte[] data = readAllBytes(spieceModelFile);
            parseModelProto(data);
            if (pieceScores.size() < 1000) {
                throw new IOException("t5_spiece.model 어휘 파싱 결과가 비정상입니다: " + pieceScores.size());
            }
        }

        private void parseModelProto(byte[] buf) throws IOException {
            int pos = 0;
            int len = buf.length;
            int id = 0;
            while (pos < len) {
                long[] tagRes = readVarint(buf, pos);
                long tag = tagRes[0];
                pos = (int) tagRes[1];
                int field = (int) (tag >>> 3);
                int wireType = (int) (tag & 7L);
                if (wireType == 2) {
                    long[] lenRes = readVarint(buf, pos);
                    int subLen = (int) lenRes[0];
                    pos = (int) lenRes[1];
                    if (subLen < 0 || pos + subLen > len) {
                        throw new IOException("SentencePiece protobuf 길이가 손상되었습니다.");
                    }
                    if (field == 1) {
                        parsePiece(buf, pos, pos + subLen, id++);
                    }
                    pos += subLen;
                } else if (wireType == 0) {
                    pos = (int) readVarint(buf, pos)[1];
                } else if (wireType == 5) {
                    pos += 4;
                } else if (wireType == 1) {
                    pos += 8;
                } else {
                    throw new IOException("지원하지 않는 protobuf wireType: " + wireType);
                }
            }
        }

        private void parsePiece(byte[] buf, int start, int end, int id) throws IOException {
            int pos = start;
            String piece = "";
            float score = 0f;
            int type = 1;
            while (pos < end) {
                long[] tagRes = readVarint(buf, pos);
                long tag = tagRes[0];
                pos = (int) tagRes[1];
                int field = (int) (tag >>> 3);
                int wireType = (int) (tag & 7L);
                if (wireType == 2) {
                    long[] lenRes = readVarint(buf, pos);
                    int subLen = (int) lenRes[0];
                    pos = (int) lenRes[1];
                    if (field == 1 && subLen >= 0 && pos + subLen <= end) {
                        piece = new String(buf, pos, subLen, StandardCharsets.UTF_8);
                    }
                    pos += subLen;
                } else if (wireType == 5) {
                    if (field == 2 && pos + 4 <= end) {
                        int bits = (buf[pos] & 0xFF)
                            | ((buf[pos + 1] & 0xFF) << 8)
                            | ((buf[pos + 2] & 0xFF) << 16)
                            | ((buf[pos + 3] & 0xFF) << 24);
                        score = Float.intBitsToFloat(bits);
                    }
                    pos += 4;
                } else if (wireType == 0) {
                    long[] vRes = readVarint(buf, pos);
                    if (field == 3) type = (int) vRes[0];
                    pos = (int) vRes[1];
                } else if (wireType == 1) {
                    pos += 8;
                } else {
                    break;
                }
            }
            pieceScores.add(score);
            if (type == 2) {
                unkId = id;
            }
            if (!piece.isEmpty() && type == 1) {
                pieceToId.putIfAbsent(piece, id);
                if (piece.length() > maxPieceLen) maxPieceLen = piece.length();
            }
        }

        private static long[] readVarint(byte[] buf, int pos) throws IOException {
            long val = 0L;
            int shift = 0;
            while (pos < buf.length && shift < 64) {
                int b = buf[pos++] & 0xFF;
                val |= (long) (b & 0x7F) << shift;
                if ((b & 0x80) == 0) {
                    return new long[] { val, pos };
                }
                shift += 7;
            }
            throw new IOException("잘못된 protobuf varint입니다.");
        }

        private List<Integer> viterbi(String s) {
            int n = s.length();
            double[] best = new double[n + 1];
            int[] backPiece = new int[n + 1];
            int[] backStart = new int[n + 1];
            Arrays.fill(best, Double.NEGATIVE_INFINITY);
            Arrays.fill(backPiece, -1);
            Arrays.fill(backStart, -1);
            best[0] = 0.0;

            for (int i = 0; i < n; i++) {
                if (best[i] == Double.NEGATIVE_INFINITY) continue;
                int limit = Math.min(n, i + maxPieceLen);
                for (int j = i + 1; j <= limit; j++) {
                    Integer id = pieceToId.get(s.substring(i, j));
                    if (id == null) continue;
                    double cand = best[i] + pieceScores.get(id);
                    if (cand > best[j]) {
                        best[j] = cand;
                        backPiece[j] = id;
                        backStart[j] = i;
                    }
                }
                int j = i + 1;
                if (backPiece[j] == -1) {
                    double cand = best[i] - 10.0;
                    if (cand > best[j]) {
                        best[j] = cand;
                        backPiece[j] = unkId;
                        backStart[j] = i;
                    }
                }
            }

            List<Integer> out = new ArrayList<>();
            int p = n;
            while (p > 0) {
                int id = backPiece[p];
                if (id < 0) break;
                out.add(id);
                p = backStart[p];
            }
            Collections.reverse(out);
            return out;
        }

        Encoded encode(String text) {
            String norm = text == null ? "" : text.replaceAll("\\s+", " ").trim();
            List<Integer> tokens;
            if (norm.isEmpty()) {
                tokens = Collections.emptyList();
            } else {
                String meta = METASPACE + norm.replace(' ', METASPACE);
                tokens = viterbi(meta);
            }
            int keep = Math.min(tokens.size(), MAX_LEN - 1);
            long[] idsLong = new long[MAX_LEN];
            long[] maskLong = new long[MAX_LEN];
            float[] maskFloat = new float[MAX_LEN];
            Arrays.fill(idsLong, PAD_ID);
            for (int i = 0; i < keep; i++) {
                idsLong[i] = tokens.get(i);
                maskLong[i] = 1L;
                maskFloat[i] = 1.0f;
            }
            idsLong[keep] = EOS_ID;
            maskLong[keep] = 1L;
            maskFloat[keep] = 1.0f;
            return new Encoded(idsLong, maskLong, maskFloat);
        }
    }

    private static String readTextFile(File f) throws IOException {
        return new String(readAllBytes(f), StandardCharsets.UTF_8);
    }

    private static byte[] readAllBytes(File f) throws IOException {
        try (FileInputStream fis = new FileInputStream(f);
             ByteArrayOutputStream bos = new ByteArrayOutputStream((int) Math.min(f.length(), 4 * 1024 * 1024))) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = fis.read(buf)) >= 0) {
                if (n > 0) bos.write(buf, 0, n);
            }
            return bos.toByteArray();
        }
    }
}
