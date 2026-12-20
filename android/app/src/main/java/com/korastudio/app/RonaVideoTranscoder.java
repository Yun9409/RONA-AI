package com.korastudio.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.Image;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.MediaMuxer;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;

/**
 * Utility for saving and transcoding real video outputs produced by stable-diffusion.cpp vid_gen.
 * - Directly inspects WebM/MP4 files via MediaMetadataRetriever for metadata + first-frame thumbnail.
 * - Transcodes MJPG AVI frames (produced when SD_WEBM=OFF) into hardware-encoded H.264 MP4
 *   using Android MediaCodec + MediaMuxer so WebView <video> plays them natively.
 */
final class RonaVideoTranscoder {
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
        int safeFps = fallbackFps > 0 ? fallbackFps : 16;
        int safeFrames = Math.max(0, fallbackFrameCount);

        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            mmr.setDataSource(videoFile.getAbsolutePath());
            String wStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
            String hStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
            String durStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            if (wStr != null) {
                try { width = Math.max(0, Integer.parseInt(wStr.trim())); } catch (NumberFormatException ignored) {}
            }
            if (hStr != null) {
                try { height = Math.max(0, Integer.parseInt(hStr.trim())); } catch (NumberFormatException ignored) {}
            }
            if (durStr != null) {
                try { durationSec = Math.max(0.0, Long.parseLong(durStr.trim()) / 1000.0); } catch (NumberFormatException ignored) {}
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

        if (durationSec <= 0.0 && safeFrames > 0 && safeFps > 0) {
            durationSec = (double) safeFrames / (double) safeFps;
        }
        return new VideoInfo(width, height, safeFps, safeFrames, durationSec, thumbDataUrl);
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
        int safeFps = Math.max(1, Math.min(60, fps > 0 ? fps : 16));

        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        byte[] firstJpeg = jpegFrames.get(0);
        BitmapFactory.decodeByteArray(firstJpeg, 0, firstJpeg.length, bounds);
        int width = Math.max(16, bounds.outWidth & ~1);
        int height = Math.max(16, bounds.outHeight & ~1);
        if (width <= 0 || height <= 0) {
            throw new IOException("영상 프레임 해상도를 읽을 수 없습니다.");
        }

        String thumbDataUrl = "";
        MediaCodec encoder = null;
        MediaMuxer muxer = null;
        boolean muxerStarted = false;
        int trackIndex = -1;

        try {
            int bitrate = (int) Math.max(1_500_000L, Math.min(12_000_000L, (long) width * (long) height * (long) safeFps / 4L));
            MediaFormat format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height);
            format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible);
            format.setInteger(MediaFormat.KEY_BIT_RATE, bitrate);
            format.setInteger(MediaFormat.KEY_FRAME_RATE, safeFps);
            format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);

            encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
            encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            encoder.start();

            muxer = new MediaMuxer(outputMp4.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            MediaCodec.BufferInfo bufferInfo = new MediaCodec.BufferInfo();
            int[] argb = new int[width * height];

            for (int i = 0; i < jpegFrames.size(); i++) {
                byte[] jpeg = jpegFrames.get(i);
                Bitmap rawBmp = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
                if (rawBmp == null) continue;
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
                    if (!rawBmp.isRecycled()) rawBmp.recycle();
                }

                int inIdx = encoder.dequeueInputBuffer(20_000L);
                int retries = 0;
                while (inIdx < 0 && retries < 25) {
                    int[] state = drainEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, false);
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
                    writeArgbToYuv420Image(argb, width, height, inputImage);
                    ByteBuffer inBuf = encoder.getInputBuffer(inIdx);
                    bufSize = inBuf != null ? inBuf.capacity() : (width * height * 3 / 2);
                } else {
                    ByteBuffer inBuf = encoder.getInputBuffer(inIdx);
                    if (inBuf == null) {
                        throw new IOException("MediaCodec 입력 버퍼가 비어 있습니다.");
                    }
                    inBuf.clear();
                    bufSize = writeArgbToNv12Buffer(argb, width, height, inBuf);
                }

                long ptsUs = ((long) i * 1_000_000L) / (long) safeFps;
                encoder.queueInputBuffer(inIdx, 0, bufSize, ptsUs, 0);

                int[] state = drainEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, false);
                trackIndex = state[0];
                muxerStarted = state[1] == 1;
            }

            // Signal end of stream
            int eosIdx = encoder.dequeueInputBuffer(50_000L);
            int eosRetries = 0;
            while (eosIdx < 0 && eosRetries < 25) {
                int[] state = drainEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, false);
                trackIndex = state[0];
                muxerStarted = state[1] == 1;
                eosIdx = encoder.dequeueInputBuffer(50_000L);
                eosRetries++;
            }
            if (eosIdx >= 0) {
                long eosPts = ((long) jpegFrames.size() * 1_000_000L) / (long) safeFps;
                encoder.queueInputBuffer(eosIdx, 0, 0, eosPts, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
            }
            int[] finalState = drainEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, true);
            trackIndex = finalState[0];
            muxerStarted = finalState[1] == 1;

            if (!muxerStarted) {
                throw new IOException("MP4 인코딩 출력 트랙이 생성되지 않았습니다.");
            }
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
        }

        double durationSec = (double) jpegFrames.size() / (double) safeFps;
        return new VideoInfo(width, height, safeFps, jpegFrames.size(), durationSec, thumbDataUrl);
    }

    /**
     * Encodes an ordered list of ARGB Bitmaps (e.g. decoded Neodragon 320x512 video frames)
     * into a WebView-playable H.264 MP4 file using Android MediaCodec + MediaMuxer.
     */
    static VideoInfo encodeBitmapsToMp4(List<Bitmap> frames, File outputMp4, int fps) throws IOException {
        if (frames == null || frames.isEmpty()) {
            throw new IOException("인코딩할 영상 프레임이 비어 있습니다.");
        }
        int safeFps = Math.max(1, Math.min(60, fps > 0 ? fps : 8));
        Bitmap first = frames.get(0);
        if (first == null || first.isRecycled()) {
            throw new IOException("첫 번째 영상 프레임이 유효하지 않습니다.");
        }
        int width = Math.max(16, first.getWidth() & ~1);
        int height = Math.max(16, first.getHeight() & ~1);

        String thumbDataUrl = "";
        MediaCodec encoder = null;
        MediaMuxer muxer = null;
        boolean muxerStarted = false;
        int trackIndex = -1;
        int encodedCount = 0;

        try {
            int bitrate = (int) Math.max(1_500_000L, Math.min(12_000_000L, (long) width * (long) height * (long) safeFps / 4L));
            MediaFormat format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height);
            format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible);
            format.setInteger(MediaFormat.KEY_BIT_RATE, bitrate);
            format.setInteger(MediaFormat.KEY_FRAME_RATE, safeFps);
            format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);

            encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
            encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            encoder.start();

            muxer = new MediaMuxer(outputMp4.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            MediaCodec.BufferInfo bufferInfo = new MediaCodec.BufferInfo();
            int[] argb = new int[width * height];

            for (int i = 0; i < frames.size(); i++) {
                Bitmap rawBmp = frames.get(i);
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
                }

                int inIdx = encoder.dequeueInputBuffer(20_000L);
                int retries = 0;
                while (inIdx < 0 && retries < 25) {
                    int[] state = drainEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, false);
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
                    writeArgbToYuv420Image(argb, width, height, inputImage);
                    ByteBuffer inBuf = encoder.getInputBuffer(inIdx);
                    bufSize = inBuf != null ? inBuf.capacity() : (width * height * 3 / 2);
                } else {
                    ByteBuffer inBuf = encoder.getInputBuffer(inIdx);
                    if (inBuf == null) {
                        throw new IOException("MediaCodec 입력 버퍼가 비어 있습니다.");
                    }
                    inBuf.clear();
                    bufSize = writeArgbToNv12Buffer(argb, width, height, inBuf);
                }

                long ptsUs = ((long) encodedCount * 1_000_000L) / (long) safeFps;
                encoder.queueInputBuffer(inIdx, 0, bufSize, ptsUs, 0);
                encodedCount++;

                int[] state = drainEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, false);
                trackIndex = state[0];
                muxerStarted = state[1] == 1;
            }

            if (encodedCount <= 0) {
                throw new IOException("인코딩 가능한 유효 프레임이 없습니다.");
            }

            int eosIdx = encoder.dequeueInputBuffer(50_000L);
            int eosRetries = 0;
            while (eosIdx < 0 && eosRetries < 25) {
                int[] state = drainEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, false);
                trackIndex = state[0];
                muxerStarted = state[1] == 1;
                eosIdx = encoder.dequeueInputBuffer(50_000L);
                eosRetries++;
            }
            if (eosIdx >= 0) {
                long eosPts = ((long) encodedCount * 1_000_000L) / (long) safeFps;
                encoder.queueInputBuffer(eosIdx, 0, 0, eosPts, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
            }
            int[] finalState = drainEncoder(encoder, muxer, bufferInfo, trackIndex, muxerStarted, true);
            trackIndex = finalState[0];
            muxerStarted = finalState[1] == 1;

            if (!muxerStarted) {
                throw new IOException("MP4 인코딩 출력 트랙이 생성되지 않았습니다.");
            }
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
        }

        double durationSec = (double) encodedCount / (double) safeFps;
        return new VideoInfo(width, height, safeFps, encodedCount, durationSec, thumbDataUrl);
    }

    private static int[] drainEncoder(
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

    private static int writeArgbToNv12Buffer(int[] argb, int width, int height, ByteBuffer out) {
        int ySize = width * height;
        int uvSize = ySize / 2;
        byte[] nv12 = new byte[ySize + uvSize];
        int yIdx = 0;
        int uvIdx = ySize;
        for (int j = 0; j < height; j++) {
            int rowBase = j * width;
            for (int i = 0; i < width; i++) {
                int px = argb[rowBase + i];
                int r = (px >> 16) & 0xFF;
                int g = (px >> 8) & 0xFF;
                int b = px & 0xFF;
                int y = ((66 * r + 129 * g + 25 * b + 128) >> 8) + 16;
                nv12[yIdx++] = (byte) Math.max(0, Math.min(255, y));
                if ((j & 1) == 0 && (i & 1) == 0) {
                    int u = ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128;
                    int v = ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128;
                    nv12[uvIdx++] = (byte) Math.max(0, Math.min(255, u));
                    nv12[uvIdx++] = (byte) Math.max(0, Math.min(255, v));
                }
            }
        }
        out.put(nv12);
        return nv12.length;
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
