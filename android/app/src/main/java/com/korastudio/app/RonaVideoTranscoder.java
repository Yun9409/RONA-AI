package com.korastudio.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.media.Image;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.MediaMuxer;
import android.os.Build;
import android.util.Base64;
import android.view.Surface;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Utility for saving and transcoding real video outputs produced by stable-diffusion.cpp vid_gen
 * and local LiteRT video engines (e.g. Neodragon).
 * - Directly inspects WebM/MP4 files via MediaMetadataRetriever for real container metadata + first-frame thumbnail.
 * - Encodes ARGB Bitmaps or MJPG AVI frames into hardware-encoded H.264 MP4 via MediaCodec Input Surface
 *   with automatic software AVC encoder and YUV420Flexible buffer fallbacks so non-16-aligned even dimensions
 *   (e.g. reverse-cropped 4:3/3:4 clips) and diverse OEM hardware codecs work reliably.
 */
final class RonaVideoTranscoder {
    private static final String MIME_AVC = MediaFormat.MIMETYPE_VIDEO_AVC;
    private static final long ENCODER_STALL_MS = 20_000L;

    static final class VideoInfo {
        final int width;
        final int height;
        final int fps;
        final int frameCount;
        final double durationSec;
        final String thumbnailDataUrl;

        VideoInfo(int width, int height, int fps, int frameCount, double durationSec, String thumbnailDataUrl) {
            this.width = width;
            this.height = height;
            this.fps = fps;
            this.frameCount = frameCount;
            this.durationSec = durationSec;
            this.thumbnailDataUrl = thumbnailDataUrl != null ? thumbnailDataUrl : "";
        }
    }

    private interface FrameProvider {
        Bitmap acquireFrame(int index) throws IOException;
        boolean shouldRecycleAcquired();
    }

    private static final class EncoderStalledException extends IOException {
        final String codecName;

        EncoderStalledException(String message, String codecName) {
            super(message);
            this.codecName = codecName != null ? codecName : "";
        }
    }

    private RonaVideoTranscoder() {}

    static boolean isWebmBytes(byte[] data) {
        return data != null
            && data.length >= 4
            && (data[0] & 0xFF) == 0x1A
            && (data[1] & 0xFF) == 0x45
            && (data[2] & 0xFF) == 0xDF
            && (data[3] & 0xFF) == 0xA3;
    }

    static boolean isMp4Bytes(byte[] data) {
        return data != null
            && data.length >= 12
            && data[4] == 'f'
            && data[5] == 't'
            && data[6] == 'y'
            && data[7] == 'p';
    }

    static boolean isAviBytes(byte[] data) {
        return data != null
            && data.length >= 12
            && data[0] == 'R'
            && data[1] == 'I'
            && data[2] == 'F'
            && data[3] == 'F'
            && data[8] == 'A'
            && data[9] == 'V'
            && data[10] == 'I'
            && data[11] == ' ';
    }

    static boolean isWebpBytes(byte[] data) {
        return data != null
            && data.length >= 12
            && data[0] == 'R'
            && data[1] == 'I'
            && data[2] == 'F'
            && data[3] == 'F'
            && data[8] == 'W'
            && data[9] == 'E'
            && data[10] == 'B'
            && data[11] == 'P';
    }

    static VideoInfo inspectVideoFile(File videoFile, int fallbackFps, int fallbackFrameCount) {
        int width = 0;
        int height = 0;
        double durationSec = 0.0;
        String thumbDataUrl = "";
        int safeFallbackFps = Math.max(1, Math.min(240, fallbackFps > 0 ? fallbackFps : 16));
        int detectedFps = 0;
        int detectedFrames = 0;

        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            mmr.setDataSource(videoFile.getAbsolutePath());
            String wStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
            String hStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
            String durStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            String capFpsStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CAPTURE_FRAMERATE);
            if (wStr != null) {
                try { width = Math.max(0, Integer.parseInt(wStr.trim())); } catch (NumberFormatException ignored) {}
            }
            if (hStr != null) {
                try { height = Math.max(0, Integer.parseInt(hStr.trim())); } catch (NumberFormatException ignored) {}
            }
            if (durStr != null) {
                try { durationSec = Math.max(0.0, Long.parseLong(durStr.trim()) / 1000.0); } catch (NumberFormatException ignored) {}
            }
            if (capFpsStr != null && !capFpsStr.trim().isEmpty()) {
                try {
                    double parsedCapFps = Double.parseDouble(capFpsStr.trim());
                    if (parsedCapFps >= 1.0 && parsedCapFps <= 240.0) {
                        detectedFps = (int) Math.round(parsedCapFps);
                    }
                } catch (NumberFormatException ignored) {}
            }
            if (Build.VERSION.SDK_INT >= 28) {
                String frameCountStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT);
                if (frameCountStr != null && !frameCountStr.trim().isEmpty()) {
                    try {
                        int fc = Integer.parseInt(frameCountStr.trim());
                        if (fc > 0) detectedFrames = fc;
                    } catch (NumberFormatException ignored) {}
                }
            }
            Bitmap frame = mmr.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
            if (frame != null) {
                try {
                    if (width <= 0) width = frame.getWidth();
                    if (height <= 0) height = frame.getHeight();
                    thumbDataUrl = encodeThumbnailDataUrl(frame);
                } finally {
                    if (!frame.isRecycled()) frame.recycle();
                }
            }
        } catch (Throwable ignored) {
            // Fall back to known fps/frameCount if MediaMetadataRetriever cannot probe container
        } finally {
            try { mmr.release(); } catch (Throwable ignored) {}
        }

        int finalFrames = detectedFrames > 0 ? detectedFrames : Math.max(0, fallbackFrameCount);
        int finalFps = detectedFps;
        if (finalFps <= 0) {
            if (finalFrames > 1 && durationSec > 0.05) {
                double estN = (double) finalFrames / durationSec;
                double estNm1 = (double) (finalFrames - 1) / durationSec;
                boolean matchesFallback =
                    Math.abs(estN - safeFallbackFps) <= Math.max(1.5, safeFallbackFps * 0.2)
                        || Math.abs(estNm1 - safeFallbackFps) <= Math.max(1.5, safeFallbackFps * 0.2);
                if (matchesFallback) {
                    finalFps = safeFallbackFps;
                } else {
                    finalFps = Math.max(1, Math.min(240, (int) Math.round(estN)));
                }
            } else {
                finalFps = safeFallbackFps;
            }
        }
        if (durationSec <= 0.0 && finalFrames > 0 && finalFps > 0) {
            durationSec = (double) finalFrames / (double) finalFps;
        }
        return new VideoInfo(width, height, finalFps, finalFrames, durationSec, thumbDataUrl);
    }

    static List<byte[]> extractMjpgFramesFromAvi(byte[] aviBytes) {
        List<byte[]> frames = new ArrayList<>();
        if (!isAviBytes(aviBytes)) {
            return frames;
        }
        parseRiffList(aviBytes, 12, aviBytes.length, frames);
        return frames;
    }

    private static void parseRiffList(byte[] data, int offset, int end, List<byte[]> outFrames) {
        int pos = offset;
        while (pos + 8 <= end) {
            int c0 = data[pos] & 0xFF;
            int c1 = data[pos + 1] & 0xFF;
            int c2 = data[pos + 2] & 0xFF;
            int c3 = data[pos + 3] & 0xFF;
            long chunkSize = readLeU32(data, pos + 4);
            int payloadStart = pos + 8;
            if (chunkSize < 0 || payloadStart + chunkSize > end) {
                break;
            }
            int payloadEnd = (int) (payloadStart + chunkSize);
            if (c0 == 'L' && c1 == 'I' && c2 == 'S' && c3 == 'T' && chunkSize >= 4) {
                parseRiffList(data, payloadStart + 4, payloadEnd, outFrames);
            } else if (((c2 == 'd' && (c3 == 'c' || c3 == 'b')) || (c2 == 'D' && (c3 == 'C' || c3 == 'B')))
                && chunkSize >= 4
                && (data[payloadStart] & 0xFF) == 0xFF
                && (data[payloadStart + 1] & 0xFF) == 0xD8) {
                byte[] frame = new byte[(int) chunkSize];
                System.arraycopy(data, payloadStart, frame, 0, (int) chunkSize);
                outFrames.add(frame);
            }
            int advance = 8 + (int) chunkSize + ((chunkSize & 1L) != 0L ? 1 : 0);
            if (advance <= 0) break;
            pos += advance;
        }
    }

    private static long readLeU32(byte[] data, int pos) {
        return ((long) (data[pos] & 0xFF))
            | (((long) (data[pos + 1] & 0xFF)) << 8)
            | (((long) (data[pos + 2] & 0xFF)) << 16)
            | (((long) (data[pos + 3] & 0xFF)) << 24);
    }

    /**
     * Transcodes MJPG AVI bytes from stable-diffusion.cpp into an H.264 MP4 file playable in WebView.
     */
    static VideoInfo transcodeMjpgAviToMp4(byte[] aviBytes, File outputMp4, int fps) throws IOException {
        List<byte[]> jpegFrames = extractMjpgFramesFromAvi(aviBytes);
        if (jpegFrames.isEmpty()) {
            throw new IOException("AVI 컨테이너에서 JPEG 프레임을 찾을 수 없습니다.");
        }
        int safeFps = Math.max(1, Math.min(240, fps > 0 ? fps : 16));

        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        byte[] firstJpeg = jpegFrames.get(0);
        BitmapFactory.decodeByteArray(firstJpeg, 0, firstJpeg.length, bounds);
        int width = Math.max(16, bounds.outWidth & ~1);
        int height = Math.max(16, bounds.outHeight & ~1);
        if (width <= 0 || height <= 0) {
            throw new IOException("영상 프레임 해상도를 읽을 수 없습니다.");
        }

        FrameProvider provider = new FrameProvider() {
            @Override
            public Bitmap acquireFrame(int index) {
                byte[] jpeg = jpegFrames.get(index);
                return BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
            }

            @Override
            public boolean shouldRecycleAcquired() {
                return true;
            }
        };
        return encodeFramesToMp4Internal(jpegFrames.size(), width, height, safeFps, outputMp4, null, provider);
    }

    /**
     * Encodes an ordered list of ARGB Bitmaps (e.g. decoded Neodragon video frames)
     * into a WebView-playable H.264 MP4 file using Android MediaCodec + MediaMuxer.
     */
    static VideoInfo encodeBitmapsToMp4(List<Bitmap> frames, File outputMp4, int fps) throws IOException {
        return encodeBitmapsToMp4(frames, outputMp4, fps, null);
    }

    static VideoInfo encodeBitmapsToMp4(
        List<Bitmap> frames,
        File outputMp4,
        int fps,
        AtomicBoolean cancelled
    ) throws IOException {
        if (frames == null || frames.isEmpty()) {
            throw new IOException("인코딩할 영상 프레임이 비어 있습니다.");
        }
        int safeFps = Math.max(1, Math.min(240, fps > 0 ? fps : 8));
        Bitmap first = frames.get(0);
        if (first == null || first.isRecycled()) {
            throw new IOException("첫 번째 영상 프레임이 유효하지 않습니다.");
        }
        int width = Math.max(16, first.getWidth() & ~1);
        int height = Math.max(16, first.getHeight() & ~1);

        FrameProvider provider = new FrameProvider() {
            @Override
            public Bitmap acquireFrame(int index) {
                return frames.get(index);
            }

            @Override
            public boolean shouldRecycleAcquired() {
                return false;
            }
        };
        return encodeFramesToMp4Internal(frames.size(), width, height, safeFps, outputMp4, cancelled, provider);
    }

    private static int computeBitrate(int width, int height, int fps) {
        long target = ((long) width * (long) height * (long) fps) / 2L;
        return (int) Math.max(2_500_000L, Math.min(24_000_000L, target));
    }

    private static boolean encoderSupportsDimensions(MediaCodec encoder, int width, int height) {
        try {
            MediaCodecInfo info = encoder.getCodecInfo();
            MediaCodecInfo.CodecCapabilities caps = info.getCapabilitiesForType(MIME_AVC);
            if (caps != null) {
                MediaCodecInfo.VideoCapabilities vc = caps.getVideoCapabilities();
                if (vc != null) {
                    return vc.isSizeSupported(width, height);
                }
            }
        } catch (Throwable ignored) {
            // Allow configure() to decide if capabilities query fails
        }
        return true;
    }

    /**
     * Streaming H.264 MP4 encoder that accepts one Bitmap at a time, writes encoded packets
     * straight to MediaMuxer, and never retains frame Bitmaps in memory (O(1) RAM regardless
     * of total frame count). Automatically falls back from hardware Surface -> software AVC Surface
     * -> YUV420Flexible byte buffers during open().
     */
    /**
     * Fast integer fixed-point linear RGB frame blending for O(1)-memory FPS interpolation.
     * Alpha in [0, 1]: 0 returns prevArgb, 1 returns nextArgb. Pure-JVM testable.
     */
    static void blendArgbFrames(int[] prevArgb, int[] nextArgb, float alpha, int[] outArgb) {
        if (prevArgb == null || nextArgb == null || outArgb == null) return;
        int len = Math.min(outArgb.length, Math.min(prevArgb.length, nextArgb.length));
        float clamped = Math.max(0.0f, Math.min(1.0f, alpha));
        int wNext = Math.round(clamped * 256.0f);
        if (wNext <= 0) {
            System.arraycopy(prevArgb, 0, outArgb, 0, len);
            return;
        }
        if (wNext >= 256) {
            System.arraycopy(nextArgb, 0, outArgb, 0, len);
            return;
        }
        int wPrev = 256 - wNext;
        for (int i = 0; i < len; i++) {
            int p = prevArgb[i];
            int n = nextArgb[i];
            int r = (((p >>> 16) & 0xFF) * wPrev + ((n >>> 16) & 0xFF) * wNext + 128) >>> 8;
            int g = (((p >>> 8) & 0xFF) * wPrev + ((n >>> 8) & 0xFF) * wNext + 128) >>> 8;
            int b = ((p & 0xFF) * wPrev + (n & 0xFF) * wNext + 128) >>> 8;
            outArgb[i] = 0xFF000000 | (r << 16) | (g << 8) | b;
        }
    }

    /**
     * Pure-JVM helper simulating how streaming linear interpolation maps {@code sourceFrameCount}
     * generated keyframes into {@code outputFrameCount} output frames.
     * Returns the exact number of emitted output frames.
     */
    static int simulateLinearInterpolationFrameCount(int sourceFrameCount, int outputFrameCount) {
        int srcTotal = Math.max(1, sourceFrameCount);
        int outTotal = Math.max(1, outputFrameCount);
        if (srcTotal <= 1 || outTotal <= srcTotal) {
            return srcTotal;
        }
        int emitted = 0;
        int nextOutIdx = 0;
        for (int g = 0; g < srcTotal; g++) {
            if (g == 0) {
                emitted++;
                nextOutIdx = 1;
            } else {
                while (nextOutIdx < outTotal) {
                    double srcPos = ((double) nextOutIdx * (double) (srcTotal - 1)) / (double) (outTotal - 1);
                    if (srcPos > g + 1e-9) {
                        break;
                    }
                    emitted++;
                    nextOutIdx++;
                }
            }
        }
        while (nextOutIdx < outTotal) {
            emitted++;
            nextOutIdx++;
        }
        return emitted;
    }

    static final class StreamingMp4Encoder implements AutoCloseable {
        private final File outputMp4;
        private final int width;
        private final int height;
        private final int safeFps;
        private final AtomicBoolean cancelled;
        private final boolean surfaceMode;
        private final String actualCodecName;
        private final MediaCodec encoder;
        private final Surface inputSurface;
        private final MediaMuxer muxer;
        private final MediaCodec.BufferInfo bufferInfo = new MediaCodec.BufferInfo();
        private final Rect dstRect;
        private final Paint drawPaint = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);
        private final int[] argbScratch;
        private final int yuvStride;
        private final int yuvSliceHeight;
        private final int yuvColorFormat;
        private final boolean interpolateFrames;
        private final int interpSourceFrames;
        private final int interpOutputFrames;
        private int[] prevInterpPixels;
        private int[] curInterpPixels;
        private int[] blendInterpPixels;
        private Bitmap blendBitmap;
        private int receivedSourceFrames = 0;
        private int nextInterpolatedOutIdx = 0;

        private int trackIndex = -1;
        private boolean muxerStarted = false;
        private int submittedCount = 0;
        private int outFrameIndex = 0;
        private String thumbDataUrl = "";
        private boolean finished = false;
        private boolean closed = false;

        StreamingMp4Encoder(File outputMp4, int rawWidth, int rawHeight, int fps, AtomicBoolean cancelled) throws IOException {
            this(outputMp4, rawWidth, rawHeight, fps, 0, 0, cancelled);
        }

        StreamingMp4Encoder(
            File outputMp4,
            int rawWidth,
            int rawHeight,
            int fps,
            int sourceFrameCount,
            int outputFrameCount,
            AtomicBoolean cancelled
        ) throws IOException {
            this.outputMp4 = outputMp4;
            this.width = Math.max(16, rawWidth & ~1);
            this.height = Math.max(16, rawHeight & ~1);
            this.safeFps = Math.max(1, Math.min(240, fps > 0 ? fps : 8));
            this.cancelled = cancelled;
            this.dstRect = new Rect(0, 0, this.width, this.height);
            this.interpolateFrames = sourceFrameCount > 1 && outputFrameCount > sourceFrameCount;
            this.interpSourceFrames = this.interpolateFrames ? sourceFrameCount : 0;
            this.interpOutputFrames = this.interpolateFrames ? outputFrameCount : 0;
            if (this.interpolateFrames) {
                int plane = this.width * this.height;
                this.prevInterpPixels = new int[plane];
                this.curInterpPixels = new int[plane];
                this.blendInterpPixels = new int[plane];
                this.blendBitmap = Bitmap.createBitmap(this.width, this.height, Bitmap.Config.ARGB_8888);
            }

            if (outputMp4.exists()) {
                //noinspection ResultOfMethodCallIgnored
                outputMp4.delete();
            }
            File parent = outputMp4.getParentFile();
            if (parent != null && !parent.exists()) {
                //noinspection ResultOfMethodCallIgnored
                parent.mkdirs();
            }

            String softwareCodec = findSoftwareAvcEncoderName();
            MediaCodec openedCodec = null;
            Surface openedSurface = null;
            boolean openedSurfaceMode = false;
            String openedName = "";
            Throwable lastErr = null;

            // 1) Try default (hardware) Surface encoder if it supports these even dimensions
            try {
                MediaCodec hw = MediaCodec.createEncoderByType(MIME_AVC);
                if (!encoderSupportsDimensions(hw, this.width, this.height) && softwareCodec != null) {
                    try { hw.release(); } catch (Throwable ignored) {}
                    throw new IOException("Hardware encoder does not advertise support for " + this.width + "x" + this.height);
                }
                MediaFormat fmt = buildAvcFormat(this.width, this.height, this.safeFps, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
                hw.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
                Surface surf = hw.createInputSurface();
                hw.start();
                openedCodec = hw;
                openedSurface = surf;
                openedSurfaceMode = true;
                openedName = hw.getName();
            } catch (Throwable t) {
                lastErr = t;
                if (openedSurface != null) {
                    try { openedSurface.release(); } catch (Throwable ignored) {}
                    openedSurface = null;
                }
                if (openedCodec != null) {
                    try { openedCodec.release(); } catch (Throwable ignored) {}
                    openedCodec = null;
                }
            }

            // 2) Fallback: software AVC Surface encoder
            if (openedCodec == null && softwareCodec != null && !softwareCodec.isEmpty()) {
                try {
                    MediaCodec sw = MediaCodec.createByCodecName(softwareCodec);
                    MediaFormat fmt = buildAvcFormat(this.width, this.height, this.safeFps, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
                    sw.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
                    Surface surf = sw.createInputSurface();
                    sw.start();
                    openedCodec = sw;
                    openedSurface = surf;
                    openedSurfaceMode = true;
                    openedName = sw.getName();
                } catch (Throwable t) {
                    lastErr = t;
                    if (openedSurface != null) {
                        try { openedSurface.release(); } catch (Throwable ignored) {}
                        openedSurface = null;
                    }
                    if (openedCodec != null) {
                        try { openedCodec.release(); } catch (Throwable ignored) {}
                        openedCodec = null;
                    }
                }
            }

            // 3) Final fallback: YUV420Flexible byte-buffer encoder
            if (openedCodec == null) {
                try {
                    MediaCodec yuv = (softwareCodec != null && !softwareCodec.isEmpty())
                        ? MediaCodec.createByCodecName(softwareCodec)
                        : MediaCodec.createEncoderByType(MIME_AVC);
                    MediaFormat fmt = buildAvcFormat(this.width, this.height, this.safeFps, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible);
                    yuv.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
                    yuv.start();
                    openedCodec = yuv;
                    openedSurface = null;
                    openedSurfaceMode = false;
                    openedName = yuv.getName();
                } catch (Throwable t) {
                    lastErr = t;
                }
            }

            if (openedCodec == null) {
                throw new IOException(
                    "스트리밍 H.264 인코더를 초기화하지 못했습니다: "
                        + (lastErr != null ? lastErr.getMessage() : "unknown error"),
                    lastErr
                );
            }

            this.encoder = openedCodec;
            this.inputSurface = openedSurface;
            this.surfaceMode = openedSurfaceMode;
            this.actualCodecName = openedName;

            if (!this.surfaceMode) {
                MediaFormat inFmt = this.encoder.getInputFormat();
                this.yuvStride = (inFmt != null && inFmt.containsKey(MediaFormat.KEY_STRIDE))
                    ? Math.max(this.width, inFmt.getInteger(MediaFormat.KEY_STRIDE))
                    : this.width;
                this.yuvSliceHeight = (inFmt != null && inFmt.containsKey(MediaFormat.KEY_SLICE_HEIGHT))
                    ? Math.max(this.height, inFmt.getInteger(MediaFormat.KEY_SLICE_HEIGHT))
                    : this.height;
                this.yuvColorFormat = (inFmt != null && inFmt.containsKey(MediaFormat.KEY_COLOR_FORMAT))
                    ? inFmt.getInteger(MediaFormat.KEY_COLOR_FORMAT)
                    : MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar;
                this.argbScratch = new int[this.width * this.height];
            } else {
                this.yuvStride = this.width;
                this.yuvSliceHeight = this.height;
                this.yuvColorFormat = MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface;
                this.argbScratch = null;
            }

            try {
                this.muxer = new MediaMuxer(outputMp4.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            } catch (Throwable t) {
                close();
                throw new IOException("MP4 Muxer 초기화 실패: " + t.getMessage(), t);
            }
        }

        private static MediaFormat buildAvcFormat(int width, int height, int fps, int colorFormat) {
            MediaFormat format = MediaFormat.createVideoFormat(MIME_AVC, width, height);
            format.setInteger(MediaFormat.KEY_COLOR_FORMAT, colorFormat);
            format.setInteger(MediaFormat.KEY_BIT_RATE, computeBitrate(width, height, fps));
            format.setInteger(MediaFormat.KEY_FRAME_RATE, fps);
            format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);
            if (Build.VERSION.SDK_INT >= 24) {
                format.setInteger(MediaFormat.KEY_COLOR_STANDARD, MediaFormat.COLOR_STANDARD_BT601_NTSC);
                format.setInteger(MediaFormat.KEY_COLOR_RANGE, MediaFormat.COLOR_RANGE_LIMITED);
                format.setInteger(MediaFormat.KEY_COLOR_TRANSFER, MediaFormat.COLOR_TRANSFER_SDR_VIDEO);
            }
            if (Build.VERSION.SDK_INT >= 29) {
                format.setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0);
            }
            return format;
        }

        void writeFrame(Bitmap frame) throws IOException {
            if (closed) {
                throw new IOException("스트리밍 인코더가 이미 종료되었습니다.");
            }
            if (cancelled != null && cancelled.get()) {
                throw new IOException("영상 인코딩을 중단했습니다.");
            }
            if (frame == null || frame.isRecycled()) {
                return;
            }
            if (!interpolateFrames) {
                encodeSingleFrame(frame);
                return;
            }
            extractScaledPixels(frame, curInterpPixels);
            int g = receivedSourceFrames;
            if (g == 0) {
                encodeSingleFrame(frame);
                nextInterpolatedOutIdx = 1;
            } else {
                while (nextInterpolatedOutIdx < interpOutputFrames) {
                    if (cancelled != null && cancelled.get()) {
                        throw new IOException("영상 인코딩을 중단했습니다.");
                    }
                    double srcPos = ((double) nextInterpolatedOutIdx * (double) (interpSourceFrames - 1))
                        / (double) (interpOutputFrames - 1);
                    if (srcPos > g + 1e-9) {
                        break;
                    }
                    float alpha = (float) Math.max(0.0, Math.min(1.0, srcPos - (double) (g - 1)));
                    if (alpha <= 1e-3f) {
                        blendBitmap.setPixels(prevInterpPixels, 0, width, 0, 0, width, height);
                        encodeSingleFrame(blendBitmap);
                    } else if (alpha >= 1.0f - 1e-3f) {
                        encodeSingleFrame(frame);
                    } else {
                        blendArgbFrames(prevInterpPixels, curInterpPixels, alpha, blendInterpPixels);
                        blendBitmap.setPixels(blendInterpPixels, 0, width, 0, 0, width, height);
                        encodeSingleFrame(blendBitmap);
                    }
                    nextInterpolatedOutIdx++;
                }
            }
            int[] tmp = prevInterpPixels;
            prevInterpPixels = curInterpPixels;
            curInterpPixels = tmp;
            receivedSourceFrames++;
        }

        private void extractScaledPixels(Bitmap frame, int[] dst) {
            Bitmap scaled = frame;
            try {
                if (frame.getWidth() != width || frame.getHeight() != height) {
                    scaled = Bitmap.createScaledBitmap(frame, width, height, true);
                }
                scaled.getPixels(dst, 0, width, 0, 0, width, height);
            } finally {
                if (scaled != frame && !scaled.isRecycled()) {
                    scaled.recycle();
                }
            }
        }

        private void encodeSingleFrame(Bitmap frame) throws IOException {
            if (thumbDataUrl.isEmpty()) {
                thumbDataUrl = encodeThumbnailDataUrl(frame);
            }
            if (surfaceMode) {
                Canvas canvas = inputSurface.lockCanvas(dstRect);
                try {
                    canvas.drawBitmap(frame, null, dstRect, drawPaint);
                } finally {
                    inputSurface.unlockCanvasAndPost(canvas);
                }
                submittedCount++;
                int[] state = drainSurfaceEncoder(
                    encoder, muxer, bufferInfo, trackIndex, muxerStarted, false,
                    safeFps, outFrameIndex, submittedCount, cancelled, actualCodecName
                );
                trackIndex = state[0];
                muxerStarted = state[1] == 1;
                outFrameIndex = state[2];
            } else {
                extractScaledPixels(frame, argbScratch);
                int inIdx = encoder.dequeueInputBuffer(20_000L);
                int retries = 0;
                while (inIdx < 0 && retries < 25) {
                    int[] state = drainBufferEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, false);
                    trackIndex = state[0];
                    muxerStarted = state[1] == 1;
                    inIdx = encoder.dequeueInputBuffer(20_000L);
                    retries++;
                }
                if (inIdx < 0) {
                    throw new IOException("MediaCodec 입력 버퍼를 확보하지 못했습니다.");
                }
                Image inputImage = encoder.getInputImage(inIdx);
                int bufSize;
                if (inputImage != null) {
                    try {
                        writeArgbToYuv420Image(argbScratch, width, height, inputImage);
                        bufSize = computeYuv420FrameSize(yuvStride, yuvSliceHeight);
                    } finally {
                        try { inputImage.close(); } catch (Throwable ignored) {}
                    }
                } else {
                    ByteBuffer inBuf = encoder.getInputBuffer(inIdx);
                    if (inBuf == null) {
                        throw new IOException("MediaCodec 입력 버퍼가 비어 있습니다.");
                    }
                    inBuf.clear();
                    bufSize = writeArgbToYuvBuffer(argbScratch, width, height, yuvStride, yuvSliceHeight, yuvColorFormat, inBuf);
                }
                long ptsUs = ((long) submittedCount * 1_000_000L) / (long) safeFps;
                encoder.queueInputBuffer(inIdx, 0, bufSize, ptsUs, 0);
                submittedCount++;
                outFrameIndex = submittedCount;
                int[] state = drainBufferEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, false);
                trackIndex = state[0];
                muxerStarted = state[1] == 1;
            }
        }

        VideoInfo finish() throws IOException {
            if (closed) {
                throw new IOException("스트리밍 인코더가 이미 종료되었습니다.");
            }
            if (interpolateFrames && receivedSourceFrames > 0 && blendBitmap != null && !blendBitmap.isRecycled()) {
                while (nextInterpolatedOutIdx < interpOutputFrames) {
                    blendBitmap.setPixels(prevInterpPixels, 0, width, 0, 0, width, height);
                    encodeSingleFrame(blendBitmap);
                    nextInterpolatedOutIdx++;
                }
            }
            if (submittedCount <= 0) {
                close();
                throw new IOException("인코딩 가능한 유효 프레임이 없습니다.");
            }
            try {
                if (surfaceMode) {
                    encoder.signalEndOfInputStream();
                    int[] finalState = drainSurfaceEncoder(
                        encoder, muxer, bufferInfo, trackIndex, muxerStarted, true,
                        safeFps, outFrameIndex, submittedCount, cancelled, actualCodecName
                    );
                    trackIndex = finalState[0];
                    muxerStarted = finalState[1] == 1;
                    outFrameIndex = finalState[2];
                } else {
                    int eosIdx = encoder.dequeueInputBuffer(50_000L);
                    int eosRetries = 0;
                    while (eosIdx < 0 && eosRetries < 25) {
                        int[] state = drainBufferEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, false);
                        trackIndex = state[0];
                        muxerStarted = state[1] == 1;
                        eosIdx = encoder.dequeueInputBuffer(50_000L);
                        eosRetries++;
                    }
                    if (eosIdx >= 0) {
                        long eosPts = ((long) submittedCount * 1_000_000L) / (long) safeFps;
                        encoder.queueInputBuffer(eosIdx, 0, 0, eosPts, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                    }
                    int[] finalState = drainBufferEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, true);
                    trackIndex = finalState[0];
                    muxerStarted = finalState[1] == 1;
                }
                if (!muxerStarted) {
                    throw new IOException("MP4 인코딩 출력 트랙이 생성되지 않았습니다(" + actualCodecName + ").");
                }
                finished = true;
            } finally {
                close();
            }

            int encodedCount = Math.max(submittedCount, outFrameIndex);
            VideoInfo probed = inspectVideoFile(outputMp4, safeFps, encodedCount);
            int finalW = probed.width > 0 ? probed.width : width;
            int finalH = probed.height > 0 ? probed.height : height;
            int finalFrames = probed.frameCount > 0 ? probed.frameCount : encodedCount;
            int finalFps = probed.fps > 0 ? probed.fps : safeFps;
            double expectedDur = (double) finalFrames / (double) Math.max(1, finalFps);
            double finalDur = probed.durationSec > 0.0 ? probed.durationSec : expectedDur;
            String finalThumb = !probed.thumbnailDataUrl.isEmpty() ? probed.thumbnailDataUrl : thumbDataUrl;
            return new VideoInfo(finalW, finalH, finalFps, finalFrames, finalDur, finalThumb);
        }

        @Override
        public void close() {
            if (closed) return;
            closed = true;
            if (encoder != null) {
                try { encoder.stop(); } catch (Throwable ignored) {}
                try { encoder.release(); } catch (Throwable ignored) {}
            }
            if (inputSurface != null) {
                try { inputSurface.release(); } catch (Throwable ignored) {}
            }
            if (muxer != null) {
                if (muxerStarted) {
                    try { muxer.stop(); } catch (Throwable ignored) {}
                }
                try { muxer.release(); } catch (Throwable ignored) {}
            }
            if (blendBitmap != null && !blendBitmap.isRecycled()) {
                try { blendBitmap.recycle(); } catch (Throwable ignored) {}
            }
            blendBitmap = null;
            prevInterpPixels = null;
            curInterpPixels = null;
            blendInterpPixels = null;
            if (!finished && outputMp4 != null && outputMp4.exists()) {
                //noinspection ResultOfMethodCallIgnored
                outputMp4.delete();
            }
        }
    }

    private static String findSoftwareAvcEncoderName() {
        try {
            MediaCodecList list = new MediaCodecList(MediaCodecList.REGULAR_CODECS);
            for (MediaCodecInfo info : list.getCodecInfos()) {
                if (!info.isEncoder()) continue;
                boolean supportsAvc = false;
                for (String type : info.getSupportedTypes()) {
                    if (MIME_AVC.equalsIgnoreCase(type)) {
                        supportsAvc = true;
                        break;
                    }
                }
                if (!supportsAvc) continue;
                boolean isSw;
                if (Build.VERSION.SDK_INT >= 29) {
                    isSw = info.isSoftwareOnly();
                } else {
                    String n = info.getName().toLowerCase(Locale.ROOT);
                    isSw = n.startsWith("omx.google.") || n.startsWith("c2.android.");
                }
                if (isSw) return info.getName();
            }
        } catch (Throwable ignored) {
            // Fall back to default encoder
        }
        return null;
    }

    private static VideoInfo encodeFramesToMp4Internal(
        int frameCount,
        int width,
        int height,
        int safeFps,
        File outputMp4,
        AtomicBoolean cancelled,
        FrameProvider provider
    ) throws IOException {
        String softwareCodec = findSoftwareAvcEncoderName();
        String firstThumb = "";
        int encodedFrames = 0;

        // 1) Try default (hardware) encoder with Surface input (exact RGB->YUV by driver + explicit PTS).
        // 2) If hardware encoder rejects non-16-aligned dimensions or stalls, retry with software AVC encoder.
        // 3) Final fallback: YUV420Flexible byte-buffer encoder with stride/sliceHeight support.
        try {
            EncodeOutcome outcome = encodeViaSurface(null, frameCount, width, height, safeFps, outputMp4, cancelled, provider);
            firstThumb = outcome.thumbnailDataUrl;
            encodedFrames = outcome.encodedCount;
        } catch (EncoderStalledException hwErr) {
            if (cancelled != null && cancelled.get()) {
                throw new IOException("영상 인코딩을 중단했습니다.");
            }
            boolean triedSoftwareSurface = false;
            if (softwareCodec != null && !softwareCodec.equals(hwErr.codecName)) {
                triedSoftwareSurface = true;
                try {
                    EncodeOutcome swOutcome = encodeViaSurface(
                        softwareCodec, frameCount, width, height, safeFps, outputMp4, cancelled, provider
                    );
                    firstThumb = swOutcome.thumbnailDataUrl;
                    encodedFrames = swOutcome.encodedCount;
                } catch (EncoderStalledException swErr) {
                    if (cancelled != null && cancelled.get()) {
                        throw new IOException("영상 인코딩을 중단했습니다.");
                    }
                    EncodeOutcome yuvOutcome = encodeViaYuvBuffers(
                        softwareCodec, frameCount, width, height, safeFps, outputMp4, cancelled, provider
                    );
                    firstThumb = yuvOutcome.thumbnailDataUrl;
                    encodedFrames = yuvOutcome.encodedCount;
                }
            }
            if (!triedSoftwareSurface) {
                EncodeOutcome yuvOutcome = encodeViaYuvBuffers(
                    null, frameCount, width, height, safeFps, outputMp4, cancelled, provider
                );
                firstThumb = yuvOutcome.thumbnailDataUrl;
                encodedFrames = yuvOutcome.encodedCount;
            }
        }

        // Probe real container metadata from the finished MP4 so UI reflects actual output file properties
        VideoInfo probed = inspectVideoFile(outputMp4, safeFps, encodedFrames);
        int finalW = probed.width > 0 ? probed.width : width;
        int finalH = probed.height > 0 ? probed.height : height;
        int finalFrames = probed.frameCount > 0 ? probed.frameCount : encodedFrames;
        int finalFps = probed.fps > 0 ? probed.fps : safeFps;
        double expectedDur = (double) finalFrames / (double) Math.max(1, finalFps);
        double finalDur = probed.durationSec > 0.0 ? probed.durationSec : expectedDur;
        String finalThumb = !probed.thumbnailDataUrl.isEmpty() ? probed.thumbnailDataUrl : firstThumb;
        return new VideoInfo(finalW, finalH, finalFps, finalFrames, finalDur, finalThumb);
    }

    private static final class EncodeOutcome {
        final int encodedCount;
        final String thumbnailDataUrl;

        EncodeOutcome(int encodedCount, String thumbnailDataUrl) {
            this.encodedCount = encodedCount;
            this.thumbnailDataUrl = thumbnailDataUrl != null ? thumbnailDataUrl : "";
        }
    }

    private static EncodeOutcome encodeViaSurface(
        String codecName,
        int frameCount,
        int width,
        int height,
        int safeFps,
        File outputMp4,
        AtomicBoolean cancelled,
        FrameProvider provider
    ) throws IOException {
        if (outputMp4.exists()) {
            //noinspection ResultOfMethodCallIgnored
            outputMp4.delete();
        }
        File parent = outputMp4.getParentFile();
        if (parent != null && !parent.exists()) {
            //noinspection ResultOfMethodCallIgnored
            parent.mkdirs();
        }

        MediaFormat format = MediaFormat.createVideoFormat(MIME_AVC, width, height);
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
        format.setInteger(MediaFormat.KEY_BIT_RATE, computeBitrate(width, height, safeFps));
        format.setInteger(MediaFormat.KEY_FRAME_RATE, safeFps);
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);
        if (Build.VERSION.SDK_INT >= 24) {
            format.setInteger(MediaFormat.KEY_COLOR_STANDARD, MediaFormat.COLOR_STANDARD_BT601_NTSC);
            format.setInteger(MediaFormat.KEY_COLOR_RANGE, MediaFormat.COLOR_RANGE_LIMITED);
            format.setInteger(MediaFormat.KEY_COLOR_TRANSFER, MediaFormat.COLOR_TRANSFER_SDR_VIDEO);
        }
        if (Build.VERSION.SDK_INT >= 29) {
            format.setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0);
        }

        MediaCodec encoder = null;
        Surface inputSurface = null;
        MediaMuxer muxer = null;
        boolean muxerStarted = false;
        boolean finished = false;
        String actualCodecName = codecName != null ? codecName : "";
        String thumbDataUrl = "";
        int submittedCount = 0;

        try {
            try {
                encoder = (codecName != null && !codecName.isEmpty())
                    ? MediaCodec.createByCodecName(codecName)
                    : MediaCodec.createEncoderByType(MIME_AVC);
                actualCodecName = encoder.getName();
                encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
                inputSurface = encoder.createInputSurface();
                encoder.start();
                muxer = new MediaMuxer(outputMp4.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            } catch (Throwable setupErr) {
                if (setupErr instanceof IOException) {
                    throw new EncoderStalledException(
                        "H.264 인코더 시작 실패(" + actualCodecName + "): " + setupErr.getMessage(),
                        actualCodecName
                    );
                }
                throw new EncoderStalledException(
                    "H.264 인코더 설정 실패(" + actualCodecName + " " + width + "x" + height + "): " + setupErr.getMessage(),
                    actualCodecName
                );
            }

            MediaCodec.BufferInfo bufferInfo = new MediaCodec.BufferInfo();
            int trackIndex = -1;
            int outFrameIndex = 0;
            Rect dstRect = new Rect(0, 0, width, height);
            Paint drawPaint = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);

            for (int i = 0; i < frameCount; i++) {
                if (cancelled != null && cancelled.get()) {
                    throw new IOException("영상 인코딩을 중단했습니다.");
                }
                Bitmap rawBmp = provider.acquireFrame(i);
                if (rawBmp == null || rawBmp.isRecycled()) continue;
                try {
                    if (thumbDataUrl.isEmpty()) {
                        thumbDataUrl = encodeThumbnailDataUrl(rawBmp);
                    }
                    Canvas canvas = inputSurface.lockCanvas(dstRect);
                    try {
                        canvas.drawBitmap(rawBmp, null, dstRect, drawPaint);
                    } finally {
                        inputSurface.unlockCanvasAndPost(canvas);
                    }
                    submittedCount++;
                } finally {
                    if (provider.shouldRecycleAcquired() && !rawBmp.isRecycled()) {
                        rawBmp.recycle();
                    }
                }

                int[] state = drainSurfaceEncoder(
                    encoder, muxer, bufferInfo, trackIndex, muxerStarted, false,
                    safeFps, outFrameIndex, submittedCount, cancelled, actualCodecName
                );
                trackIndex = state[0];
                muxerStarted = state[1] == 1;
                outFrameIndex = state[2];
            }

            if (submittedCount <= 0) {
                throw new IOException("인코딩 가능한 유효 프레임이 없습니다.");
            }

            encoder.signalEndOfInputStream();
            int[] finalState = drainSurfaceEncoder(
                encoder, muxer, bufferInfo, trackIndex, muxerStarted, true,
                safeFps, outFrameIndex, submittedCount, cancelled, actualCodecName
            );
            trackIndex = finalState[0];
            muxerStarted = finalState[1] == 1;
            outFrameIndex = finalState[2];

            if (!muxerStarted || outFrameIndex <= 0) {
                throw new EncoderStalledException(
                    "MP4 인코딩 출력 트랙이 생성되지 않았습니다(" + actualCodecName + ").",
                    actualCodecName
                );
            }
            finished = true;
            return new EncodeOutcome(Math.max(submittedCount, outFrameIndex), thumbDataUrl);
        } finally {
            if (encoder != null) {
                try { encoder.stop(); } catch (Throwable ignored) {}
                try { encoder.release(); } catch (Throwable ignored) {}
            }
            if (inputSurface != null) {
                try { inputSurface.release(); } catch (Throwable ignored) {}
            }
            if (muxer != null) {
                if (muxerStarted) {
                    try { muxer.stop(); } catch (Throwable ignored) {}
                }
                try { muxer.release(); } catch (Throwable ignored) {}
            }
            if (!finished && outputMp4.exists()) {
                //noinspection ResultOfMethodCallIgnored
                outputMp4.delete();
            }
        }
    }

    private static int[] drainSurfaceEncoder(
        MediaCodec encoder,
        MediaMuxer muxer,
        MediaCodec.BufferInfo bufferInfo,
        int trackIndex,
        boolean muxerStarted,
        boolean endOfStream,
        int safeFps,
        int outFrameIndex,
        int expectedFrameCount,
        AtomicBoolean cancelled,
        String codecName
    ) throws IOException {
        final long timeoutUs = endOfStream ? 20_000L : 2_000L;
        long lastProgressMs = System.currentTimeMillis();
        int eosSpinsAfterAllFrames = 0;

        while (true) {
            if (cancelled != null && cancelled.get()) {
                throw new IOException("영상 인코딩을 중단했습니다.");
            }
            int outIdx = encoder.dequeueOutputBuffer(bufferInfo, timeoutUs);
            if (outIdx == MediaCodec.INFO_TRY_AGAIN_LATER) {
                if (!endOfStream) {
                    break;
                }
                if (outFrameIndex >= expectedFrameCount && ++eosSpinsAfterAllFrames >= 5) {
                    // Some hardware encoders omit explicit EOS flag after outputting all frames
                    break;
                }
                if (System.currentTimeMillis() - lastProgressMs > ENCODER_STALL_MS) {
                    throw new EncoderStalledException(
                        "영상 인코더 응답 지연(" + codecName + ", " + outFrameIndex + "/" + expectedFrameCount + ")",
                        codecName
                    );
                }
            } else if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                lastProgressMs = System.currentTimeMillis();
                if (!muxerStarted) {
                    trackIndex = muxer.addTrack(encoder.getOutputFormat());
                    muxer.start();
                    muxerStarted = true;
                }
            } else if (outIdx >= 0) {
                lastProgressMs = System.currentTimeMillis();
                ByteBuffer encodedData = encoder.getOutputBuffer(outIdx);
                if (encodedData != null
                    && (bufferInfo.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0
                    && bufferInfo.size > 0
                    && muxerStarted) {
                    encodedData.position(bufferInfo.offset);
                    encodedData.limit(bufferInfo.offset + bufferInfo.size);
                    // Override Surface submit timestamp with exact 1/fps cadence so container playback matches requested FPS
                    bufferInfo.presentationTimeUs = ((long) outFrameIndex * 1_000_000L) / (long) safeFps;
                    outFrameIndex++;
                    muxer.writeSampleData(trackIndex, encodedData, bufferInfo);
                }
                encoder.releaseOutputBuffer(outIdx, false);
                if ((bufferInfo.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                    break;
                }
            }
        }
        return new int[] { trackIndex, muxerStarted ? 1 : 0, outFrameIndex };
    }

    private static EncodeOutcome encodeViaYuvBuffers(
        String codecName,
        int frameCount,
        int width,
        int height,
        int safeFps,
        File outputMp4,
        AtomicBoolean cancelled,
        FrameProvider provider
    ) throws IOException {
        if (outputMp4.exists()) {
            //noinspection ResultOfMethodCallIgnored
            outputMp4.delete();
        }
        File parent = outputMp4.getParentFile();
        if (parent != null && !parent.exists()) {
            //noinspection ResultOfMethodCallIgnored
            parent.mkdirs();
        }

        String thumbDataUrl = "";
        MediaCodec encoder = null;
        MediaMuxer muxer = null;
        boolean muxerStarted = false;
        boolean finished = false;
        int trackIndex = -1;
        int encodedCount = 0;

        try {
            MediaFormat format = MediaFormat.createVideoFormat(MIME_AVC, width, height);
            format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible);
            format.setInteger(MediaFormat.KEY_BIT_RATE, computeBitrate(width, height, safeFps));
            format.setInteger(MediaFormat.KEY_FRAME_RATE, safeFps);
            format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);
            if (Build.VERSION.SDK_INT >= 24) {
                format.setInteger(MediaFormat.KEY_COLOR_STANDARD, MediaFormat.COLOR_STANDARD_BT601_NTSC);
                format.setInteger(MediaFormat.KEY_COLOR_RANGE, MediaFormat.COLOR_RANGE_LIMITED);
                format.setInteger(MediaFormat.KEY_COLOR_TRANSFER, MediaFormat.COLOR_TRANSFER_SDR_VIDEO);
            }
            if (Build.VERSION.SDK_INT >= 29) {
                format.setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0);
            }

            encoder = (codecName != null && !codecName.isEmpty())
                ? MediaCodec.createByCodecName(codecName)
                : MediaCodec.createEncoderByType(MIME_AVC);
            encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            encoder.start();

            MediaFormat inFmt = encoder.getInputFormat();
            int stride = (inFmt != null && inFmt.containsKey(MediaFormat.KEY_STRIDE))
                ? Math.max(width, inFmt.getInteger(MediaFormat.KEY_STRIDE))
                : width;
            int sliceHeight = (inFmt != null && inFmt.containsKey(MediaFormat.KEY_SLICE_HEIGHT))
                ? Math.max(height, inFmt.getInteger(MediaFormat.KEY_SLICE_HEIGHT))
                : height;
            int actualColorFmt = (inFmt != null && inFmt.containsKey(MediaFormat.KEY_COLOR_FORMAT))
                ? inFmt.getInteger(MediaFormat.KEY_COLOR_FORMAT)
                : MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar;

            muxer = new MediaMuxer(outputMp4.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            MediaCodec.BufferInfo bufferInfo = new MediaCodec.BufferInfo();
            int[] argb = new int[width * height];

            for (int i = 0; i < frameCount; i++) {
                if (cancelled != null && cancelled.get()) {
                    throw new IOException("영상 인코딩을 중단했습니다.");
                }
                Bitmap rawBmp = provider.acquireFrame(i);
                if (rawBmp == null || rawBmp.isRecycled()) continue;
                Bitmap frameBmp = rawBmp;
                try {
                    if (rawBmp.getWidth() != width || rawBmp.getHeight() != height) {
                        frameBmp = Bitmap.createScaledBitmap(rawBmp, width, height, true);
                    }
                    if (thumbDataUrl.isEmpty()) {
                        thumbDataUrl = encodeThumbnailDataUrl(frameBmp);
                    }
                    frameBmp.getPixels(argb, 0, width, 0, 0, width, height);
                } finally {
                    if (frameBmp != rawBmp && !frameBmp.isRecycled()) frameBmp.recycle();
                    if (provider.shouldRecycleAcquired() && !rawBmp.isRecycled()) rawBmp.recycle();
                }

                int inIdx = encoder.dequeueInputBuffer(20_000L);
                int retries = 0;
                while (inIdx < 0 && retries < 25) {
                    int[] state = drainBufferEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, false);
                    trackIndex = state[0];
                    muxerStarted = state[1] == 1;
                    inIdx = encoder.dequeueInputBuffer(20_000L);
                    retries++;
                }
                if (inIdx < 0) {
                    throw new IOException("MediaCodec 입력 버퍼를 확보하지 못했습니다.");
                }

                Image inputImage = encoder.getInputImage(inIdx);
                int bufSize;
                if (inputImage != null) {
                    try {
                        writeArgbToYuv420Image(argb, width, height, inputImage);
                        bufSize = computeYuv420FrameSize(stride, sliceHeight);
                    } finally {
                        try { inputImage.close(); } catch (Throwable ignored) {}
                    }
                } else {
                    ByteBuffer inBuf = encoder.getInputBuffer(inIdx);
                    if (inBuf == null) {
                        throw new IOException("MediaCodec 입력 버퍼가 비어 있습니다.");
                    }
                    inBuf.clear();
                    bufSize = writeArgbToYuvBuffer(argb, width, height, stride, sliceHeight, actualColorFmt, inBuf);
                }

                long ptsUs = ((long) encodedCount * 1_000_000L) / (long) safeFps;
                encoder.queueInputBuffer(inIdx, 0, bufSize, ptsUs, 0);
                encodedCount++;

                int[] state = drainBufferEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, false);
                trackIndex = state[0];
                muxerStarted = state[1] == 1;
            }

            if (encodedCount <= 0) {
                throw new IOException("인코딩 가능한 유효 프레임이 없습니다.");
            }

            int eosIdx = encoder.dequeueInputBuffer(50_000L);
            int eosRetries = 0;
            while (eosIdx < 0 && eosRetries < 25) {
                int[] state = drainBufferEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, false);
                trackIndex = state[0];
                muxerStarted = state[1] == 1;
                eosIdx = encoder.dequeueInputBuffer(50_000L);
                eosRetries++;
            }
            if (eosIdx >= 0) {
                long eosPts = ((long) encodedCount * 1_000_000L) / (long) safeFps;
                encoder.queueInputBuffer(eosIdx, 0, 0, eosPts, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
            }
            int[] finalState = drainBufferEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, true);
            trackIndex = finalState[0];
            muxerStarted = finalState[1] == 1;

            if (!muxerStarted) {
                throw new IOException("MP4 인코딩 출력 트랙이 생성되지 않았습니다.");
            }
            finished = true;
            return new EncodeOutcome(encodedCount, thumbDataUrl);
        } finally {
            if (encoder != null) {
                try { encoder.stop(); } catch (Throwable ignored) {}
                try { encoder.release(); } catch (Throwable ignored) {}
            }
            if (muxer != null) {
                if (muxerStarted) {
                    try { muxer.stop(); } catch (Throwable ignored) {}
                }
                try { muxer.release(); } catch (Throwable ignored) {}
            }
            if (!finished && outputMp4.exists()) {
                //noinspection ResultOfMethodCallIgnored
                outputMp4.delete();
            }
        }
    }

    private static int computeYuv420FrameSize(int stride, int sliceHeight) {
        return stride * sliceHeight + (stride * sliceHeight) / 2;
    }

    private static int[] drainBufferEncoder(
        MediaCodec encoder,
        MediaMuxer muxer,
        MediaCodec.BufferInfo bufferInfo,
        int trackIndex,
        boolean muxerStarted,
        boolean endOfStream
    ) throws IOException {
        final long timeoutUs = endOfStream ? 25_000L : 2_000L;
        int emptySpins = 0;
        while (true) {
            int outIdx = encoder.dequeueOutputBuffer(bufferInfo, timeoutUs);
            if (outIdx == MediaCodec.INFO_TRY_AGAIN_LATER) {
                if (!endOfStream || ++emptySpins > 40) {
                    break;
                }
            } else if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                if (!muxerStarted) {
                    trackIndex = muxer.addTrack(encoder.getOutputFormat());
                    muxer.start();
                    muxerStarted = true;
                }
            } else if (outIdx >= 0) {
                emptySpins = 0;
                ByteBuffer encodedData = encoder.getOutputBuffer(outIdx);
                if (encodedData != null && (bufferInfo.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && bufferInfo.size > 0 && muxerStarted) {
                    encodedData.position(bufferInfo.offset);
                    encodedData.limit(bufferInfo.offset + bufferInfo.size);
                    muxer.writeSampleData(trackIndex, encodedData, bufferInfo);
                }
                encoder.releaseOutputBuffer(outIdx, false);
                if ((bufferInfo.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                    break;
                }
            }
        }
        return new int[] { trackIndex, muxerStarted ? 1 : 0 };
    }

    private static void writeArgbToYuv420Image(int[] argb, int width, int height, Image image) {
        Image.Plane[] planes = image.getPlanes();
        ByteBuffer yBuf = planes[0].getBuffer();
        ByteBuffer uBuf = planes[1].getBuffer();
        ByteBuffer vBuf = planes[2].getBuffer();
        int yRowStride = planes[0].getRowStride();
        int yPixelStride = planes[0].getPixelStride();
        int uRowStride = planes[1].getRowStride();
        int uPixelStride = planes[1].getPixelStride();
        int vRowStride = planes[2].getRowStride();
        int vPixelStride = planes[2].getPixelStride();

        for (int j = 0; j < height; j++) {
            int rowBase = j * width;
            int yRowOffset = j * yRowStride;
            int uvRow = j >> 1;
            int uRowOffset = uvRow * uRowStride;
            int vRowOffset = uvRow * vRowStride;
            for (int i = 0; i < width; i++) {
                int px = argb[rowBase + i];
                int r = (px >> 16) & 0xFF;
                int g = (px >> 8) & 0xFF;
                int b = px & 0xFF;
                int y = ((66 * r + 129 * g + 25 * b + 128) >> 8) + 16;
                if (y < 0) y = 0; else if (y > 255) y = 255;
                yBuf.put(yRowOffset + i * yPixelStride, (byte) y);

                if ((j & 1) == 0 && (i & 1) == 0) {
                    int u = ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128;
                    int v = ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128;
                    if (u < 0) u = 0; else if (u > 255) u = 255;
                    if (v < 0) v = 0; else if (v > 255) v = 255;
                    int uvCol = i >> 1;
                    uBuf.put(uRowOffset + uvCol * uPixelStride, (byte) u);
                    vBuf.put(vRowOffset + uvCol * vPixelStride, (byte) v);
                }
            }
        }
    }

    private static int writeArgbToYuvBuffer(
        int[] argb,
        int width,
        int height,
        int stride,
        int sliceHeight,
        int colorFormat,
        ByteBuffer out
    ) {
        int safeStride = Math.max(width, stride);
        int safeSlice = Math.max(height, sliceHeight);
        int yPlaneSize = safeStride * safeSlice;
        int uvPlaneSize = yPlaneSize / 2;
        int totalSize = Math.min(out.capacity(), yPlaneSize + uvPlaneSize);
        byte[] buf = new byte[totalSize];
        boolean isPlanar = colorFormat == MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Planar;
        int uvHalfStride = safeStride / 2;
        int uPlaneOffset = yPlaneSize;
        int vPlaneOffset = yPlaneSize + (yPlaneSize / 4);

        for (int j = 0; j < height; j++) {
            int rowBase = j * width;
            int yRowOffset = j * safeStride;
            int uvRow = j >> 1;
            for (int i = 0; i < width; i++) {
                int px = argb[rowBase + i];
                int r = (px >> 16) & 0xFF;
                int g = (px >> 8) & 0xFF;
                int b = px & 0xFF;
                int y = ((66 * r + 129 * g + 25 * b + 128) >> 8) + 16;
                int yPos = yRowOffset + i;
                if (yPos < totalSize) {
                    buf[yPos] = (byte) Math.max(0, Math.min(255, y));
                }
                if ((j & 1) == 0 && (i & 1) == 0) {
                    int u = ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128;
                    int v = ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128;
                    byte ub = (byte) Math.max(0, Math.min(255, u));
                    byte vb = (byte) Math.max(0, Math.min(255, v));
                    int uvCol = i >> 1;
                    if (isPlanar) {
                        int uIdx = uPlaneOffset + uvRow * uvHalfStride + uvCol;
                        int vIdx = vPlaneOffset + uvRow * uvHalfStride + uvCol;
                        if (uIdx < totalSize) buf[uIdx] = ub;
                        if (vIdx < totalSize) buf[vIdx] = vb;
                    } else {
                        int uvIdx = uPlaneOffset + uvRow * safeStride + uvCol * 2;
                        if (uvIdx + 1 < totalSize) {
                            buf[uvIdx] = ub;
                            buf[uvIdx + 1] = vb;
                        }
                    }
                }
            }
        }
        out.put(buf, 0, totalSize);
        return totalSize;
    }

    private static String encodeThumbnailDataUrl(Bitmap src) {
        Bitmap thumb = src;
        try {
            int dw = src.getWidth();
            int dh = src.getHeight();
            if (dw > 320 || dh > 320) {
                float scale = 320f / (float) Math.max(dw, dh);
                int tw = Math.max(1, Math.round(dw * scale));
                int th = Math.max(1, Math.round(dh * scale));
                thumb = Bitmap.createScaledBitmap(src, tw, th, true);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            thumb.compress(Bitmap.CompressFormat.JPEG, 82, out);
            return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable ignored) {
            return "";
        } finally {
            if (thumb != src && !thumb.isRecycled()) {
                thumb.recycle();
            }
        }
    }
}
