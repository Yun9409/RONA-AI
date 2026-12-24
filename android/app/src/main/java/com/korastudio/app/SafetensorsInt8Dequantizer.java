package com.korastudio.app;

import java.io.BufferedOutputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Low-memory streaming preprocessor that inspects Safetensors headers for INT8 ("I8") tensors
 * and dequantizes supported scaled INT8 formats (tensorwise, per-row/channel, blockwise, and
 * INT8 ConvRot) into a temporary BF16 Safetensors file before handing off to libsd_cli.so.
 *
 * Pure Java (no Android framework dependencies) so it can be unit-tested directly on JVM.
 */
final class SafetensorsInt8Dequantizer {
    static final long MAX_HEADER_BYTES = 128L * 1024L * 1024L;
    static final int MAX_COMFY_QUANT_BYTES = 64 * 1024;
    static final int MAX_SCALE_ELEMENTS = 64_000_000;
    static final int IO_CHUNK_BYTES = 1024 * 1024; // 1 MiB streaming buffer
    static final int DEQUANT_CHUNK_ELEMS = 512 * 1024; // 512 KiB I8 -> 1 MiB BF16

    private static final Set<String> SUPPORTED_INT8_FORMATS;
    private static final Set<String> FORBIDDEN_COMPANION_SUFFIXES;

    static {
        Set<String> formats = new HashSet<>();
        formats.add("int8");
        formats.add("int8_tensorwise");
        formats.add("int8_blockwise");
        formats.add("int8_rowwise");
        formats.add("int8_channelwise");
        formats.add("int8_per_row");
        formats.add("int8_per_channel");
        formats.add("int8_per_tensor");
        SUPPORTED_INT8_FORMATS = Collections.unmodifiableSet(formats);

        Set<String> forbidden = new HashSet<>();
        forbidden.add(".weight_s_rel");
        forbidden.add(".weight_s_channel");
        forbidden.add(".weight_codebook");
        forbidden.add(".weight_zero_point");
        forbidden.add(".zero_point");
        forbidden.add(".qzeros");
        forbidden.add(".weight_scale_2");
        forbidden.add(".pre_quant_scale");
        FORBIDDEN_COMPANION_SUFFIXES = Collections.unmodifiableSet(forbidden);
    }

    private SafetensorsInt8Dequantizer() {}

    static final class UnsupportedInt8FormatException extends IOException {
        private static final long serialVersionUID = 1L;

        UnsupportedInt8FormatException(String message) {
            super(message);
        }
    }

    static final class InsufficientDiskSpaceException extends IOException {
        private static final long serialVersionUID = 1L;
        final long requiredBytes;
        final long availableBytes;

        InsufficientDiskSpaceException(long requiredBytes, long availableBytes, String message) {
            super(message);
            this.requiredBytes = requiredBytes;
            this.availableBytes = availableBytes;
        }
    }

    interface ProgressListener {
        void onProgress(int percent, int doneTensors, int totalTensors, long writtenBytes, long totalBytes, String status);
    }

    enum ScaleMode {
        SCALAR,
        PER_ROW,
        PER_COL,
        BLOCKWISE_2D
    }

    static final class TensorInfo {
        final String name;
        final String dtype;
        final long[] shape;
        final long elements;
        final long begin;
        final long end;
        final long byteLength;

        TensorInfo(String name, String dtype, long[] shape, long elements, long begin, long end) {
            this.name = name;
            this.dtype = dtype;
            this.shape = shape;
            this.elements = elements;
            this.begin = begin;
            this.end = end;
            this.byteLength = end - begin;
        }
    }

    static final class ComfyQuantMeta {
        final String format;
        final boolean convrot;
        final int convrotGroupSize;
        final int blockSize;

        ComfyQuantMeta(String format, boolean convrot, int convrotGroupSize, int blockSize) {
            this.format = format != null ? format : "";
            this.convrot = convrot;
            this.convrotGroupSize = convrotGroupSize;
            this.blockSize = blockSize;
        }
    }

    static final class Int8TensorPlan {
        final TensorInfo weight;
        final TensorInfo scale;
        final ScaleMode scaleMode;
        final String formatLabel;
        final boolean convrot;
        final int convrotGroupSize;
        final long outerCount; // For PER_ROW: number of independent scale slices
        final long rowWidth;   // For PER_ROW: elements per scale slice
        final long cols;       // For PER_COL / BLOCKWISE_2D / ConvRot: inner width K
        final int blockRows;   // For BLOCKWISE_2D
        final int blockCols;   // For BLOCKWISE_2D
        final int scaleCols;   // For BLOCKWISE_2D: s1

        Int8TensorPlan(
            TensorInfo weight,
            TensorInfo scale,
            ScaleMode scaleMode,
            String formatLabel,
            boolean convrot,
            int convrotGroupSize,
            long outerCount,
            long rowWidth,
            long cols,
            int blockRows,
            int blockCols,
            int scaleCols
        ) {
            this.weight = weight;
            this.scale = scale;
            this.scaleMode = scaleMode;
            this.formatLabel = formatLabel;
            this.convrot = convrot;
            this.convrotGroupSize = convrotGroupSize;
            this.outerCount = outerCount;
            this.rowWidth = rowWidth;
            this.cols = cols;
            this.blockRows = blockRows;
            this.blockCols = blockCols;
            this.scaleCols = scaleCols;
        }
    }

    static final class OutputTensorPlan {
        final String name;
        final String outputDtype;
        final long[] shape;
        final long outputByteLength;
        final TensorInfo sourceTensor;
        final Int8TensorPlan int8Plan; // null if raw streaming copy
        long outputOffset;

        OutputTensorPlan(
            String name,
            String outputDtype,
            long[] shape,
            long outputByteLength,
            TensorInfo sourceTensor,
            Int8TensorPlan int8Plan
        ) {
            this.name = name;
            this.outputDtype = outputDtype;
            this.shape = shape;
            this.outputByteLength = outputByteLength;
            this.sourceTensor = sourceTensor;
            this.int8Plan = int8Plan;
        }
    }

    static final class InspectionResult {
        final boolean isSafetensors;
        final boolean hasInt8Tensors;
        final long inputFileSize;
        final long inputDataStart;
        final int int8TensorCount;
        final int copiedTensorCount;
        final int droppedAuxTensorCount;
        final Set<String> detectedFormats;
        final long estimatedOutputFileSize;
        final long requiredDiskBytes;
        final Map<String, String> preservedMetadata;
        final List<OutputTensorPlan> outputTensors;
        final byte[] paddedOutputHeaderBytes;

        InspectionResult(
            boolean isSafetensors,
            boolean hasInt8Tensors,
            long inputFileSize,
            long inputDataStart,
            int int8TensorCount,
            int copiedTensorCount,
            int droppedAuxTensorCount,
            Set<String> detectedFormats,
            long estimatedOutputFileSize,
            long requiredDiskBytes,
            Map<String, String> preservedMetadata,
            List<OutputTensorPlan> outputTensors,
            byte[] paddedOutputHeaderBytes
        ) {
            this.isSafetensors = isSafetensors;
            this.hasInt8Tensors = hasInt8Tensors;
            this.inputFileSize = inputFileSize;
            this.inputDataStart = inputDataStart;
            this.int8TensorCount = int8TensorCount;
            this.copiedTensorCount = copiedTensorCount;
            this.droppedAuxTensorCount = droppedAuxTensorCount;
            this.detectedFormats = Collections.unmodifiableSet(detectedFormats);
            this.estimatedOutputFileSize = estimatedOutputFileSize;
            this.requiredDiskBytes = requiredDiskBytes;
            this.preservedMetadata = Collections.unmodifiableMap(preservedMetadata);
            this.outputTensors = Collections.unmodifiableList(outputTensors);
            this.paddedOutputHeaderBytes = paddedOutputHeaderBytes;
        }

        static InspectionResult noInt8FastPath(boolean isSafetensors, long inputFileSize) {
            return new InspectionResult(
                isSafetensors,
                false,
                inputFileSize,
                0L,
                0,
                0,
                0,
                Collections.emptySet(),
                0L,
                0L,
                Collections.emptyMap(),
                Collections.emptyList(),
                new byte[0]
            );
        }
    }

    static final class DequantizeSummary {
        final File outputFile;
        final int int8TensorCount;
        final int copiedTensorCount;
        final int droppedAuxTensorCount;
        final long outputFileSize;
        final Set<String> detectedFormats;

        DequantizeSummary(
            File outputFile,
            int int8TensorCount,
            int copiedTensorCount,
            int droppedAuxTensorCount,
            long outputFileSize,
            Set<String> detectedFormats
        ) {
            this.outputFile = outputFile;
            this.int8TensorCount = int8TensorCount;
            this.copiedTensorCount = copiedTensorCount;
            this.droppedAuxTensorCount = droppedAuxTensorCount;
            this.outputFileSize = outputFileSize;
            this.detectedFormats = Collections.unmodifiableSet(detectedFormats);
        }
    }

    static boolean isSafetensorsPath(String path) {
        if (path == null) return false;
        String lower = path.trim().toLowerCase(Locale.ROOT);
        return lower.endsWith(".safetensors") || lower.endsWith(".sft");
    }

    static boolean isValidConvrotGroupSize(int group) {
        return group == 1 || group == 4 || group == 16 || group == 64 || group == 256;
    }

    /**
     * Parses ONLY the Safetensors header (first 8 bytes LE uint64 length + UTF-8 JSON).
     * If no "I8" tensors exist, returns immediately without reading any tensor payloads.
     * If "I8" tensors exist, validates every INT8 tensor format, comfy_quant metadata,
     * and companion scale tensor up front so unsupported formats fail immediately before
     * allocating temporary files or producing broken Q4_0 output.
     */
    static InspectionResult inspect(File inputFile) throws IOException {
        if (inputFile == null || !inputFile.isFile() || !inputFile.canRead()) {
            throw new IOException("입력 Safetensors 파일을 읽을 수 없습니다: " + (inputFile != null ? inputFile.getAbsolutePath() : "null"));
        }
        final long fileSize = inputFile.length();
        if (fileSize < 10L) {
            return InspectionResult.noInt8FastPath(false, fileSize);
        }

        try (RandomAccessFile raf = new RandomAccessFile(inputFile, "r")) {
            byte[] lenBuf = new byte[8];
            raf.readFully(lenBuf);
            long headerLen = readLittleEndianLong(lenBuf, 0);
            if (headerLen <= 1L || headerLen > MAX_HEADER_BYTES || headerLen > fileSize - 8L) {
                return InspectionResult.noInt8FastPath(false, fileSize);
            }
            byte[] headerBytes = new byte[(int) headerLen];
            raf.readFully(headerBytes);
            String headerJson = new String(headerBytes, StandardCharsets.UTF_8);

            Object parsedRoot;
            try {
                parsedRoot = JsonCodec.parse(headerJson);
            } catch (IllegalArgumentException ex) {
                return InspectionResult.noInt8FastPath(false, fileSize);
            }
            if (!(parsedRoot instanceof Map<?, ?>)) {
                return InspectionResult.noInt8FastPath(false, fileSize);
            }

            @SuppressWarnings("unchecked")
            Map<String, Object> rootMap = (Map<String, Object>) parsedRoot;
            final long dataStart = 8L + headerLen;
            final long dataSize = fileSize - dataStart;

            boolean hasAnyI8 = false;
            for (Map.Entry<String, Object> entry : rootMap.entrySet()) {
                if ("__metadata__".equals(entry.getKey())) continue;
                Object val = entry.getValue();
                if (val instanceof Map<?, ?>) {
                    Object dt = ((Map<?, ?>) val).get("dtype");
                    if ("I8".equals(dt)) {
                        hasAnyI8 = true;
                        break;
                    }
                }
            }

            if (!hasAnyI8) {
                return InspectionResult.noInt8FastPath(true, fileSize);
            }

            // Parse full header entries & metadata
            Map<String, String> preservedMeta = new LinkedHashMap<>();
            Map<String, ComfyQuantMeta> fileLevelQuantMeta = new HashMap<>();
            Object rawMetaObj = rootMap.get("__metadata__");
            if (rawMetaObj instanceof Map<?, ?>) {
                for (Map.Entry<?, ?> me : ((Map<?, ?>) rawMetaObj).entrySet()) {
                    if (!(me.getKey() instanceof String) || !(me.getValue() instanceof String)) continue;
                    String mk = (String) me.getKey();
                    String mv = (String) me.getValue();
                    if ("_quantization_metadata".equals(mk)) {
                        parseFileQuantizationMetadata(mv, fileLevelQuantMeta);
                    } else {
                        preservedMeta.put(mk, mv);
                    }
                }
            }

            Map<String, TensorInfo> tensors = new LinkedHashMap<>();
            for (Map.Entry<String, Object> entry : rootMap.entrySet()) {
                String name = entry.getKey();
                if ("__metadata__".equals(name)) continue;
                TensorInfo ti = parseTensorEntry(name, entry.getValue(), dataSize);
                tensors.put(name, ti);
            }

            // Read per-module *.comfy_quant U8 JSON tensors
            Map<String, ComfyQuantMeta> comfyQuantByModule = new HashMap<>();
            Set<String> allComfyQuantTensorNames = new HashSet<>();
            for (TensorInfo ti : tensors.values()) {
                if (!ti.name.endsWith(".comfy_quant")) continue;
                allComfyQuantTensorNames.add(ti.name);
                if (!"U8".equals(ti.dtype)) {
                    throw new UnsupportedInt8FormatException(
                        "INT8 모델의 comfy_quant 메타데이터 dtype이 U8이 아닙니다: " + ti.name + " (" + ti.dtype + ")"
                    );
                }
                if (ti.byteLength <= 0L || ti.byteLength > MAX_COMFY_QUANT_BYTES) {
                    throw new UnsupportedInt8FormatException(
                        "INT8 모델의 comfy_quant 메타데이터 크기가 올바르지 않습니다: " + ti.name + " (" + ti.byteLength + " bytes)"
                    );
                }
                byte[] jsonBytes = new byte[(int) ti.byteLength];
                raf.seek(dataStart + ti.begin);
                raf.readFully(jsonBytes);
                ComfyQuantMeta meta = parseComfyQuantJson(ti.name, new String(jsonBytes, StandardCharsets.UTF_8));
                String modulePrefix = ti.name.substring(0, ti.name.length() - ".comfy_quant".length());
                comfyQuantByModule.put(modulePrefix, meta);
            }

            // Inspect & plan every I8 tensor
            Map<String, Int8TensorPlan> int8Plans = new HashMap<>();
            Set<String> consumedAuxTensors = new HashSet<>();
            Set<String> detectedFormats = new LinkedHashSet<>();

            for (TensorInfo ti : tensors.values()) {
                if (!"I8".equals(ti.dtype)) continue;

                Int8TensorPlan plan = buildInt8TensorPlan(
                    ti,
                    tensors,
                    comfyQuantByModule,
                    fileLevelQuantMeta
                );
                int8Plans.put(ti.name, plan);
                detectedFormats.add(plan.formatLabel);
                consumedAuxTensors.add(plan.scale.name);

                String prefix = modulePrefixForTensor(ti.name);
                markOptionalAuxDrop(tensors, consumedAuxTensors, prefix + ".comfy_quant");
                markOptionalAuxDrop(tensors, consumedAuxTensors, ti.name + ".comfy_quant");
                markOptionalAuxDrop(tensors, consumedAuxTensors, prefix + ".input_scale");
                markOptionalAuxDrop(tensors, consumedAuxTensors, prefix + ".scale_input");
                markOptionalAuxDrop(tensors, consumedAuxTensors, ti.name + "_input_scale");
            }

            // Drop all *.comfy_quant tensors so sd-cli sees a clean BF16/floating-point safetensors
            consumedAuxTensors.addAll(allComfyQuantTensorNames);

            // Build output tensor list
            List<OutputTensorPlan> outputList = new ArrayList<>();
            int copiedCount = 0;
            for (TensorInfo ti : tensors.values()) {
                if (consumedAuxTensors.contains(ti.name)) {
                    continue;
                }
                Int8TensorPlan i8Plan = int8Plans.get(ti.name);
                if (i8Plan != null) {
                    if (ti.elements > Long.MAX_VALUE / 2L) {
                        throw new UnsupportedInt8FormatException("BF16 출력 크기 오버플로우: " + ti.name);
                    }
                    long bf16Bytes = ti.elements * 2L;
                    outputList.add(new OutputTensorPlan(ti.name, "BF16", ti.shape, bf16Bytes, ti, i8Plan));
                } else {
                    outputList.add(new OutputTensorPlan(ti.name, ti.dtype, ti.shape, ti.byteLength, ti, null));
                    copiedCount++;
                }
            }

            // Stable-sort output tensors by element size descending (8 -> 4 -> 2 -> 1) so
            // with an 8-byte aligned header every tensor starts on a natural mmap boundary.
            outputList.sort((a, b) -> Integer.compare(dtypeElementBytes(b.outputDtype), dtypeElementBytes(a.outputDtype)));

            long cursor = 0L;
            for (OutputTensorPlan out : outputList) {
                out.outputOffset = cursor;
                cursor += out.outputByteLength;
            }

            byte[] paddedHeader = buildPaddedSafetensorsHeader(preservedMeta, outputList);
            long estimatedOutputSize = 8L + paddedHeader.length + cursor;
            long heuristicRequired = (long) Math.ceil(fileSize * 2.2d);
            long requiredDiskBytes = Math.max(estimatedOutputSize, heuristicRequired);

            return new InspectionResult(
                true,
                true,
                fileSize,
                dataStart,
                int8Plans.size(),
                copiedCount,
                consumedAuxTensors.size(),
                detectedFormats,
                estimatedOutputSize,
                requiredDiskBytes,
                preservedMeta,
                outputList,
                paddedHeader
            );
        }
    }

    /**
     * Streams dequantization of all INT8 tensors in inputFile to BF16 in outputFile.
     * Checks availableDiskBytes BEFORE creating outputFile.
     * Deletes partial outputFile on any failure or thread interruption.
     */
    static DequantizeSummary dequantizeToBf16(
        File inputFile,
        File outputFile,
        InspectionResult inspection,
        long availableDiskBytes,
        ProgressListener listener
    ) throws IOException {
        if (inspection == null) {
            inspection = inspect(inputFile);
        }
        if (!inspection.hasInt8Tensors) {
            throw new IllegalArgumentException("입력 파일에 INT8 텐서가 없습니다: " + inputFile.getAbsolutePath());
        }
        if (availableDiskBytes >= 0L && availableDiskBytes < inspection.requiredDiskBytes) {
            String msg = String.format(
                Locale.US,
                "INT8 → BF16 역양자화 임시 공간이 부족합니다 (필요 약 %.2f GB, 여유 %.2f GB). 저장 공간을 확보한 뒤 다시 시도해 주세요.",
                inspection.requiredDiskBytes / (1024.0 * 1024.0 * 1024.0),
                availableDiskBytes / (1024.0 * 1024.0 * 1024.0)
            );
            throw new InsufficientDiskSpaceException(inspection.requiredDiskBytes, availableDiskBytes, msg);
        }

        File parent = outputFile.getParentFile();
        if (parent != null && !parent.exists()) {
            //noinspection ResultOfMethodCallIgnored
            parent.mkdirs();
        }
        if (outputFile.exists()) {
            //noinspection ResultOfMethodCallIgnored
            outputFile.delete();
        }

        final long totalDataBytes = Math.max(1L, inspection.estimatedOutputFileSize - 8L - inspection.paddedOutputHeaderBytes.length);
        final int totalTensors = inspection.outputTensors.size();
        long writtenDataBytes = 0L;
        int lastReportedPct = -1;

        boolean completed = false;
        try (RandomAccessFile raf = new RandomAccessFile(inputFile, "r");
             OutputStream out = new BufferedOutputStream(new FileOutputStream(outputFile), IO_CHUNK_BYTES)) {

            byte[] lenBytes = new byte[8];
            writeLittleEndianLong(lenBytes, 0, inspection.paddedOutputHeaderBytes.length);
            out.write(lenBytes);
            out.write(inspection.paddedOutputHeaderBytes);

            byte[] copyBuf = new byte[IO_CHUNK_BYTES];
            byte[] i8Buf = new byte[DEQUANT_CHUNK_ELEMS];
            byte[] bf16Buf = new byte[DEQUANT_CHUNK_ELEMS * 2];
            float[] convrotBuf = new float[256];

            if (listener != null) {
                listener.onProgress(0, 0, totalTensors, 0L, totalDataBytes,
                    "INT8 → BF16 역양자화 시작 (" + inspection.int8TensorCount + "개 INT8 텐서, 포맷: "
                        + String.join(", ", inspection.detectedFormats) + ")");
                lastReportedPct = 0;
            }

            for (int tIdx = 0; tIdx < totalTensors; tIdx++) {
                checkInterrupted();
                OutputTensorPlan plan = inspection.outputTensors.get(tIdx);

                if (plan.int8Plan == null) {
                    streamCopyExact(raf, inspection.inputDataStart + plan.sourceTensor.begin, plan.outputByteLength, out, copyBuf);
                } else {
                    float[] scales = readScaleTensorAsFloat(raf, inspection.inputDataStart, plan.int8Plan.scale);
                    streamDequantizeInt8Tensor(
                        raf,
                        inspection.inputDataStart,
                        plan.int8Plan,
                        scales,
                        out,
                        i8Buf,
                        bf16Buf,
                        convrotBuf
                    );
                }

                writtenDataBytes += plan.outputByteLength;
                int pct = (int) Math.min(100L, (writtenDataBytes * 100L) / totalDataBytes);
                if (listener != null && (pct > lastReportedPct || tIdx + 1 == totalTensors)) {
                    lastReportedPct = pct;
                    listener.onProgress(
                        pct,
                        tIdx + 1,
                        totalTensors,
                        writtenDataBytes,
                        totalDataBytes,
                        "INT8 → BF16 역양자화 중 (" + (tIdx + 1) + "/" + totalTensors + ")"
                    );
                }
            }

            out.flush();
            completed = true;
        } finally {
            if (!completed && outputFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                outputFile.delete();
            }
        }

        long actualLen = outputFile.length();
        if (actualLen != inspection.estimatedOutputFileSize) {
            //noinspection ResultOfMethodCallIgnored
            outputFile.delete();
            throw new IOException(
                "임시 BF16 Safetensors 출력 크기 불일치: actual=" + actualLen + ", expected=" + inspection.estimatedOutputFileSize
            );
        }

        return new DequantizeSummary(
            outputFile,
            inspection.int8TensorCount,
            inspection.copiedTensorCount,
            inspection.droppedAuxTensorCount,
            actualLen,
            inspection.detectedFormats
        );
    }

    private static void checkInterrupted() throws IOException {
        if (Thread.currentThread().isInterrupted()) {
            throw new IOException("INT8 역양자화 전처리가 취소되었습니다.");
        }
    }

    private static void markOptionalAuxDrop(Map<String, TensorInfo> tensors, Set<String> dropSet, String candidate) {
        if (tensors.containsKey(candidate)) {
            dropSet.add(candidate);
        }
    }

    private static String modulePrefixForTensor(String tensorName) {
        if (tensorName.endsWith(".weight")) {
            return tensorName.substring(0, tensorName.length() - ".weight".length());
        }
        return tensorName;
    }

    private static Int8TensorPlan buildInt8TensorPlan(
        TensorInfo weight,
        Map<String, TensorInfo> tensors,
        Map<String, ComfyQuantMeta> comfyQuantByModule,
        Map<String, ComfyQuantMeta> fileLevelQuantMeta
    ) throws UnsupportedInt8FormatException {
        final String name = weight.name;
        final String prefix = modulePrefixForTensor(name);

        // 1. Reject forbidden asymmetric / sub-byte / smoothquant companion tensors
        for (String suffix : FORBIDDEN_COMPANION_SUFFIXES) {
            String cand = prefix + suffix;
            if (tensors.containsKey(cand)) {
                throw new UnsupportedInt8FormatException(
                    "지원되지 않는 INT8 양자화 보조 텐서가 감지되었습니다 (" + cand + "). "
                        + "서브바이트(w6a8/w4a8/w4a4) 또는 비대칭(zero_point/pre_quant_scale) INT8 모델은 Q4_0 변환 시 노이즈를 유발하므로 차단됩니다."
                );
            }
        }
        if (!name.endsWith(".weight")) {
            for (String extra : new String[] { "_zero_point", "_s_rel", "_s_channel", "_codebook" }) {
                if (tensors.containsKey(name + extra)) {
                    throw new UnsupportedInt8FormatException(
                        "지원되지 않는 INT8 양자화 보조 텐서가 감지되었습니다: " + name + extra
                    );
                }
            }
        }

        // 2. Validate byte length matches element count (I8 = 1 byte per element)
        if (weight.elements != weight.byteLength) {
            throw new UnsupportedInt8FormatException(
                "I8 텐서 바이트 크기와 shape 요소 수가 일치하지 않습니다: " + name
                    + " (elements=" + weight.elements + ", bytes=" + weight.byteLength + ")"
            );
        }

        // 3. Look up comfy_quant metadata (per-module takes precedence over file-level)
        ComfyQuantMeta meta = comfyQuantByModule.get(prefix);
        if (meta == null && !prefix.equals(name)) {
            meta = comfyQuantByModule.get(name);
        }
        if (meta == null) {
            meta = fileLevelQuantMeta.get(prefix);
        }
        if (meta == null && !prefix.equals(name)) {
            meta = fileLevelQuantMeta.get(name);
        }

        final String rawFmt = meta != null ? meta.format.trim().toLowerCase(Locale.ROOT) : "";
        if (!rawFmt.isEmpty() && !SUPPORTED_INT8_FORMATS.contains(rawFmt)) {
            throw new UnsupportedInt8FormatException(
                "지원되지 않는 INT8 양자화 포맷입니다: format='" + meta.format + "' (tensor='" + name + "'). "
                    + "w6a8_int8·convrot_w4a4·asym_w4a8_int8 등 패킹/서브바이트 포맷은 모바일 Q4_0 변환을 지원하지 않습니다."
            );
        }

        final boolean convrot = meta != null && meta.convrot;
        final int convrotGroupSize = convrot
            ? (meta.convrotGroupSize > 0 ? meta.convrotGroupSize : 256)
            : 0;
        final int blockSizeHint = meta != null ? meta.blockSize : 0;

        if (convrot) {
            if ("int8_blockwise".equals(rawFmt)) {
                throw new UnsupportedInt8FormatException(
                    "ConvRot + int8_blockwise 조합은 지원되지 않습니다: " + name
                );
            }
            if (!isValidConvrotGroupSize(convrotGroupSize)) {
                throw new UnsupportedInt8FormatException(
                    "지원되지 않는 ConvRot 그룹 크기입니다 (convrot_groupsize=" + convrotGroupSize
                        + ", 허용값: 1, 4, 16, 64, 256): " + name
                );
            }
            if (weight.shape.length < 2 || weight.shape.length > 3) {
                throw new UnsupportedInt8FormatException(
                    "ConvRot INT8 텐서는 2D/3D 가중치만 지원합니다 (rank=" + weight.shape.length + "): " + name
                );
            }
            long k = weight.shape[weight.shape.length - 1];
            if (k <= 0L || (k % convrotGroupSize) != 0L) {
                throw new UnsupportedInt8FormatException(
                    "ConvRot 입력 차원 K(" + k + ")가 convrot_groupsize(" + convrotGroupSize + ")의 배수가 아닙니다: " + name
                );
            }
        }

        // 4. Find companion scale tensor
        TensorInfo scale = findScaleTensor(name, prefix, tensors);
        if (scale == null) {
            throw new UnsupportedInt8FormatException(
                "INT8 텐서에 대응하는 스케일 텐서(weight_scale / scale_weight / weight_scale_inv)가 누락되었습니다: " + name
            );
        }
        if (!isSupportedScaleDtype(scale.dtype)) {
            throw new UnsupportedInt8FormatException(
                "지원되지 않는 INT8 스케일 dtype입니다 (" + scale.name + ": " + scale.dtype + ", 지원: F32/F16/BF16/F64)"
            );
        }
        long expectedScaleBytes = scale.elements * dtypeElementBytes(scale.dtype);
        if (expectedScaleBytes != scale.byteLength) {
            throw new UnsupportedInt8FormatException(
                "INT8 스케일 텐서 바이트 크기가 일치하지 않습니다: " + scale.name
                    + " (expected=" + expectedScaleBytes + ", actual=" + scale.byteLength + ")"
            );
        }
        if (scale.elements <= 0L || scale.elements > MAX_SCALE_ELEMENTS) {
            throw new UnsupportedInt8FormatException(
                "INT8 스케일 텐서 요소 수가 비정상입니다: " + scale.name + " (elements=" + scale.elements + ")"
            );
        }

        // 5. Resolve scale shape mapping strictly (never guess ambiguous layouts)
        return resolveScaleLayout(weight, scale, rawFmt, convrot, convrotGroupSize, blockSizeHint);
    }

    private static TensorInfo findScaleTensor(String weightName, String prefix, Map<String, TensorInfo> tensors) {
        String[] candidates;
        if (weightName.endsWith(".weight")) {
            candidates = new String[] {
                prefix + ".weight_scale",
                prefix + ".scale_weight",
                prefix + ".weight_scale_inv",
                prefix + ".scale",
                prefix + ".scales"
            };
        } else {
            candidates = new String[] {
                weightName + "_scale",
                weightName + ".weight_scale",
                weightName + ".scale_weight",
                weightName + ".weight_scale_inv",
                weightName + ".scale"
            };
        }
        for (String cand : candidates) {
            TensorInfo found = tensors.get(cand);
            if (found != null) {
                return found;
            }
        }
        return null;
    }

    private static Int8TensorPlan resolveScaleLayout(
        TensorInfo weight,
        TensorInfo scale,
        String rawFmt,
        boolean convrot,
        int convrotGroupSize,
        int blockSizeHint
    ) throws UnsupportedInt8FormatException {
        final long[] ws = weight.shape;
        final long[] ss = scale.shape;
        final int wRank = ws.length;
        final int sRank = ss.length;
        final boolean explicitBlockwise = "int8_blockwise".equals(rawFmt);

        // Case 1: Scalar scale ([], [1], [1,1], [1,1,1,1], ...)
        if (scale.elements == 1L) {
            if (explicitBlockwise && blockSizeHint > 0) {
                if (wRank != 2 || ceilDiv(ws[0], blockSizeHint) != 1L || ceilDiv(ws[1], blockSizeHint) != 1L) {
                    throw new UnsupportedInt8FormatException(
                        "int8_blockwise(block_size=" + blockSizeHint + ") 텐서 '" + weight.name
                            + "'의 스케일이 스칼라(1개)로 shape " + formatShape(ws) + "와 일치하지 않습니다."
                    );
                }
            }
            long k = wRank >= 2 ? ws[wRank - 1] : weight.elements;
            String label = convrot
                ? ("int8_convrot_h" + convrotGroupSize)
                : (explicitBlockwise ? "int8_blockwise" : "int8_tensorwise");
            return new Int8TensorPlan(
                weight, scale, ScaleMode.SCALAR, label, convrot, convrotGroupSize,
                1L, weight.elements, k, 0, 0, 0
            );
        }

        // Case 2: 3D MoE bank [E, N, K] per-expert or per-expert-row
        if (wRank == 3 && !explicitBlockwise) {
            long e = ws[0];
            long n = ws[1];
            long k = ws[2];
            if (isLeadingShapeWithTrailingOnes(ss, e)) {
                String label = convrot ? ("int8_convrot_h" + convrotGroupSize) : "int8_per_channel";
                return new Int8TensorPlan(
                    weight, scale, ScaleMode.PER_ROW, label, convrot, convrotGroupSize,
                    e, n * k, k, 0, 0, 0
                );
            }
            if (isTwoDimWithTrailingOnes(ss, e, n)) {
                String label = convrot ? ("int8_convrot_h" + convrotGroupSize) : "int8_rowwise";
                return new Int8TensorPlan(
                    weight, scale, ScaleMode.PER_ROW, label, convrot, convrotGroupSize,
                    e * n, k, k, 0, 0, 0
                );
            }
        }

        // Case 3: Per-row / per-channel along axis 0: [N], [N, 1], [N, 1, ..., 1]
        if (wRank >= 1 && !explicitBlockwise) {
            long n = ws[0];
            if (n > 0L && isLeadingShapeWithTrailingOnes(ss, n) && (sRank == 1 || sRank == 2 || sRank == wRank)) {
                long inner = weight.elements / n;
                long k = wRank >= 2 ? ws[wRank - 1] : inner;
                String label = convrot
                    ? ("int8_convrot_h" + convrotGroupSize)
                    : (wRank == 2 ? "int8_rowwise" : "int8_per_channel");
                return new Int8TensorPlan(
                    weight, scale, ScaleMode.PER_ROW, label, convrot, convrotGroupSize,
                    n, inner, k, 0, 0, 0
                );
            }
        }

        // Case 4: 2D weight [N, K] per-column [1, K] (non-convrot, non-blockwise)
        if (wRank == 2 && !convrot && !explicitBlockwise && sRank == 2 && ss[0] == 1L && ss[1] == ws[1]) {
            return new Int8TensorPlan(
                weight, scale, ScaleMode.PER_COL, "int8_per_column", false, 0,
                ws[0], ws[1], ws[1], 0, 0, 0
            );
        }

        // Case 5: 2D Blockwise / 1D Row-Groupwise (non-convrot)
        if (wRank == 2 && !convrot) {
            long n = ws[0];
            long k = ws[1];
            if (n > 0L && k > 0L) {
                if (sRank == 2 && ss[0] > 0L && ss[1] > 0L) {
                    long s0 = ss[0];
                    long s1 = ss[1];
                    if (blockSizeHint > 0) {
                        if (s0 == ceilDiv(n, blockSizeHint) && s1 == ceilDiv(k, blockSizeHint)) {
                            return new Int8TensorPlan(
                                weight, scale, ScaleMode.BLOCKWISE_2D, "int8_blockwise", false, 0,
                                n, k, k, blockSizeHint, blockSizeHint, (int) s1
                            );
                        }
                        if (s0 == n && s1 == ceilDiv(k, blockSizeHint)) {
                            return new Int8TensorPlan(
                                weight, scale, ScaleMode.BLOCKWISE_2D, "int8_blockwise", false, 0,
                                n, k, k, 1, blockSizeHint, (int) s1
                            );
                        }
                        if (s0 == ceilDiv(n, blockSizeHint) && s1 == k) {
                            return new Int8TensorPlan(
                                weight, scale, ScaleMode.BLOCKWISE_2D, "int8_blockwise", false, 0,
                                n, k, k, blockSizeHint, 1, (int) s1
                            );
                        }
                        throw new UnsupportedInt8FormatException(
                            "int8_blockwise(block_size=" + blockSizeHint + ") 스케일 shape 불일치: weight="
                                + weight.name + formatShape(ws) + ", scale=" + scale.name + formatShape(ss)
                        );
                    } else if (n % s0 == 0L && k % s1 == 0L) {
                        long br = n / s0;
                        long bc = k / s1;
                        boolean validBlock =
                            (br == 1L && bc > 1L) // 1D row-groupwise [N, K/G]
                                || (br > 1L && bc == br) // 2D square tile [N/bs, K/bs]
                                || (explicitBlockwise && br >= 1L && bc >= 1L);
                        if (validBlock && br <= Integer.MAX_VALUE && bc <= Integer.MAX_VALUE && s1 <= Integer.MAX_VALUE) {
                            return new Int8TensorPlan(
                                weight, scale, ScaleMode.BLOCKWISE_2D, "int8_blockwise", false, 0,
                                n, k, k, (int) br, (int) bc, (int) s1
                            );
                        }
                    }
                } else if (explicitBlockwise && blockSizeHint > 0 && sRank == 1) {
                    long g0 = ceilDiv(n, blockSizeHint);
                    long g1 = ceilDiv(k, blockSizeHint);
                    if (scale.elements == g0 * g1 && g1 <= Integer.MAX_VALUE) {
                        return new Int8TensorPlan(
                            weight, scale, ScaleMode.BLOCKWISE_2D, "int8_blockwise", false, 0,
                            n, k, k, blockSizeHint, blockSizeHint, (int) g1
                        );
                    }
                    if (scale.elements == n * g1 && g1 <= Integer.MAX_VALUE) {
                        return new Int8TensorPlan(
                            weight, scale, ScaleMode.BLOCKWISE_2D, "int8_blockwise", false, 0,
                            n, k, k, 1, blockSizeHint, (int) g1
                        );
                    }
                }
            }
        }

        throw new UnsupportedInt8FormatException(
            "지원되지 않는 INT8 스케일 shape 조합입니다: weight=" + weight.name + formatShape(ws)
                + ", scale=" + scale.name + formatShape(ss)
                + (rawFmt.isEmpty() ? "" : ", format=" + rawFmt)
                + (convrot ? ", convrot=true" : "")
        );
    }

    private static boolean isLeadingShapeWithTrailingOnes(long[] shape, long dim0) {
        if (shape.length == 0 || shape[0] != dim0) return false;
        for (int i = 1; i < shape.length; i++) {
            if (shape[i] != 1L) return false;
        }
        return true;
    }

    private static boolean isTwoDimWithTrailingOnes(long[] shape, long dim0, long dim1) {
        if (shape.length < 2 || shape[0] != dim0 || shape[1] != dim1) return false;
        for (int i = 2; i < shape.length; i++) {
            if (shape[i] != 1L) return false;
        }
        return true;
    }

    private static long ceilDiv(long a, long b) {
        return (a + b - 1L) / b;
    }

    private static String formatShape(long[] shape) {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < shape.length; i++) {
            if (i > 0) sb.append(", ");
            sb.append(shape[i]);
        }
        sb.append(']');
        return sb.toString();
    }

    private static float[] readScaleTensorAsFloat(RandomAccessFile raf, long dataStart, TensorInfo scale) throws IOException {
        int count = (int) scale.elements;
        int elemBytes = dtypeElementBytes(scale.dtype);
        byte[] raw = new byte[count * elemBytes];
        raf.seek(dataStart + scale.begin);
        raf.readFully(raw);

        float[] out = new float[count];
        switch (scale.dtype) {
            case "F32":
                for (int i = 0; i < count; i++) {
                    int bits = readLittleEndianInt(raw, i * 4);
                    float v = Float.intBitsToFloat(bits);
                    checkFiniteScale(scale.name, i, v);
                    out[i] = v;
                }
                break;
            case "BF16":
                for (int i = 0; i < count; i++) {
                    int h = (raw[i * 2] & 0xFF) | ((raw[i * 2 + 1] & 0xFF) << 8);
                    float v = bf16ToFloat(h);
                    checkFiniteScale(scale.name, i, v);
                    out[i] = v;
                }
                break;
            case "F16":
                for (int i = 0; i < count; i++) {
                    int h = (raw[i * 2] & 0xFF) | ((raw[i * 2 + 1] & 0xFF) << 8);
                    float v = f16ToFloat(h);
                    checkFiniteScale(scale.name, i, v);
                    out[i] = v;
                }
                break;
            case "F64":
                for (int i = 0; i < count; i++) {
                    long bits = readLittleEndianLong(raw, i * 8);
                    float v = (float) Double.longBitsToDouble(bits);
                    checkFiniteScale(scale.name, i, v);
                    out[i] = v;
                }
                break;
            default:
                throw new UnsupportedInt8FormatException("지원되지 않는 스케일 dtype: " + scale.dtype);
        }
        return out;
    }

    private static void checkFiniteScale(String scaleName, int index, float v) throws UnsupportedInt8FormatException {
        if (!Float.isFinite(v)) {
            throw new UnsupportedInt8FormatException(
                "INT8 스케일 텐서에 비정상(NaN/Inf) 값이 포함되어 있습니다: " + scaleName + "[" + index + "]=" + v
            );
        }
    }

    private static void streamCopyExact(
        RandomAccessFile raf,
        long srcOffset,
        long totalBytes,
        OutputStream out,
        byte[] buf
    ) throws IOException {
        if (totalBytes == 0L) return;
        raf.seek(srcOffset);
        long remaining = totalBytes;
        while (remaining > 0L) {
            checkInterrupted();
            int toRead = (int) Math.min(buf.length, remaining);
            int read = raf.read(buf, 0, toRead);
            if (read <= 0) {
                throw new EOFException("Safetensors 텐서 스트리밍 복사 중 예기치 않은 EOF 발생");
            }
            out.write(buf, 0, read);
            remaining -= read;
        }
    }

    private static void streamDequantizeInt8Tensor(
        RandomAccessFile raf,
        long dataStart,
        Int8TensorPlan plan,
        float[] scales,
        OutputStream out,
        byte[] i8Buf,
        byte[] bf16Buf,
        float[] convrotBuf
    ) throws IOException {
        final long totalElems = plan.weight.elements;
        if (totalElems == 0L) return;

        raf.seek(dataStart + plan.weight.begin);

        if (plan.convrot) {
            streamDequantizeConvrot(raf, plan, scales, out, i8Buf, bf16Buf, convrotBuf);
            return;
        }

        switch (plan.scaleMode) {
            case SCALAR: {
                final float s = scales[0];
                long remaining = totalElems;
                while (remaining > 0L) {
                    checkInterrupted();
                    int n = (int) Math.min(i8Buf.length, remaining);
                    raf.readFully(i8Buf, 0, n);
                    for (int i = 0; i < n; i++) {
                        int bf = floatToBf16Bits(i8Buf[i] * s);
                        int p = i << 1;
                        bf16Buf[p] = (byte) (bf & 0xFF);
                        bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                    }
                    out.write(bf16Buf, 0, n << 1);
                    remaining -= n;
                }
                break;
            }
            case PER_ROW: {
                final long outerCount = plan.outerCount;
                final long rowWidth = plan.rowWidth;
                for (long row = 0L; row < outerCount; row++) {
                    if ((row & 255L) == 0L) checkInterrupted();
                    final float s = scales[(int) row];
                    long rem = rowWidth;
                    while (rem > 0L) {
                        int n = (int) Math.min(i8Buf.length, rem);
                        raf.readFully(i8Buf, 0, n);
                        for (int i = 0; i < n; i++) {
                            int bf = floatToBf16Bits(i8Buf[i] * s);
                            int p = i << 1;
                            bf16Buf[p] = (byte) (bf & 0xFF);
                            bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                        }
                        out.write(bf16Buf, 0, n << 1);
                        rem -= n;
                    }
                }
                break;
            }
            case PER_COL: {
                final long rows = plan.outerCount;
                final long cols = plan.cols;
                for (long row = 0L; row < rows; row++) {
                    if ((row & 255L) == 0L) checkInterrupted();
                    long col = 0L;
                    while (col < cols) {
                        int n = (int) Math.min(i8Buf.length, cols - col);
                        raf.readFully(i8Buf, 0, n);
                        int colBase = (int) col;
                        for (int i = 0; i < n; i++) {
                            int bf = floatToBf16Bits(i8Buf[i] * scales[colBase + i]);
                            int p = i << 1;
                            bf16Buf[p] = (byte) (bf & 0xFF);
                            bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                        }
                        out.write(bf16Buf, 0, n << 1);
                        col += n;
                    }
                }
                break;
            }
            case BLOCKWISE_2D: {
                final long rows = plan.outerCount;
                final long cols = plan.cols;
                final int br = plan.blockRows;
                final int bc = plan.blockCols;
                final int s1 = plan.scaleCols;
                for (long row = 0L; row < rows; row++) {
                    if ((row & 255L) == 0L) checkInterrupted();
                    final int scaleRowBase = (int) ((row / br) * s1);
                    long col = 0L;
                    while (col < cols) {
                        int n = (int) Math.min(i8Buf.length, cols - col);
                        raf.readFully(i8Buf, 0, n);
                        int idx = 0;
                        while (idx < n) {
                            long absCol = col + idx;
                            int blkCol = (int) (absCol / bc);
                            int offsetInBlk = (int) (absCol % bc);
                            int run = Math.min(n - idx, bc - offsetInBlk);
                            float s = scales[scaleRowBase + blkCol];
                            int end = idx + run;
                            for (int i = idx; i < end; i++) {
                                int bf = floatToBf16Bits(i8Buf[i] * s);
                                int p = i << 1;
                                bf16Buf[p] = (byte) (bf & 0xFF);
                                bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                            }
                            idx = end;
                        }
                        out.write(bf16Buf, 0, n << 1);
                        col += n;
                    }
                }
                break;
            }
        }
    }

    /**
     * Streams INT8 ConvRot dequantization + exact regular-Hadamard inverse rotation (H4 Kronecker power).
     * Because the normalized regular Hadamard matrix R is symmetric and orthogonal (R^T = R, R^2 = I),
     * applying sd_ggml_rotate_convrot once to W_rot = W * R restores W = W_rot * R.
     */
    private static void streamDequantizeConvrot(
        RandomAccessFile raf,
        Int8TensorPlan plan,
        float[] scales,
        OutputStream out,
        byte[] i8Buf,
        byte[] bf16Buf,
        float[] groupBuf
    ) throws IOException {
        final int group = plan.convrotGroupSize;
        final long k = plan.cols;
        final long totalRows = plan.weight.elements / k;
        final int maxChunkElems = (i8Buf.length / group) * group;

        for (long row = 0L; row < totalRows; row++) {
            if ((row & 127L) == 0L) checkInterrupted();
            final float s;
            if (plan.scaleMode == ScaleMode.SCALAR) {
                s = scales[0];
            } else {
                int scaleIdx = (int) ((row * k) / plan.rowWidth);
                s = scales[scaleIdx];
            }

            long col = 0L;
            while (col < k) {
                int n = (int) Math.min(maxChunkElems, k - col);
                raf.readFully(i8Buf, 0, n);
                if (group <= 1) {
                    for (int i = 0; i < n; i++) {
                        int bf = floatToBf16Bits(i8Buf[i] * s);
                        int p = i << 1;
                        bf16Buf[p] = (byte) (bf & 0xFF);
                        bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                    }
                } else {
                    for (int base = 0; base < n; base += group) {
                        for (int g = 0; g < group; g++) {
                            groupBuf[g] = i8Buf[base + g] * s;
                        }
                        rotateConvrotInPlace(groupBuf, group);
                        for (int g = 0; g < group; g++) {
                            int bf = floatToBf16Bits(groupBuf[g]);
                            int p = (base + g) << 1;
                            bf16Buf[p] = (byte) (bf & 0xFF);
                            bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                        }
                    }
                }
                out.write(bf16Buf, 0, n << 1);
                col += n;
            }
        }
    }

    /**
     * Exact Java equivalent of stable-diffusion.cpp's sd_ggml_rotate_convrot for a single
     * contiguous group of length group in {1, 4, 16, 64, 256}.
     * Self-inverse because H4 is symmetric orthogonal: H4 * H4 = I.
     */
    static void rotateConvrotInPlace(float[] values, int group) {
        if (group <= 1) {
            return;
        }
        final float scale = 1.0f / (float) Math.sqrt((double) group);
        for (int i = 0; i < group; i++) {
            values[i] *= scale;
        }
        for (int stride = 1; stride < group; stride *= 4) {
            int step = stride * 4;
            for (int base = 0; base < group; base += step) {
                for (int j = 0; j < stride; j++) {
                    int i0 = base + j;
                    int i1 = i0 + stride;
                    int i2 = i1 + stride;
                    int i3 = i2 + stride;
                    float a = values[i0];
                    float b = values[i1];
                    float c = values[i2];
                    float d = values[i3];
                    values[i0] = a + b + c - d;
                    values[i1] = a + b - c + d;
                    values[i2] = a - b + c + d;
                    values[i3] = -a + b + c + d;
                }
            }
        }
    }

    /**
     * IEEE-754 Round-to-Nearest-Even float32 -> bfloat16 conversion (returns unsigned 16-bit pattern).
     */
    static int floatToBf16Bits(float value) {
        int bits = Float.floatToRawIntBits(value);
        if ((bits & 0x7FFFFFFF) > 0x7F800000) {
            return ((bits >>> 16) | 0x0040) & 0xFFFF;
        }
        int lsb = (bits >>> 16) & 1;
        int roundingBias = 0x7FFF + lsb;
        return ((bits + roundingBias) >>> 16) & 0xFFFF;
    }

    static float bf16ToFloat(int bf16Unsigned) {
        return Float.intBitsToFloat((bf16Unsigned & 0xFFFF) << 16);
    }

    static float f16ToFloat(int halfUnsigned) {
        int h = halfUnsigned & 0xFFFF;
        int sign = (h & 0x8000) << 16;
        int exp = (h >>> 10) & 0x1F;
        int mant = h & 0x03FF;
        if (exp == 0) {
            if (mant == 0) {
                return Float.intBitsToFloat(sign);
            }
            // Subnormal half -> normalized float32
            int shift = 0;
            while ((mant & 0x0400) == 0) {
                mant <<= 1;
                shift++;
            }
            mant &= 0x03FF;
            int fExp = (127 - 15 - shift) << 23;
            return Float.intBitsToFloat(sign | fExp | (mant << 13));
        }
        if (exp == 31) {
            int fMant = mant == 0 ? 0 : ((mant << 13) | 0x00400000);
            return Float.intBitsToFloat(sign | 0x7F800000 | fMant);
        }
        int fExp = (exp + (127 - 15)) << 23;
        return Float.intBitsToFloat(sign | fExp | (mant << 13));
    }

    private static boolean isSupportedScaleDtype(String dtype) {
        return "F32".equals(dtype) || "F16".equals(dtype) || "BF16".equals(dtype) || "F64".equals(dtype);
    }

    static int dtypeElementBytes(String dtype) {
        if (dtype == null) return 1;
        switch (dtype) {
            case "F64":
            case "I64":
            case "U64":
                return 8;
            case "F32":
            case "I32":
            case "U32":
                return 4;
            case "F16":
            case "BF16":
            case "I16":
            case "U16":
                return 2;
            case "BOOL":
            case "U8":
            case "I8":
            case "F8_E4M3":
            case "F8_E5M2":
            default:
                return 1;
        }
    }

    private static TensorInfo parseTensorEntry(String name, Object rawValue, long dataSize) throws IOException {
        if (!(rawValue instanceof Map<?, ?>)) {
            throw new IOException("잘못된 Safetensors 텐서 헤더 항목: " + name);
        }
        Map<?, ?> obj = (Map<?, ?>) rawValue;
        Object dtypeObj = obj.get("dtype");
        Object shapeObj = obj.get("shape");
        Object offsetsObj = obj.get("data_offsets");
        if (!(dtypeObj instanceof String) || !(shapeObj instanceof List<?>) || !(offsetsObj instanceof List<?>)) {
            throw new IOException("Safetensors 텐서 메타데이터 누락: " + name);
        }
        String dtype = (String) dtypeObj;
        List<?> shapeList = (List<?>) shapeObj;
        List<?> offsetList = (List<?>) offsetsObj;
        if (offsetList.size() != 2) {
            throw new IOException("Safetensors data_offsets 형식 오류: " + name);
        }
        long begin = asNonNegativeLong(offsetList.get(0), name + ".data_offsets[0]");
        long end = asNonNegativeLong(offsetList.get(1), name + ".data_offsets[1]");
        if (begin > end || end > dataSize) {
            throw new IOException("Safetensors data_offsets 범위 초과: " + name + " [" + begin + ", " + end + "] / " + dataSize);
        }

        long[] shape = new long[shapeList.size()];
        long elements = 1L;
        for (int i = 0; i < shapeList.size(); i++) {
            long d = asNonNegativeLong(shapeList.get(i), name + ".shape[" + i + "]");
            shape[i] = d;
            if (d == 0L) {
                elements = 0L;
            } else if (elements > 0L) {
                if (d > Long.MAX_VALUE / elements) {
                    throw new IOException("Safetensors 텐서 차원 곱 오버플로우: " + name);
                }
                elements *= d;
            }
        }
        return new TensorInfo(name, dtype, shape, elements, begin, end);
    }

    private static long asNonNegativeLong(Object value, String fieldName) throws IOException {
        if (value instanceof Long) {
            long v = (Long) value;
            if (v >= 0L) return v;
        } else if (value instanceof Integer) {
            int v = (Integer) value;
            if (v >= 0) return v;
        }
        throw new IOException("Safetensors 정수 필드 오류: " + fieldName + "=" + value);
    }

    private static ComfyQuantMeta parseComfyQuantJson(String tensorName, String jsonText) throws UnsupportedInt8FormatException {
        Object parsed;
        try {
            parsed = JsonCodec.parse(jsonText);
        } catch (IllegalArgumentException ex) {
            throw new UnsupportedInt8FormatException("comfy_quant JSON 파싱 실패 (" + tensorName + "): " + ex.getMessage());
        }
        if (!(parsed instanceof Map<?, ?>)) {
            throw new UnsupportedInt8FormatException("comfy_quant JSON 루트가 객체가 아닙니다: " + tensorName);
        }
        return extractComfyQuantMeta((Map<?, ?>) parsed);
    }

    private static void parseFileQuantizationMetadata(String jsonText, Map<String, ComfyQuantMeta> out) {
        try {
            Object parsed = JsonCodec.parse(jsonText);
            if (!(parsed instanceof Map<?, ?>)) return;
            Object layersObj = ((Map<?, ?>) parsed).get("layers");
            if (!(layersObj instanceof Map<?, ?>)) return;
            for (Map.Entry<?, ?> entry : ((Map<?, ?>) layersObj).entrySet()) {
                if (entry.getKey() instanceof String && entry.getValue() instanceof Map<?, ?>) {
                    out.put((String) entry.getKey(), extractComfyQuantMeta((Map<?, ?>) entry.getValue()));
                }
            }
        } catch (IllegalArgumentException ignored) {
            // Ignore malformed optional _quantization_metadata if per-module comfy_quant is used
        }
    }

    private static ComfyQuantMeta extractComfyQuantMeta(Map<?, ?> root) {
        Map<?, ?> params = root.get("params") instanceof Map<?, ?> ? (Map<?, ?>) root.get("params") : null;
        String format = readStringProp(root, params, "format", "");
        boolean convrot = readBoolProp(root, params, "convrot", false);
        int convrotGroupSize = readIntProp(root, params, "convrot_groupsize", 0);
        if (convrotGroupSize <= 0) {
            convrotGroupSize = readIntProp(root, params, "convrot_group_size", 0);
        }
        int blockSize = readIntProp(root, params, "block_size", 0);
        if (blockSize <= 0) {
            blockSize = readIntProp(root, params, "group_size", 0);
        }
        return new ComfyQuantMeta(format, convrot, convrotGroupSize, blockSize);
    }

    private static String readStringProp(Map<?, ?> primary, Map<?, ?> fallback, String key, String defVal) {
        Object v = primary.get(key);
        if (v instanceof String) return (String) v;
        if (fallback != null) {
            v = fallback.get(key);
            if (v instanceof String) return (String) v;
        }
        return defVal;
    }

    private static boolean readBoolProp(Map<?, ?> primary, Map<?, ?> fallback, String key, boolean defVal) {
        Object v = primary.get(key);
        if (v instanceof Boolean) return (Boolean) v;
        if (fallback != null) {
            v = fallback.get(key);
            if (v instanceof Boolean) return (Boolean) v;
        }
        return defVal;
    }

    private static int readIntProp(Map<?, ?> primary, Map<?, ?> fallback, String key, int defVal) {
        Object v = primary.get(key);
        if (v instanceof Number) return ((Number) v).intValue();
        if (fallback != null) {
            v = fallback.get(key);
            if (v instanceof Number) return ((Number) v).intValue();
        }
        return defVal;
    }

    private static byte[] buildPaddedSafetensorsHeader(
        Map<String, String> preservedMeta,
        List<OutputTensorPlan> tensors
    ) {
        StringBuilder sb = new StringBuilder(Math.max(256, tensors.size() * 96));
        sb.append('{');
        boolean firstEntry = true;
        if (preservedMeta != null && !preservedMeta.isEmpty()) {
            sb.append("\"__metadata__\":{");
            boolean firstMeta = true;
            for (Map.Entry<String, String> me : preservedMeta.entrySet()) {
                if (!firstMeta) sb.append(',');
                firstMeta = false;
                JsonCodec.appendEscapedString(sb, me.getKey());
                sb.append(':');
                JsonCodec.appendEscapedString(sb, me.getValue());
            }
            sb.append('}');
            firstEntry = false;
        }
        for (OutputTensorPlan tp : tensors) {
            if (!firstEntry) sb.append(',');
            firstEntry = false;
            JsonCodec.appendEscapedString(sb, tp.name);
            sb.append(":{\"dtype\":");
            JsonCodec.appendEscapedString(sb, tp.outputDtype);
            sb.append(",\"shape\":[");
            for (int i = 0; i < tp.shape.length; i++) {
                if (i > 0) sb.append(',');
                sb.append(tp.shape[i]);
            }
            sb.append("],\"data_offsets\":[");
            sb.append(tp.outputOffset);
            sb.append(',');
            sb.append(tp.outputOffset + tp.outputByteLength);
            sb.append("]}");
        }
        sb.append('}');

        byte[] raw = sb.toString().getBytes(StandardCharsets.UTF_8);
        int rem = (8 + raw.length) & 7;
        if (rem == 0) {
            return raw;
        }
        int pad = 8 - rem;
        byte[] padded = new byte[raw.length + pad];
        System.arraycopy(raw, 0, padded, 0, raw.length);
        for (int i = raw.length; i < padded.length; i++) {
            padded[i] = (byte) ' ';
        }
        return padded;
    }

    static long readLittleEndianLong(byte[] b, int off) {
        return ((long) (b[off] & 0xFF))
            | (((long) (b[off + 1] & 0xFF)) << 8)
            | (((long) (b[off + 2] & 0xFF)) << 16)
            | (((long) (b[off + 3] & 0xFF)) << 24)
            | (((long) (b[off + 4] & 0xFF)) << 32)
            | (((long) (b[off + 5] & 0xFF)) << 40)
            | (((long) (b[off + 6] & 0xFF)) << 48)
            | (((long) (b[off + 7] & 0xFF)) << 56);
    }

    static int readLittleEndianInt(byte[] b, int off) {
        return (b[off] & 0xFF)
            | ((b[off + 1] & 0xFF) << 8)
            | ((b[off + 2] & 0xFF) << 16)
            | ((b[off + 3] & 0xFF) << 24);
    }

    static void writeLittleEndianLong(byte[] b, int off, long v) {
        b[off] = (byte) (v & 0xFFL);
        b[off + 1] = (byte) ((v >>> 8) & 0xFFL);
        b[off + 2] = (byte) ((v >>> 16) & 0xFFL);
        b[off + 3] = (byte) ((v >>> 24) & 0xFFL);
        b[off + 4] = (byte) ((v >>> 32) & 0xFFL);
        b[off + 5] = (byte) ((v >>> 40) & 0xFFL);
        b[off + 6] = (byte) ((v >>> 48) & 0xFFL);
        b[off + 7] = (byte) ((v >>> 56) & 0xFFL);
    }

    /**
     * Minimal self-contained RFC-8259 JSON parser and string escaper (zero Android / org.json dependency).
     */
    static final class JsonCodec {
        private final String src;
        private final int len;
        private int pos;

        private JsonCodec(String src) {
            this.src = src;
            this.len = src.length();
            this.pos = 0;
        }

        static Object parse(String text) {
            if (text == null) {
                throw new IllegalArgumentException("null JSON");
            }
            JsonCodec p = new JsonCodec(text);
            p.skipWhitespace();
            Object v = p.parseValue(0);
            p.skipWhitespace();
            if (p.pos != p.len) {
                throw new IllegalArgumentException("Unexpected trailing char at " + p.pos);
            }
            return v;
        }

        private Object parseValue(int depth) {
            if (depth > 64) {
                throw new IllegalArgumentException("JSON nesting too deep");
            }
            skipWhitespace();
            if (pos >= len) {
                throw new IllegalArgumentException("Unexpected end of JSON");
            }
            char c = src.charAt(pos);
            switch (c) {
                case '{':
                    return parseObject(depth + 1);
                case '[':
                    return parseArray(depth + 1);
                case '"':
                    return parseString();
                case 't':
                    expectLiteral("true");
                    return Boolean.TRUE;
                case 'f':
                    expectLiteral("false");
                    return Boolean.FALSE;
                case 'n':
                    expectLiteral("null");
                    return null;
                default:
                    if (c == '-' || (c >= '0' && c <= '9')) {
                        return parseNumber();
                    }
                    throw new IllegalArgumentException("Unexpected char '" + c + "' at " + pos);
            }
        }

        private Map<String, Object> parseObject(int depth) {
            pos++; // '{'
            Map<String, Object> map = new LinkedHashMap<>();
            skipWhitespace();
            if (pos < len && src.charAt(pos) == '}') {
                pos++;
                return map;
            }
            while (true) {
                skipWhitespace();
                if (pos >= len || src.charAt(pos) != '"') {
                    throw new IllegalArgumentException("Expected object key string at " + pos);
                }
                String key = parseString();
                skipWhitespace();
                if (pos >= len || src.charAt(pos) != ':') {
                    throw new IllegalArgumentException("Expected ':' at " + pos);
                }
                pos++;
                Object val = parseValue(depth);
                map.put(key, val);
                skipWhitespace();
                if (pos >= len) {
                    throw new IllegalArgumentException("Unterminated JSON object");
                }
                char sep = src.charAt(pos++);
                if (sep == '}') {
                    return map;
                }
                if (sep != ',') {
                    throw new IllegalArgumentException("Expected ',' or '}' at " + (pos - 1));
                }
            }
        }

        private List<Object> parseArray(int depth) {
            pos++; // '['
            List<Object> list = new ArrayList<>();
            skipWhitespace();
            if (pos < len && src.charAt(pos) == ']') {
                pos++;
                return list;
            }
            while (true) {
                list.add(parseValue(depth));
                skipWhitespace();
                if (pos >= len) {
                    throw new IllegalArgumentException("Unterminated JSON array");
                }
                char sep = src.charAt(pos++);
                if (sep == ']') {
                    return list;
                }
                if (sep != ',') {
                    throw new IllegalArgumentException("Expected ',' or ']' at " + (pos - 1));
                }
            }
        }

        private String parseString() {
            pos++; // opening '"'
            int start = pos;
            while (pos < len) {
                char c = src.charAt(pos);
                if (c == '"') {
                    String fast = src.substring(start, pos);
                    pos++;
                    return fast;
                }
                if (c == '\\') {
                    break;
                }
                if (c < 0x20) {
                    throw new IllegalArgumentException("Unescaped control char in JSON string at " + pos);
                }
                pos++;
            }
            StringBuilder sb = new StringBuilder();
            sb.append(src, start, pos);
            while (pos < len) {
                char c = src.charAt(pos++);
                if (c == '"') {
                    return sb.toString();
                }
                if (c == '\\') {
                    if (pos >= len) {
                        throw new IllegalArgumentException("Unterminated escape in JSON string");
                    }
                    char esc = src.charAt(pos++);
                    switch (esc) {
                        case '"': sb.append('"'); break;
                        case '\\': sb.append('\\'); break;
                        case '/': sb.append('/'); break;
                        case 'b': sb.append('\b'); break;
                        case 'f': sb.append('\f'); break;
                        case 'n': sb.append('\n'); break;
                        case 'r': sb.append('\r'); break;
                        case 't': sb.append('\t'); break;
                        case 'u':
                            if (pos + 4 > len) {
                                throw new IllegalArgumentException("Truncated \\u escape at " + pos);
                            }
                            int code = Integer.parseInt(src.substring(pos, pos + 4), 16);
                            sb.append((char) code);
                            pos += 4;
                            break;
                        default:
                            throw new IllegalArgumentException("Invalid escape \\" + esc + " at " + (pos - 1));
                    }
                } else {
                    if (c < 0x20) {
                        throw new IllegalArgumentException("Unescaped control char in JSON string at " + (pos - 1));
                    }
                    sb.append(c);
                }
            }
            throw new IllegalArgumentException("Unterminated JSON string");
        }

        private Number parseNumber() {
            int start = pos;
            if (src.charAt(pos) == '-') pos++;
            if (pos >= len) throw new IllegalArgumentException("Invalid JSON number at " + start);
            if (src.charAt(pos) == '0') {
                pos++;
            } else if (src.charAt(pos) >= '1' && src.charAt(pos) <= '9') {
                while (pos < len && src.charAt(pos) >= '0' && src.charAt(pos) <= '9') pos++;
            } else {
                throw new IllegalArgumentException("Invalid JSON number at " + start);
            }
            boolean isFloat = false;
            if (pos < len && src.charAt(pos) == '.') {
                isFloat = true;
                pos++;
                int fracStart = pos;
                while (pos < len && src.charAt(pos) >= '0' && src.charAt(pos) <= '9') pos++;
                if (pos == fracStart) throw new IllegalArgumentException("Invalid JSON fraction at " + start);
            }
            if (pos < len && (src.charAt(pos) == 'e' || src.charAt(pos) == 'E')) {
                isFloat = true;
                pos++;
                if (pos < len && (src.charAt(pos) == '+' || src.charAt(pos) == '-')) pos++;
                int expStart = pos;
                while (pos < len && src.charAt(pos) >= '0' && src.charAt(pos) <= '9') pos++;
                if (pos == expStart) throw new IllegalArgumentException("Invalid JSON exponent at " + start);
            }
            String token = src.substring(start, pos);
            if (!isFloat) {
                try {
                    return Long.parseLong(token);
                } catch (NumberFormatException ignored) {
                    // Fall through to double
                }
            }
            return Double.parseDouble(token);
        }

        private void expectLiteral(String lit) {
            if (!src.startsWith(lit, pos)) {
                throw new IllegalArgumentException("Expected '" + lit + "' at " + pos);
            }
            pos += lit.length();
        }

        private void skipWhitespace() {
            while (pos < len) {
                char c = src.charAt(pos);
                if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
                    pos++;
                } else {
                    break;
                }
            }
        }

        static void appendEscapedString(StringBuilder sb, String s) {
            sb.append('"');
            for (int i = 0; i < s.length(); i++) {
                char c = s.charAt(i);
                switch (c) {
                    case '"': sb.append("\\\""); break;
                    case '\\': sb.append("\\\\"); break;
                    case '\b': sb.append("\\b"); break;
                    case '\f': sb.append("\\f"); break;
                    case '\n': sb.append("\\n"); break;
                    case '\r': sb.append("\\r"); break;
                    case '\t': sb.append("\\t"); break;
                    default:
                        if (c < 0x20) {
                            sb.append(String.format(Locale.US, "\\u%04x", (int) c));
                        } else {
                            sb.append(c);
                        }
                        break;
                }
            }
            sb.append('"');
        }
    }
}
