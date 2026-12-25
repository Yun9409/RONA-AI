package com.korastudio.app;

import android.graphics.Bitmap;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;

/**
 * Streaming container integrity validator for downloaded/vault model files (.safetensors/.sft/.gguf),
 * HTTP Content-Range parser, and flat-color/blank decode pixel detector.
 * Never loads full model files into Java heap.
 */
final class ModelFileIntegrityValidator {

    static final long MAX_SAFETENSORS_HEADER_BYTES = 100_000_000L;
    static final long MIN_SAFETENSORS_BYTES = 16L;
    static final long MIN_GGUF_BYTES = 24L;

    static final class ValidationResult {
        final boolean valid;
        final String errorMessage;
        final boolean deleteCorruptFile;

        ValidationResult(boolean valid, String errorMessage, boolean deleteCorruptFile) {
            this.valid = valid;
            this.errorMessage = errorMessage != null ? errorMessage : "";
            this.deleteCorruptFile = deleteCorruptFile;
        }

        static ValidationResult ok() {
            return new ValidationResult(true, "", false);
        }

        static ValidationResult fail(String message, boolean deleteCorruptFile) {
            return new ValidationResult(false, message, deleteCorruptFile);
        }
    }

    private ModelFileIntegrityValidator() {}

    /**
     * Parses total byte length from an HTTP Content-Range header such as:
     * "bytes 100-999/1000" or "bytes *\/1000". Returns -1 if unknown or malformed.
     */
    static long parseContentRangeTotal(String contentRange) {
        if (contentRange == null) return -1L;
        String trimmed = contentRange.trim();
        int slash = trimmed.lastIndexOf('/');
        if (slash < 0 || slash + 1 >= trimmed.length()) return -1L;
        String totalPart = trimmed.substring(slash + 1).trim();
        if (totalPart.isEmpty() || "*".equals(totalPart)) return -1L;
        try {
            long val = Long.parseLong(totalPart);
            return val > 0L ? val : -1L;
        } catch (NumberFormatException ignored) {
            return -1L;
        }
    }

    /**
     * Ultra-lightweight (<= 16-byte) header sanity check for vault directory listings.
     * Detects 0-byte files, truncated headers, invalid safetensors header length, or invalid GGUF magic.
     */
    static boolean isLikelyTruncatedModelHeader(File file) {
        if (file == null || !file.isFile()) return true;
        long fileLen = file.length();
        if (fileLen <= 0L) return true;
        String lower = file.getName().toLowerCase(Locale.ROOT);
        if (lower.endsWith(".safetensors") || lower.endsWith(".sft")) {
            if (fileLen < MIN_SAFETENSORS_BYTES) return true;
            byte[] head = new byte[16];
            try (FileInputStream fis = new FileInputStream(file)) {
                int read = readFully(fis, head, 0, 16);
                if (read < 9) return true;
            } catch (IOException e) {
                return true;
            }
            long headerLen = readLittleEndianLong(head, 0);
            if (headerLen < 2L || headerLen > MAX_SAFETENSORS_HEADER_BYTES) return true;
            if (headerLen > fileLen - 8L) return true;
            for (int i = 8; i < 16; i++) {
                byte b = head[i];
                if (b == ' ' || b == '\t' || b == '\r' || b == '\n') continue;
                return b != '{';
            }
            return false;
        }
        if (lower.endsWith(".gguf")) {
            if (fileLen < MIN_GGUF_BYTES) return true;
            byte[] magic = new byte[4];
            try (FileInputStream fis = new FileInputStream(file)) {
                int read = readFully(fis, magic, 0, 4);
                if (read < 4) return true;
            } catch (IOException e) {
                return true;
            }
            return !(magic[0] == 'G' && magic[1] == 'G' && magic[2] == 'U' && magic[3] == 'F');
        }
        return false;
    }

    /**
     * Full streaming post-download container integrity & misclassification verification.
     * For .safetensors/.sft: checks header length, parses JSON header in streaming fashion to verify
     * max(data_offsets.end) fits within file length, and rejects pure text encoders registered under "checkpoints".
     * For .gguf: checks minimum size (>= 24 bytes) and "GGUF" 4-byte magic.
     */
    static ValidationResult validateDownloadedModelFile(File file, String sdCategory) {
        if (file == null || !file.isFile()) {
            return ValidationResult.fail("다운로드된 모델 파일을 찾을 수 없습니다.", false);
        }
        String name = file.getName();
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".part")) {
            lower = lower.substring(0, lower.length() - 5);
        }
        long fileLen = file.length();
        if (lower.endsWith(".gguf")) {
            if (fileLen < MIN_GGUF_BYTES) {
                return ValidationResult.fail("유효한 GGUF 파일이 아닙니다 (파일 크기 부족).", true);
            }
            byte[] magic = new byte[4];
            try (FileInputStream fis = new FileInputStream(file)) {
                int read = readFully(fis, magic, 0, 4);
                if (read < 4 || magic[0] != 'G' || magic[1] != 'G' || magic[2] != 'U' || magic[3] != 'F') {
                    return ValidationResult.fail("유효한 GGUF 파일이 아닙니다 (헤더 매직 불일치).", true);
                }
            } catch (IOException e) {
                return ValidationResult.fail("GGUF 헤더 검증 중 읽기 오류: " + e.getMessage(), false);
            }
            return ValidationResult.ok();
        }
        if (lower.endsWith(".safetensors") || lower.endsWith(".sft")) {
            return validateSafetensorsStreaming(file, fileLen, sdCategory);
        }
        if (fileLen <= 0L) {
            return ValidationResult.fail("다운로드된 파일이 비어 있습니다 (0바이트).", true);
        }
        return ValidationResult.ok();
    }

    private static ValidationResult validateSafetensorsStreaming(File file, long fileLen, String sdCategory) {
        if (fileLen < MIN_SAFETENSORS_BYTES) {
            return ValidationResult.fail("파일이 중간에 잘렸습니다 (손상된 safetensors 파일)", true);
        }
        try (InputStream rawIn = new BufferedInputStream(new FileInputStream(file), 65536)) {
            byte[] lenBytes = new byte[8];
            if (readFully(rawIn, lenBytes, 0, 8) < 8) {
                return ValidationResult.fail("파일이 중간에 잘렸습니다 (손상된 safetensors 파일)", true);
            }
            long headerLen = readLittleEndianLong(lenBytes, 0);
            if (headerLen < 2L || headerLen > MAX_SAFETENSORS_HEADER_BYTES) {
                return ValidationResult.fail("유효한 safetensors 헤더가 아닙니다.", true);
            }
            if (headerLen > fileLen - 8L) {
                return ValidationResult.fail("파일이 중간에 잘렸습니다 (손상된 safetensors 파일)", true);
            }

            StreamingHeaderScanner scanner = new StreamingHeaderScanner(rawIn, headerLen);
            HeaderScanSummary summary = scanner.scan();
            if (!summary.validJson || summary.tensorCount <= 0) {
                return ValidationResult.fail("파일이 중간에 잘렸습니다 (손상된 safetensors 파일)", true);
            }
            long payloadCapacity = fileLen - 8L - headerLen;
            if (summary.maxDataEnd > payloadCapacity) {
                return ValidationResult.fail("파일이 중간에 잘렸습니다 (손상된 safetensors 파일)", true);
            }
            if ("checkpoints".equalsIgnoreCase(sdCategory)
                && !summary.hasDiffusionKey
                && summary.hasTextEncoderKey) {
                return ValidationResult.fail(
                    "이미지 생성 본체 모델이 아닌 텍스트 인코더 파일입니다. 인코더 슬롯에 등록해 주세요.",
                    true
                );
            }
            return ValidationResult.ok();
        } catch (IOException e) {
            return ValidationResult.fail("파일이 중간에 잘렸습니다 (손상된 safetensors 파일)", true);
        }
    }

    static boolean isDiffusionTensorKey(String rawKey) {
        if (rawKey == null || rawKey.isEmpty()) return false;
        String k = rawKey.toLowerCase(Locale.ROOT);
        return k.startsWith("model.diffusion_model.")
            || k.contains("diffusion_model.")
            || k.contains("double_blocks.")
            || k.contains("single_blocks.")
            || k.contains("joint_blocks.")
            || k.contains("transformer_blocks.")
            || k.contains("input_blocks.")
            || k.contains("middle_block.")
            || k.contains("output_blocks.")
            || k.contains("down_blocks.")
            || k.contains("up_blocks.")
            || k.contains("mid_block.")
            || k.contains("unet.")
            || k.contains("dit.")
            || k.contains("conv_in.")
            || k.contains("conv_out.")
            || k.contains("img_in.")
            || k.contains("txt_in.")
            || k.contains("time_in.")
            || k.contains("vector_in.")
            || k.contains("guidance_in.")
            || k.contains("final_layer.")
            || k.contains("x_embedder.")
            || k.contains("t_embedder.")
            || k.contains("y_embedder.")
            || k.contains("cap_embedder.")
            || k.contains("patch_embed")
            || k.contains("time_embed")
            || k.contains("timestep")
            || k.contains("time_text_embed")
            || k.contains("adaln")
            || k.contains("modulation.")
            || k.contains("cross_attn")
            || k.contains("noise_refiner")
            || k.contains("context_refiner")
            || k.contains("proj_out.")
            || k.contains("norm_out.")
            || k.contains("head.head.")
            || k.contains("img_mod.")
            || k.contains("txt_mod.");
    }

    static boolean isTextEncoderTensorKey(String rawKey) {
        if (rawKey == null || rawKey.isEmpty()) return false;
        String k = rawKey.toLowerCase(Locale.ROOT);
        return k.startsWith("text_model.")
            || k.contains(".text_model.")
            || k.startsWith("text_projection")
            || k.startsWith("cond_stage_model.")
            || k.startsWith("conditioner.")
            || k.startsWith("encoder.block.")
            || k.startsWith("encoder.embed_tokens.")
            || k.startsWith("encoder.final_layer_norm.")
            || k.equals("shared.weight")
            || k.startsWith("model.layers.")
            || k.startsWith("model.embed_tokens.")
            || k.startsWith("model.norm.")
            || k.startsWith("lm_head.")
            || k.startsWith("transformer.resblocks.")
            || k.startsWith("token_embedding.")
            || k.startsWith("positional_embedding")
            || k.startsWith("language_model.")
            || k.contains("self_attn.q_proj.")
            || k.contains("self_attn.k_proj.")
            || k.contains("embed_tokens.weight");
    }

    /**
     * Pure pixel-array check for flat/blank/NaN collapsed decodes.
     * Returns true when max(maxR-minR, maxG-minG, maxB-minB) <= 2 across sampled ARGB pixels.
     */
    static boolean isFlatColorPixels(int[] argbPixels) {
        if (argbPixels == null || argbPixels.length == 0) return false;
        int minR = 255;
        int maxR = 0;
        int minG = 255;
        int maxG = 0;
        int minB = 255;
        int maxB = 0;
        for (int p : argbPixels) {
            int r = (p >>> 16) & 0xFF;
            int g = (p >>> 8) & 0xFF;
            int b = p & 0xFF;
            if (r < minR) minR = r;
            if (r > maxR) maxR = r;
            if (g < minG) minG = g;
            if (g > maxG) maxG = g;
            if (b < minB) minB = b;
            if (b > maxB) maxB = b;
        }
        int maxSpan = Math.max(maxR - minR, Math.max(maxG - minG, maxB - minB));
        return maxSpan <= 2;
    }

    /**
     * Samples an 8x8 (64-point) grid from a decoded thumbnail Bitmap and detects flat-color output.
     */
    static boolean isFlatDecodeBitmap(Bitmap bmp) {
        if (bmp == null || bmp.isRecycled()) return false;
        int w = bmp.getWidth();
        int h = bmp.getHeight();
        if (w <= 0 || h <= 0) return false;
        int cols = Math.min(w, 8);
        int rows = Math.min(h, 8);
        int[] samples = new int[cols * rows];
        int idx = 0;
        for (int r = 0; r < rows; r++) {
            int y = Math.min(h - 1, (int) (((r + 0.5d) * h) / rows));
            for (int c = 0; c < cols; c++) {
                int x = Math.min(w - 1, (int) (((c + 0.5d) * w) / cols));
                samples[idx++] = bmp.getPixel(x, y);
            }
        }
        return isFlatColorPixels(samples);
    }

    private static long readLittleEndianLong(byte[] b, int offset) {
        long v = 0L;
        for (int i = 0; i < 8; i++) {
            v |= ((long) (b[offset + i] & 0xFF)) << (i * 8);
        }
        return v;
    }

    private static int readFully(InputStream in, byte[] buf, int off, int len) throws IOException {
        int total = 0;
        while (total < len) {
            int n = in.read(buf, off + total, len - total);
            if (n < 0) break;
            total += n;
        }
        return total;
    }

    private static final class HeaderScanSummary {
        boolean validJson;
        int tensorCount;
        long maxDataEnd;
        boolean hasDiffusionKey;
        boolean hasTextEncoderKey;
    }

    /**
     * Minimal bounded streaming JSON parser specifically for safetensors top-level tensor entries.
     * Avoids allocating full header strings or DOM trees in heap.
     */
    private static final class StreamingHeaderScanner {
        private final InputStream in;
        private long remaining;
        private int pushed = -2;

        StreamingHeaderScanner(InputStream in, long maxBytes) {
            this.in = in;
            this.remaining = maxBytes;
        }

        private int nextByte() throws IOException {
            if (pushed != -2) {
                int b = pushed;
                pushed = -2;
                return b;
            }
            if (remaining <= 0L) return -1;
            int b = in.read();
            if (b >= 0) remaining--;
            return b;
        }

        private void unreadByte(int b) {
            pushed = b;
        }

        private int skipWs() throws IOException {
            int b;
            while ((b = nextByte()) != -1) {
                if (b != ' ' && b != '\t' && b != '\r' && b != '\n') return b;
            }
            return -1;
        }

        private String readJsonString(int maxCaptureChars) throws IOException {
            StringBuilder sb = maxCaptureChars > 0 ? new StringBuilder(Math.min(maxCaptureChars, 64)) : null;
            int b;
            while ((b = nextByte()) != -1) {
                if (b == '"') {
                    return sb != null ? sb.toString() : "";
                }
                if (b == '\\') {
                    int esc = nextByte();
                    if (esc == -1) throw new IOException("Truncated escape");
                    if (esc == 'u') {
                        int code = 0;
                        for (int i = 0; i < 4; i++) {
                            int hx = nextByte();
                            if (hx == -1) throw new IOException("Truncated unicode escape");
                            int d = Character.digit(hx, 16);
                            if (d < 0) throw new IOException("Bad unicode escape");
                            code = (code << 4) | d;
                        }
                        if (sb != null && sb.length() < maxCaptureChars) sb.append((char) code);
                    } else if (sb != null && sb.length() < maxCaptureChars) {
                        switch (esc) {
                            case '"': sb.append('"'); break;
                            case '\\': sb.append('\\'); break;
                            case '/': sb.append('/'); break;
                            case 'b': sb.append('\b'); break;
                            case 'f': sb.append('\f'); break;
                            case 'n': sb.append('\n'); break;
                            case 'r': sb.append('\r'); break;
                            case 't': sb.append('\t'); break;
                            default: sb.append((char) esc); break;
                        }
                    }
                } else if (sb != null && sb.length() < maxCaptureChars) {
                    sb.append((char) b);
                }
            }
            throw new IOException("Unterminated string");
        }

        private long readNonNegativeLong() throws IOException {
            int b = skipWs();
            if (b < '0' || b > '9') throw new IOException("Expected non-negative integer");
            long val = 0L;
            while (b >= '0' && b <= '9') {
                int digit = b - '0';
                if (val > (Long.MAX_VALUE - digit) / 10L) {
                    throw new IOException("Integer overflow");
                }
                val = val * 10L + digit;
                b = nextByte();
            }
            if (b != -1) unreadByte(b);
            return val;
        }

        private void skipJsonValue(int firstByte, int depth) throws IOException {
            if (depth > 32) throw new IOException("JSON nesting too deep");
            int b = firstByte;
            if (b == '"') {
                readJsonString(0);
                return;
            }
            if (b == '{') {
                int next = skipWs();
                if (next == '}') return;
                while (true) {
                    if (next != '"') throw new IOException("Expected object key");
                    readJsonString(0);
                    if (skipWs() != ':') throw new IOException("Expected ':'");
                    int valFirst = skipWs();
                    if (valFirst == -1) throw new IOException("Unexpected EOF");
                    skipJsonValue(valFirst, depth + 1);
                    int sep = skipWs();
                    if (sep == '}') return;
                    if (sep != ',') throw new IOException("Expected ',' or '}'");
                    next = skipWs();
                }
            }
            if (b == '[') {
                int next = skipWs();
                if (next == ']') return;
                while (true) {
                    if (next == -1) throw new IOException("Unexpected EOF in array");
                    skipJsonValue(next, depth + 1);
                    int sep = skipWs();
                    if (sep == ']') return;
                    if (sep != ',') throw new IOException("Expected ',' or ']'");
                    next = skipWs();
                }
            }
            // Primitive (number, true, false, null)
            while (b != -1 && b != ',' && b != '}' && b != ']' && b != ' ' && b != '\t' && b != '\r' && b != '\n') {
                b = nextByte();
            }
            if (b != -1) unreadByte(b);
        }

        HeaderScanSummary scan() throws IOException {
            HeaderScanSummary out = new HeaderScanSummary();
            int first = skipWs();
            if (first != '{') return out;
            int next = skipWs();
            if (next == '}') {
                out.validJson = true;
                return out;
            }
            while (true) {
                if (next != '"') return out;
                String topKey = readJsonString(256);
                if (skipWs() != ':') return out;
                int valFirst = skipWs();
                if (valFirst == -1) return out;
                if ("__metadata__".equals(topKey)) {
                    skipJsonValue(valFirst, 1);
                } else {
                    if (valFirst != '{') return out;
                    out.tensorCount++;
                    if (!out.hasDiffusionKey && isDiffusionTensorKey(topKey)) {
                        out.hasDiffusionKey = true;
                    }
                    if (!out.hasTextEncoderKey && isTextEncoderTensorKey(topKey)) {
                        out.hasTextEncoderKey = true;
                    }
                    long tensorEnd = parseTensorObjectAndGetEnd();
                    if (tensorEnd < 0L) return out;
                    if (tensorEnd > out.maxDataEnd) {
                        out.maxDataEnd = tensorEnd;
                    }
                }
                int sep = skipWs();
                if (sep == '}') {
                    out.validJson = true;
                    return out;
                }
                if (sep != ',') return out;
                next = skipWs();
            }
        }

        private long parseTensorObjectAndGetEnd() throws IOException {
            int next = skipWs();
            if (next == '}') return -1L;
            long endOffset = -1L;
            while (true) {
                if (next != '"') throw new IOException("Expected tensor property key");
                String prop = readJsonString(32);
                if (skipWs() != ':') throw new IOException("Expected ':' in tensor");
                if ("data_offsets".equals(prop)) {
                    if (skipWs() != '[') throw new IOException("Expected '[' for data_offsets");
                    long start = readNonNegativeLong();
                    if (skipWs() != ',') throw new IOException("Expected ',' in data_offsets");
                    long end = readNonNegativeLong();
                    if (skipWs() != ']') throw new IOException("Expected ']' in data_offsets");
                    if (end < start) throw new IOException("Invalid data_offsets range");
                    endOffset = end;
                } else {
                    int valFirst = skipWs();
                    if (valFirst == -1) throw new IOException("Unexpected EOF in tensor");
                    skipJsonValue(valFirst, 2);
                }
                int sep = skipWs();
                if (sep == '}') return endOffset;
                if (sep != ',') throw new IOException("Expected ',' or '}' in tensor");
                next = skipWs();
            }
        }
    }
}
