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
 * Low-memory unified streaming preprocessor that inspects Safetensors headers for
 * INT8 ("I8") and FP8 ("F8_E4M3" / "F8_E5M2") tensors and dequantizes scaled or unscaled
 * weights into a temporary BF16 Safetensors file before handing off to libsd_cli.so.
 *
 * Pure Java (no Android framework dependencies) so it can be unit-tested directly on JVM.
 */
final class SafetensorsDequantizer {
    static final long MAX_HEADER_BYTES = 128L * 1024L * 1024L;
    static final int MAX_COMFY_QUANT_BYTES = 64 * 1024;
    static final int MAX_SCALE_ELEMENTS = 64_000_000;
    static final int IO_CHUNK_BYTES = 1024 * 1024; // 1 MiB streaming buffer
    static final int DEQUANT_CHUNK_ELEMS = 512 * 1024; // 512 KiB source -> 1 MiB BF16

    private static final Set<String> SUPPORTED_INT8_FORMATS;
    private static final Set<String> SUPPORTED_FP8_FORMATS;
    private static final Set<String> FORBIDDEN_COMPANION_SUFFIXES;
    private static final float[] FP8_E4M3_LUT = new float[256];
    private static final float[] FP8_E5M2_LUT = new float[256];

    static {
        Set<String> i8Formats = new HashSet<>();
        i8Formats.add("int8");
        i8Formats.add("int8_tensorwise");
        i8Formats.add("int8_blockwise");
        i8Formats.add("int8_rowwise");
        i8Formats.add("int8_channelwise");
        i8Formats.add("int8_per_row");
        i8Formats.add("int8_per_channel");
        i8Formats.add("int8_per_tensor");
        SUPPORTED_INT8_FORMATS = Collections.unmodifiableSet(i8Formats);

        Set<String> fp8Formats = new HashSet<>();
        fp8Formats.add("fp8");
        fp8Formats.add("fp8_e4m3");
        fp8Formats.add("fp8_e4m3fn");
        fp8Formats.add("fp8_e5m2");
        fp8Formats.add("fp8_scaled");
        fp8Formats.add("scaled_fp8");
        fp8Formats.add("float8_e4m3fn");
        fp8Formats.add("float8_e4m3");
        fp8Formats.add("float8_e5m2");
        fp8Formats.add("fp8_tensorwise");
        fp8Formats.add("fp8_blockwise");
        fp8Formats.add("fp8_rowwise");
        fp8Formats.add("fp8_channelwise");
        fp8Formats.add("fp8_per_row");
        fp8Formats.add("fp8_per_channel");
        fp8Formats.add("fp8_per_tensor");
        fp8Formats.add("float8_e4m3fn_tensorwise");
        fp8Formats.add("float8_e4m3fn_blockwise");
        fp8Formats.add("float8_e4m3fn_rowwise");
        fp8Formats.add("float8_e4m3fn_channelwise");
        fp8Formats.add("float8_e5m2_tensorwise");
        fp8Formats.add("float8_e5m2_blockwise");
        fp8Formats.add("float8_e5m2_rowwise");
        fp8Formats.add("float8_e5m2_channelwise");
        SUPPORTED_FP8_FORMATS = Collections.unmodifiableSet(fp8Formats);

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

        // Precompute OCP FP8 E4M3FN (1 sign, 4 exp bias 7, 3 mantissa, no Inf, 0x7F/0xFF=NaN)
        for (int u = 0; u < 256; u++) {
            float sign = (u & 0x80) != 0 ? -1.0f : 1.0f;
            int exp = (u >>> 3) & 0x0F;
            int mant = u & 0x07;
            if (exp == 15 && mant == 7) {
                FP8_E4M3_LUT[u] = Float.NaN;
            } else if (exp == 0) {
                if (mant == 0) {
                    FP8_E4M3_LUT[u] = (u & 0x80) != 0 ? -0.0f : 0.0f;
                } else {
                    FP8_E4M3_LUT[u] = (float) (sign * (mant / 8.0d) * Math.pow(2.0d, -6));
                }
            } else {
                FP8_E4M3_LUT[u] = (float) (sign * (1.0d + (mant / 8.0d)) * Math.pow(2.0d, exp - 7));
            }
        }

        // Precompute IEEE FP8 E5M2 (1 sign, 5 exp bias 15, 2 mantissa, Inf/NaN at exp=31)
        for (int u = 0; u < 256; u++) {
            float sign = (u & 0x80) != 0 ? -1.0f : 1.0f;
            int exp = (u >>> 2) & 0x1F;
            int mant = u & 0x03;
            if (exp == 31) {
                FP8_E5M2_LUT[u] = mant == 0
                    ? ((u & 0x80) != 0 ? Float.NEGATIVE_INFINITY : Float.POSITIVE_INFINITY)
                    : Float.NaN;
            } else if (exp == 0) {
                if (mant == 0) {
                    FP8_E5M2_LUT[u] = (u & 0x80) != 0 ? -0.0f : 0.0f;
                } else {
                    FP8_E5M2_LUT[u] = (float) (sign * (mant / 4.0d) * Math.pow(2.0d, -14));
                }
            } else {
                FP8_E5M2_LUT[u] = (float) (sign * (1.0d + (mant / 4.0d)) * Math.pow(2.0d, exp - 15));
            }
        }
    }

    private SafetensorsDequantizer() {}

    static final class UnsupportedQuantFormatException extends IOException {
        private static final long serialVersionUID = 1L;

        UnsupportedQuantFormatException(String message) {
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
        NONE,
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

    static final class QuantTensorPlan {
        final String sourceDtype; // "I8" | "F8_E4M3" | "F8_E5M2"
        final TensorInfo weight;
        final TensorInfo scale; // null when scaleMode == NONE (unscaled FP8)
        final ScaleMode scaleMode;
        final String formatLabel;
        final boolean convrot;
        final int convrotGroupSize;
        final long outerCount;
        final long rowWidth;
        final long cols;
        final int blockRows;
        final int blockCols;
        final int scaleCols;

        QuantTensorPlan(
            String sourceDtype,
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
            this.sourceDtype = sourceDtype;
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
        final QuantTensorPlan quantPlan; // null if raw streaming copy
        long outputOffset;

        OutputTensorPlan(
            String name,
            String outputDtype,
            long[] shape,
            long outputByteLength,
            TensorInfo sourceTensor,
            QuantTensorPlan quantPlan
        ) {
            this.name = name;
            this.outputDtype = outputDtype;
            this.shape = shape;
            this.outputByteLength = outputByteLength;
            this.sourceTensor = sourceTensor;
            this.quantPlan = quantPlan;
        }
    }

    static final class InspectionResult {
        final boolean isSafetensors;
        final boolean hasInt8Tensors;
        final boolean hasFp8Tensors;
        final boolean hasDequantTensors;
        final long inputFileSize;
        final long inputDataStart;
        final int int8TensorCount;
        final int fp8TensorCount;
        final int dequantTensorCount;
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
            boolean hasFp8Tensors,
            long inputFileSize,
            long inputDataStart,
            int int8TensorCount,
            int fp8TensorCount,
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
            this.hasFp8Tensors = hasFp8Tensors;
            this.hasDequantTensors = hasInt8Tensors || hasFp8Tensors;
            this.inputFileSize = inputFileSize;
            this.inputDataStart = inputDataStart;
            this.int8TensorCount = int8TensorCount;
            this.fp8TensorCount = fp8TensorCount;
            this.dequantTensorCount = int8TensorCount + fp8TensorCount;
            this.copiedTensorCount = copiedTensorCount;
            this.droppedAuxTensorCount = droppedAuxTensorCount;
            this.detectedFormats = Collections.unmodifiableSet(detectedFormats);
            this.estimatedOutputFileSize = estimatedOutputFileSize;
            this.requiredDiskBytes = requiredDiskBytes;
            this.preservedMetadata = Collections.unmodifiableMap(preservedMetadata);
            this.outputTensors = Collections.unmodifiableList(outputTensors);
            this.paddedOutputHeaderBytes = paddedOutputHeaderBytes;
        }

        String formatFamilyTag() {
            if (hasInt8Tensors && hasFp8Tensors) return "INT8/FP8";
            if (hasFp8Tensors) return "FP8";
            return "INT8";
        }

        static InspectionResult noDequantFastPath(boolean isSafetensors, long inputFileSize) {
            return new InspectionResult(
                isSafetensors,
                false,
                false,
                inputFileSize,
                0L,
                0,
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
        final int fp8TensorCount;
        final int dequantTensorCount;
        final int copiedTensorCount;
        final int droppedAuxTensorCount;
        final long outputFileSize;
        final Set<String> detectedFormats;

        DequantizeSummary(
            File outputFile,
            int int8TensorCount,
            int fp8TensorCount,
            int copiedTensorCount,
            int droppedAuxTensorCount,
            long outputFileSize,
            Set<String> detectedFormats
        ) {
            this.outputFile = outputFile;
            this.int8TensorCount = int8TensorCount;
            this.fp8TensorCount = fp8TensorCount;
            this.dequantTensorCount = int8TensorCount + fp8TensorCount;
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

    static boolean isFp8Dtype(String dtype) {
        return "F8_E4M3".equals(dtype) || "F8_E5M2".equals(dtype);
    }

    static boolean isDequantizableDtype(String dtype) {
        return "I8".equals(dtype) || isFp8Dtype(dtype);
    }

    static boolean isValidConvrotGroupSize(int group) {
        return group == 1 || group == 4 || group == 16 || group == 64 || group == 256;
    }

    static float f8E4M3ToFloat(int u8) {
        return FP8_E4M3_LUT[u8 & 0xFF];
    }

    static float f8E5M2ToFloat(int u8) {
        return FP8_E5M2_LUT[u8 & 0xFF];
    }

    private static boolean isScaledFp8MarkerTensor(String name, long elements) {
        return ("scaled_fp8".equals(name) || name.endsWith(".scaled_fp8")) && elements <= 4L;
    }

    static InspectionResult inspect(File inputFile) throws IOException {
        if (inputFile == null || !inputFile.isFile() || !inputFile.canRead()) {
            throw new IOException("입력 Safetensors 파일을 읽을 수 없습니다: " + (inputFile != null ? inputFile.getAbsolutePath() : "null"));
        }
        final long fileSize = inputFile.length();
        if (fileSize < 10L) {
            return InspectionResult.noDequantFastPath(false, fileSize);
        }

        try (RandomAccessFile raf = new RandomAccessFile(inputFile, "r")) {
            byte[] lenBuf = new byte[8];
            raf.readFully(lenBuf);
            long headerLen = SafetensorsInt8Dequantizer.readLittleEndianLong(lenBuf, 0);
            if (headerLen <= 1L || headerLen > MAX_HEADER_BYTES || headerLen > fileSize - 8L) {
                return InspectionResult.noDequantFastPath(false, fileSize);
            }
            byte[] headerBytes = new byte[(int) headerLen];
            raf.readFully(headerBytes);
            String headerJson = new String(headerBytes, StandardCharsets.UTF_8);

            Object parsedRoot;
            try {
                parsedRoot = SafetensorsInt8Dequantizer.JsonCodec.parse(headerJson);
            } catch (IllegalArgumentException ex) {
                return InspectionResult.noDequantFastPath(false, fileSize);
            }
            if (!(parsedRoot instanceof Map<?, ?>)) {
                return InspectionResult.noDequantFastPath(false, fileSize);
            }

            @SuppressWarnings("unchecked")
            Map<String, Object> rootMap = (Map<String, Object>) parsedRoot;
            final long dataStart = 8L + headerLen;
            final long dataSize = fileSize - dataStart;

            boolean hasAnyI8 = false;
            boolean hasAnyFp8 = false;
            for (Map.Entry<String, Object> entry : rootMap.entrySet()) {
                String k = entry.getKey();
                if ("__metadata__".equals(k)) continue;
                Object val = entry.getValue();
                if (!(val instanceof Map<?, ?>)) continue;
                Object dtObj = ((Map<?, ?>) val).get("dtype");
                if (!(dtObj instanceof String)) continue;
                String dt = (String) dtObj;
                if ("I8".equals(dt)) {
                    hasAnyI8 = true;
                } else if (isFp8Dtype(dt)) {
                    long elems = 1L;
                    Object shpObj = ((Map<?, ?>) val).get("shape");
                    if (shpObj instanceof List<?>) {
                        for (Object d : (List<?>) shpObj) {
                            if (d instanceof Number) elems *= ((Number) d).longValue();
                        }
                    }
                    if (!isScaledFp8MarkerTensor(k, elems)) {
                        hasAnyFp8 = true;
                    }
                }
                if (hasAnyI8 && hasAnyFp8) break;
            }

            if (!hasAnyI8 && !hasAnyFp8) {
                return InspectionResult.noDequantFastPath(true, fileSize);
            }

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

            Map<String, ComfyQuantMeta> comfyQuantByModule = new HashMap<>();
            Set<String> allComfyQuantTensorNames = new HashSet<>();
            for (TensorInfo ti : tensors.values()) {
                if (!ti.name.endsWith(".comfy_quant")) continue;
                allComfyQuantTensorNames.add(ti.name);
                if (!"U8".equals(ti.dtype)) {
                    throw new UnsupportedQuantFormatException(
                        "양자화 모델의 comfy_quant 메타데이터 dtype이 U8이 아닙니다: " + ti.name + " (" + ti.dtype + ")"
                    );
                }
                if (ti.byteLength <= 0L || ti.byteLength > MAX_COMFY_QUANT_BYTES) {
                    throw new UnsupportedQuantFormatException(
                        "양자화 모델의 comfy_quant 메타데이터 크기가 올바르지 않습니다: " + ti.name + " (" + ti.byteLength + " bytes)"
                    );
                }
                byte[] jsonBytes = new byte[(int) ti.byteLength];
                raf.seek(dataStart + ti.begin);
                raf.readFully(jsonBytes);
                ComfyQuantMeta meta = parseComfyQuantJson(ti.name, new String(jsonBytes, StandardCharsets.UTF_8));
                String modulePrefix = ti.name.substring(0, ti.name.length() - ".comfy_quant".length());
                comfyQuantByModule.put(modulePrefix, meta);
            }

            Map<String, QuantTensorPlan> quantPlans = new HashMap<>();
            Set<String> consumedAuxTensors = new HashSet<>();
            Set<String> detectedFormats = new LinkedHashSet<>();
            int int8Count = 0;
            int fp8Count = 0;

            for (TensorInfo ti : tensors.values()) {
                if (hasAnyFp8 && isScaledFp8MarkerTensor(ti.name, ti.elements)) {
                    consumedAuxTensors.add(ti.name);
                    continue;
                }
                if (!isDequantizableDtype(ti.dtype)) continue;

                QuantTensorPlan plan = buildQuantTensorPlan(
                    ti,
                    tensors,
                    comfyQuantByModule,
                    fileLevelQuantMeta
                );
                quantPlans.put(ti.name, plan);
                if ("I8".equals(ti.dtype)) {
                    int8Count++;
                } else {
                    fp8Count++;
                }
                detectedFormats.add(plan.formatLabel);
                if (plan.scale != null) {
                    consumedAuxTensors.add(plan.scale.name);
                }

                String prefix = modulePrefixForTensor(ti.name);
                markOptionalAuxDrop(tensors, consumedAuxTensors, prefix + ".comfy_quant");
                markOptionalAuxDrop(tensors, consumedAuxTensors, ti.name + ".comfy_quant");
                markOptionalAuxDrop(tensors, consumedAuxTensors, prefix + ".input_scale");
                markOptionalAuxDrop(tensors, consumedAuxTensors, prefix + ".scale_input");
                markOptionalAuxDrop(tensors, consumedAuxTensors, ti.name + "_input_scale");
            }

            consumedAuxTensors.addAll(allComfyQuantTensorNames);

            List<OutputTensorPlan> outputList = new ArrayList<>();
            int copiedCount = 0;
            for (TensorInfo ti : tensors.values()) {
                if (consumedAuxTensors.contains(ti.name)) continue;
                QuantTensorPlan qPlan = quantPlans.get(ti.name);
                if (qPlan != null) {
                    if (ti.elements > Long.MAX_VALUE / 2L) {
                        throw new UnsupportedQuantFormatException("BF16 출력 크기 오버플로우: " + ti.name);
                    }
                    long bf16Bytes = ti.elements * 2L;
                    outputList.add(new OutputTensorPlan(ti.name, "BF16", ti.shape, bf16Bytes, ti, qPlan));
                } else {
                    outputList.add(new OutputTensorPlan(ti.name, ti.dtype, ti.shape, ti.byteLength, ti, null));
                    copiedCount++;
                }
            }

            outputList.sort((a, b) -> Integer.compare(
                SafetensorsInt8Dequantizer.dtypeElementBytes(b.outputDtype),
                SafetensorsInt8Dequantizer.dtypeElementBytes(a.outputDtype)
            ));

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
                int8Count > 0,
                fp8Count > 0,
                fileSize,
                dataStart,
                int8Count,
                fp8Count,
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
        if (!inspection.hasDequantTensors) {
            throw new IllegalArgumentException("입력 파일에 INT8/FP8 역양자화 대상 텐서가 없습니다: " + inputFile.getAbsolutePath());
        }
        final String familyTag = inspection.formatFamilyTag();
        if (availableDiskBytes >= 0L && availableDiskBytes < inspection.requiredDiskBytes) {
            String msg = String.format(
                Locale.US,
                "%s → BF16 역양자화 임시 공간이 부족합니다 (필요 약 %.2f GB, 여유 %.2f GB). 저장 공간을 확보한 뒤 다시 시도해 주세요.",
                familyTag,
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
            SafetensorsInt8Dequantizer.writeLittleEndianLong(lenBytes, 0, inspection.paddedOutputHeaderBytes.length);
            out.write(lenBytes);
            out.write(inspection.paddedOutputHeaderBytes);

            byte[] copyBuf = new byte[IO_CHUNK_BYTES];
            byte[] srcBuf = new byte[DEQUANT_CHUNK_ELEMS];
            byte[] bf16Buf = new byte[DEQUANT_CHUNK_ELEMS * 2];
            float[] convrotBuf = new float[256];

            if (listener != null) {
                listener.onProgress(0, 0, totalTensors, 0L, totalDataBytes,
                    familyTag + " → BF16 역양자화 시작 (" + inspection.dequantTensorCount + "개 텐서, 포맷: "
                        + String.join(", ", inspection.detectedFormats) + ")");
                lastReportedPct = 0;
            }

            for (int tIdx = 0; tIdx < totalTensors; tIdx++) {
                checkInterrupted();
                OutputTensorPlan plan = inspection.outputTensors.get(tIdx);

                if (plan.quantPlan == null) {
                    streamCopyExact(raf, inspection.inputDataStart + plan.sourceTensor.begin, plan.outputByteLength, out, copyBuf);
                } else {
                    float[] scales = plan.quantPlan.scale != null
                        ? readScaleTensorAsFloat(raf, inspection.inputDataStart, plan.quantPlan.scale)
                        : null;
                    streamDequantizeTensor(
                        raf,
                        inspection.inputDataStart,
                        plan.quantPlan,
                        scales,
                        out,
                        srcBuf,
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
                        familyTag + " → BF16 역양자화 중 (" + (tIdx + 1) + "/" + totalTensors + ")"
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
            inspection.fp8TensorCount,
            inspection.copiedTensorCount,
            inspection.droppedAuxTensorCount,
            actualLen,
            inspection.detectedFormats
        );
    }

    private static void checkInterrupted() throws IOException {
        if (Thread.currentThread().isInterrupted()) {
            throw new IOException("역양자화 전처리가 취소되었습니다.");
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

    private static final String MODEL_DIFFUSION_PREFIX = "model.diffusion_model.";

    private static ComfyQuantMeta lookupQuantMeta(
        Map<String, ComfyQuantMeta> map,
        String prefix,
        String name
    ) {
        if (map == null || map.isEmpty()) return null;
        ComfyQuantMeta meta = map.get(prefix);
        if (meta != null) return meta;
        if (!prefix.equals(name)) {
            meta = map.get(name);
            if (meta != null) return meta;
        }
        if (prefix.startsWith(MODEL_DIFFUSION_PREFIX)) {
            String strippedPrefix = prefix.substring(MODEL_DIFFUSION_PREFIX.length());
            meta = map.get(strippedPrefix);
            if (meta != null) return meta;
            if (!prefix.equals(name) && name.startsWith(MODEL_DIFFUSION_PREFIX)) {
                meta = map.get(name.substring(MODEL_DIFFUSION_PREFIX.length()));
                if (meta != null) return meta;
            }
        } else {
            meta = map.get(MODEL_DIFFUSION_PREFIX + prefix);
            if (meta != null) return meta;
            if (!prefix.equals(name)) {
                meta = map.get(MODEL_DIFFUSION_PREFIX + name);
                if (meta != null) return meta;
            }
        }
        return null;
    }

    private static QuantTensorPlan buildQuantTensorPlan(
        TensorInfo weight,
        Map<String, TensorInfo> tensors,
        Map<String, ComfyQuantMeta> comfyQuantByModule,
        Map<String, ComfyQuantMeta> fileLevelQuantMeta
    ) throws UnsupportedQuantFormatException {
        final String sourceDtype = weight.dtype;
        final boolean isFp8 = isFp8Dtype(sourceDtype);
        final String dtypeTag = isFp8 ? ("F8_E4M3".equals(sourceDtype) ? "FP8(E4M3)" : "FP8(E5M2)") : "INT8";
        final String name = weight.name;
        final String prefix = modulePrefixForTensor(name);

        for (String suffix : FORBIDDEN_COMPANION_SUFFIXES) {
            String cand = prefix + suffix;
            if (tensors.containsKey(cand)) {
                throw new UnsupportedQuantFormatException(
                    "지원되지 않는 " + dtypeTag + " 양자화 보조 텐서가 감지되었습니다 (" + cand + ")."
                );
            }
        }
        if (!name.endsWith(".weight")) {
            for (String extra : new String[] { "_zero_point", "_s_rel", "_s_channel", "_codebook" }) {
                if (tensors.containsKey(name + extra)) {
                    throw new UnsupportedQuantFormatException(
                        "지원되지 않는 " + dtypeTag + " 양자화 보조 텐서가 감지되었습니다: " + name + extra
                    );
                }
            }
        }

        if (weight.elements != weight.byteLength) {
            throw new UnsupportedQuantFormatException(
                sourceDtype + " 텐서 바이트 크기와 shape 요소 수가 일치하지 않습니다: " + name
                    + " (elements=" + weight.elements + ", bytes=" + weight.byteLength + ")"
            );
        }

        ComfyQuantMeta meta = lookupQuantMeta(comfyQuantByModule, prefix, name);
        if (meta == null) {
            meta = lookupQuantMeta(fileLevelQuantMeta, prefix, name);
        }

        final String rawFmt = meta != null ? meta.format.trim().toLowerCase(Locale.ROOT) : "";
        final boolean fmtAllowed = isFp8
            ? (rawFmt.isEmpty() || SUPPORTED_FP8_FORMATS.contains(rawFmt))
            : (rawFmt.isEmpty() || SUPPORTED_INT8_FORMATS.contains(rawFmt));
        if (!fmtAllowed) {
            throw new UnsupportedQuantFormatException(
                "지원되지 않는 " + dtypeTag + " 양자화 포맷입니다: format='" + meta.format + "' (tensor='" + name + "')."
            );
        }

        final boolean convrot = meta != null && meta.convrot;
        final int convrotGroupSize = convrot
            ? (meta.convrotGroupSize > 0 ? meta.convrotGroupSize : 256)
            : 0;
        final int blockSizeHint = meta != null ? meta.blockSize : 0;

        if (convrot) {
            if (rawFmt.endsWith("_blockwise")) {
                throw new UnsupportedQuantFormatException("ConvRot + blockwise 조합은 지원되지 않습니다: " + name);
            }
            if (!isValidConvrotGroupSize(convrotGroupSize)) {
                throw new UnsupportedQuantFormatException(
                    "지원되지 않는 ConvRot 그룹 크기입니다 (convrot_groupsize=" + convrotGroupSize + "): " + name
                );
            }
            if (weight.shape.length < 2 || weight.shape.length > 3) {
                throw new UnsupportedQuantFormatException(
                    "ConvRot 텐서는 2D/3D 가중치만 지원합니다 (rank=" + weight.shape.length + "): " + name
                );
            }
            long k = weight.shape[weight.shape.length - 1];
            if (k <= 0L || (k % convrotGroupSize) != 0L) {
                throw new UnsupportedQuantFormatException(
                    "ConvRot 입력 차원 K(" + k + ")가 convrot_groupsize(" + convrotGroupSize + ")의 배수가 아닙니다: " + name
                );
            }
        }

        TensorInfo scale = findScaleTensor(name, prefix, tensors);
        if (scale == null) {
            if (isFp8) {
                long k = weight.shape.length >= 2 ? weight.shape[weight.shape.length - 1] : weight.elements;
                String unscaledLabel = "F8_E4M3".equals(sourceDtype) ? "fp8_e4m3_unscaled" : "fp8_e5m2_unscaled";
                return new QuantTensorPlan(
                    sourceDtype, weight, null, ScaleMode.NONE, unscaledLabel,
                    convrot, convrotGroupSize, 1L, weight.elements, k, 0, 0, 0
                );
            }
            throw new UnsupportedQuantFormatException(
                "INT8 텐서에 대응하는 스케일 텐서(weight_scale / scale_weight / weight_scale_inv)가 누락되었습니다: " + name
            );
        }
        if (!isSupportedScaleDtype(scale.dtype)) {
            throw new UnsupportedQuantFormatException(
                "지원되지 않는 " + dtypeTag + " 스케일 dtype입니다 (" + scale.name + ": " + scale.dtype + ", 지원: F32/F16/BF16/F64)"
            );
        }
        long expectedScaleBytes = scale.elements * SafetensorsInt8Dequantizer.dtypeElementBytes(scale.dtype);
        if (expectedScaleBytes != scale.byteLength) {
            throw new UnsupportedQuantFormatException(
                dtypeTag + " 스케일 텐서 바이트 크기가 일치하지 않습니다: " + scale.name
                    + " (expected=" + expectedScaleBytes + ", actual=" + scale.byteLength + ")"
            );
        }
        if (scale.elements <= 0L || scale.elements > MAX_SCALE_ELEMENTS) {
            throw new UnsupportedQuantFormatException(
                dtypeTag + " 스케일 텐서 요소 수가 비정상입니다: " + scale.name + " (elements=" + scale.elements + ")"
            );
        }

        return resolveScaleLayout(sourceDtype, weight, scale, rawFmt, convrot, convrotGroupSize, blockSizeHint);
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
            if (found != null) return found;
        }
        return null;
    }

    private static QuantTensorPlan resolveScaleLayout(
        String sourceDtype,
        TensorInfo weight,
        TensorInfo scale,
        String rawFmt,
        boolean convrot,
        int convrotGroupSize,
        int blockSizeHint
    ) throws UnsupportedQuantFormatException {
        final long[] ws = weight.shape;
        final long[] ss = scale.shape;
        final int wRank = ws.length;
        final int sRank = ss.length;
        final String fmtPrefix = "F8_E4M3".equals(sourceDtype)
            ? "fp8_e4m3"
            : ("F8_E5M2".equals(sourceDtype) ? "fp8_e5m2" : "int8");
        final boolean explicitBlockwise = rawFmt.endsWith("_blockwise") || "int8_blockwise".equals(rawFmt);

        if (scale.elements == 1L) {
            if (explicitBlockwise && blockSizeHint > 0) {
                if (wRank != 2 || ceilDiv(ws[0], blockSizeHint) != 1L || ceilDiv(ws[1], blockSizeHint) != 1L) {
                    throw new UnsupportedQuantFormatException(
                        fmtPrefix + "_blockwise(block_size=" + blockSizeHint + ") 텐서 '" + weight.name
                            + "'의 스케일이 스칼라(1개)로 shape " + formatShape(ws) + "와 일치하지 않습니다."
                    );
                }
            }
            long k = wRank >= 2 ? ws[wRank - 1] : weight.elements;
            String label = convrot
                ? (fmtPrefix + "_convrot_h" + convrotGroupSize)
                : (explicitBlockwise ? (fmtPrefix + "_blockwise") : (fmtPrefix + "_tensorwise"));
            return new QuantTensorPlan(
                sourceDtype, weight, scale, ScaleMode.SCALAR, label, convrot, convrotGroupSize,
                1L, weight.elements, k, 0, 0, 0
            );
        }

        if (wRank == 3 && !explicitBlockwise) {
            long e = ws[0];
            long n = ws[1];
            long k = ws[2];
            if (isLeadingShapeWithTrailingOnes(ss, e)) {
                String label = convrot ? (fmtPrefix + "_convrot_h" + convrotGroupSize) : (fmtPrefix + "_per_channel");
                return new QuantTensorPlan(
                    sourceDtype, weight, scale, ScaleMode.PER_ROW, label, convrot, convrotGroupSize,
                    e, n * k, k, 0, 0, 0
                );
            }
            if (isTwoDimWithTrailingOnes(ss, e, n)) {
                String label = convrot ? (fmtPrefix + "_convrot_h" + convrotGroupSize) : (fmtPrefix + "_rowwise");
                return new QuantTensorPlan(
                    sourceDtype, weight, scale, ScaleMode.PER_ROW, label, convrot, convrotGroupSize,
                    e * n, k, k, 0, 0, 0
                );
            }
        }

        if (wRank >= 1 && !explicitBlockwise) {
            long n = ws[0];
            if (n > 0L && isLeadingShapeWithTrailingOnes(ss, n) && (sRank == 1 || sRank == 2 || sRank == wRank)) {
                long inner = weight.elements / n;
                long k = wRank >= 2 ? ws[wRank - 1] : inner;
                String label = convrot
                    ? (fmtPrefix + "_convrot_h" + convrotGroupSize)
                    : (wRank == 2 ? (fmtPrefix + "_rowwise") : (fmtPrefix + "_per_channel"));
                return new QuantTensorPlan(
                    sourceDtype, weight, scale, ScaleMode.PER_ROW, label, convrot, convrotGroupSize,
                    n, inner, k, 0, 0, 0
                );
            }
        }

        if (wRank == 2 && !convrot && !explicitBlockwise && sRank == 2 && ss[0] == 1L && ss[1] == ws[1]) {
            return new QuantTensorPlan(
                sourceDtype, weight, scale, ScaleMode.PER_COL, fmtPrefix + "_per_column", false, 0,
                ws[0], ws[1], ws[1], 0, 0, 0
            );
        }

        if (wRank == 2 && !convrot) {
            long n = ws[0];
            long k = ws[1];
            if (n > 0L && k > 0L) {
                if (sRank == 2 && ss[0] > 0L && ss[1] > 0L) {
                    long s0 = ss[0];
                    long s1 = ss[1];
                    if (blockSizeHint > 0) {
                        if (s0 == ceilDiv(n, blockSizeHint) && s1 == ceilDiv(k, blockSizeHint)) {
                            return new QuantTensorPlan(
                                sourceDtype, weight, scale, ScaleMode.BLOCKWISE_2D, fmtPrefix + "_blockwise", false, 0,
                                n, k, k, blockSizeHint, blockSizeHint, (int) s1
                            );
                        }
                        if (s0 == n && s1 == ceilDiv(k, blockSizeHint)) {
                            return new QuantTensorPlan(
                                sourceDtype, weight, scale, ScaleMode.BLOCKWISE_2D, fmtPrefix + "_blockwise", false, 0,
                                n, k, k, 1, blockSizeHint, (int) s1
                            );
                        }
                        if (s0 == ceilDiv(n, blockSizeHint) && s1 == k) {
                            return new QuantTensorPlan(
                                sourceDtype, weight, scale, ScaleMode.BLOCKWISE_2D, fmtPrefix + "_blockwise", false, 0,
                                n, k, k, blockSizeHint, 1, (int) s1
                            );
                        }
                        throw new UnsupportedQuantFormatException(
                            fmtPrefix + "_blockwise(block_size=" + blockSizeHint + ") 스케일 shape 불일치: weight="
                                + weight.name + formatShape(ws) + ", scale=" + scale.name + formatShape(ss)
                        );
                    } else if (n % s0 == 0L && k % s1 == 0L) {
                        long br = n / s0;
                        long bc = k / s1;
                        boolean validBlock =
                            (br == 1L && bc > 1L)
                                || (br > 1L && bc == br)
                                || (explicitBlockwise && br >= 1L && bc >= 1L);
                        if (validBlock && br <= Integer.MAX_VALUE && bc <= Integer.MAX_VALUE && s1 <= Integer.MAX_VALUE) {
                            return new QuantTensorPlan(
                                sourceDtype, weight, scale, ScaleMode.BLOCKWISE_2D, fmtPrefix + "_blockwise", false, 0,
                                n, k, k, (int) br, (int) bc, (int) s1
                            );
                        }
                    }
                } else if (explicitBlockwise && blockSizeHint > 0 && sRank == 1) {
                    long g0 = ceilDiv(n, blockSizeHint);
                    long g1 = ceilDiv(k, blockSizeHint);
                    if (scale.elements == g0 * g1 && g1 <= Integer.MAX_VALUE) {
                        return new QuantTensorPlan(
                            sourceDtype, weight, scale, ScaleMode.BLOCKWISE_2D, fmtPrefix + "_blockwise", false, 0,
                            n, k, k, blockSizeHint, blockSizeHint, (int) g1
                        );
                    }
                    if (scale.elements == n * g1 && g1 <= Integer.MAX_VALUE) {
                        return new QuantTensorPlan(
                            sourceDtype, weight, scale, ScaleMode.BLOCKWISE_2D, fmtPrefix + "_blockwise", false, 0,
                            n, k, k, 1, blockSizeHint, (int) g1
                        );
                    }
                }
            }
        }

        throw new UnsupportedQuantFormatException(
            "지원되지 않는 " + fmtPrefix.toUpperCase(Locale.ROOT) + " 스케일 shape 조합입니다: weight="
                + weight.name + formatShape(ws) + ", scale=" + scale.name + formatShape(ss)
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
        int elemBytes = SafetensorsInt8Dequantizer.dtypeElementBytes(scale.dtype);
        byte[] raw = new byte[count * elemBytes];
        raf.seek(dataStart + scale.begin);
        raf.readFully(raw);

        float[] out = new float[count];
        switch (scale.dtype) {
            case "F32":
                for (int i = 0; i < count; i++) {
                    int bits = SafetensorsInt8Dequantizer.readLittleEndianInt(raw, i * 4);
                    float v = Float.intBitsToFloat(bits);
                    checkFiniteScale(scale.name, i, v);
                    out[i] = v;
                }
                break;
            case "BF16":
                for (int i = 0; i < count; i++) {
                    int h = (raw[i * 2] & 0xFF) | ((raw[i * 2 + 1] & 0xFF) << 8);
                    float v = SafetensorsInt8Dequantizer.bf16ToFloat(h);
                    checkFiniteScale(scale.name, i, v);
                    out[i] = v;
                }
                break;
            case "F16":
                for (int i = 0; i < count; i++) {
                    int h = (raw[i * 2] & 0xFF) | ((raw[i * 2 + 1] & 0xFF) << 8);
                    float v = SafetensorsInt8Dequantizer.f16ToFloat(h);
                    checkFiniteScale(scale.name, i, v);
                    out[i] = v;
                }
                break;
            case "F64":
                for (int i = 0; i < count; i++) {
                    long bits = SafetensorsInt8Dequantizer.readLittleEndianLong(raw, i * 8);
                    float v = (float) Double.longBitsToDouble(bits);
                    checkFiniteScale(scale.name, i, v);
                    out[i] = v;
                }
                break;
            default:
                throw new UnsupportedQuantFormatException("지원되지 않는 스케일 dtype: " + scale.dtype);
        }
        return out;
    }

    private static void checkFiniteScale(String scaleName, int index, float v) throws UnsupportedQuantFormatException {
        if (!Float.isFinite(v)) {
            throw new UnsupportedQuantFormatException(
                "스케일 텐서에 비정상(NaN/Inf) 값이 포함되어 있습니다: " + scaleName + "[" + index + "]=" + v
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

    private static float[] selectFp8Lut(String sourceDtype) {
        if ("F8_E4M3".equals(sourceDtype)) return FP8_E4M3_LUT;
        if ("F8_E5M2".equals(sourceDtype)) return FP8_E5M2_LUT;
        return null;
    }

    private static void streamDequantizeTensor(
        RandomAccessFile raf,
        long dataStart,
        QuantTensorPlan plan,
        float[] scales,
        OutputStream out,
        byte[] srcBuf,
        byte[] bf16Buf,
        float[] convrotBuf
    ) throws IOException {
        final long totalElems = plan.weight.elements;
        if (totalElems == 0L) return;

        raf.seek(dataStart + plan.weight.begin);
        final float[] fp8Lut = selectFp8Lut(plan.sourceDtype);

        if (plan.convrot) {
            streamDequantizeConvrot(raf, plan, fp8Lut, scales, out, srcBuf, bf16Buf, convrotBuf);
            return;
        }

        switch (plan.scaleMode) {
            case NONE: {
                long remaining = totalElems;
                while (remaining > 0L) {
                    checkInterrupted();
                    int n = (int) Math.min(srcBuf.length, remaining);
                    raf.readFully(srcBuf, 0, n);
                    for (int i = 0; i < n; i++) {
                        float val = fp8Lut != null ? fp8Lut[srcBuf[i] & 0xFF] : srcBuf[i];
                        int bf = SafetensorsInt8Dequantizer.floatToBf16Bits(val);
                        int p = i << 1;
                        bf16Buf[p] = (byte) (bf & 0xFF);
                        bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                    }
                    out.write(bf16Buf, 0, n << 1);
                    remaining -= n;
                }
                break;
            }
            case SCALAR: {
                final float s = scales[0];
                long remaining = totalElems;
                while (remaining > 0L) {
                    checkInterrupted();
                    int n = (int) Math.min(srcBuf.length, remaining);
                    raf.readFully(srcBuf, 0, n);
                    if (fp8Lut != null) {
                        for (int i = 0; i < n; i++) {
                            int bf = SafetensorsInt8Dequantizer.floatToBf16Bits(fp8Lut[srcBuf[i] & 0xFF] * s);
                            int p = i << 1;
                            bf16Buf[p] = (byte) (bf & 0xFF);
                            bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                        }
                    } else {
                        for (int i = 0; i < n; i++) {
                            int bf = SafetensorsInt8Dequantizer.floatToBf16Bits(srcBuf[i] * s);
                            int p = i << 1;
                            bf16Buf[p] = (byte) (bf & 0xFF);
                            bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                        }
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
                        int n = (int) Math.min(srcBuf.length, rem);
                        raf.readFully(srcBuf, 0, n);
                        if (fp8Lut != null) {
                            for (int i = 0; i < n; i++) {
                                int bf = SafetensorsInt8Dequantizer.floatToBf16Bits(fp8Lut[srcBuf[i] & 0xFF] * s);
                                int p = i << 1;
                                bf16Buf[p] = (byte) (bf & 0xFF);
                                bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                            }
                        } else {
                            for (int i = 0; i < n; i++) {
                                int bf = SafetensorsInt8Dequantizer.floatToBf16Bits(srcBuf[i] * s);
                                int p = i << 1;
                                bf16Buf[p] = (byte) (bf & 0xFF);
                                bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                            }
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
                        int n = (int) Math.min(srcBuf.length, cols - col);
                        raf.readFully(srcBuf, 0, n);
                        int colBase = (int) col;
                        if (fp8Lut != null) {
                            for (int i = 0; i < n; i++) {
                                int bf = SafetensorsInt8Dequantizer.floatToBf16Bits(fp8Lut[srcBuf[i] & 0xFF] * scales[colBase + i]);
                                int p = i << 1;
                                bf16Buf[p] = (byte) (bf & 0xFF);
                                bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                            }
                        } else {
                            for (int i = 0; i < n; i++) {
                                int bf = SafetensorsInt8Dequantizer.floatToBf16Bits(srcBuf[i] * scales[colBase + i]);
                                int p = i << 1;
                                bf16Buf[p] = (byte) (bf & 0xFF);
                                bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                            }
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
                        int n = (int) Math.min(srcBuf.length, cols - col);
                        raf.readFully(srcBuf, 0, n);
                        int idx = 0;
                        while (idx < n) {
                            long absCol = col + idx;
                            int blkCol = (int) (absCol / bc);
                            int offsetInBlk = (int) (absCol % bc);
                            int run = Math.min(n - idx, bc - offsetInBlk);
                            float s = scales[scaleRowBase + blkCol];
                            int end = idx + run;
                            if (fp8Lut != null) {
                                for (int i = idx; i < end; i++) {
                                    int bf = SafetensorsInt8Dequantizer.floatToBf16Bits(fp8Lut[srcBuf[i] & 0xFF] * s);
                                    int p = i << 1;
                                    bf16Buf[p] = (byte) (bf & 0xFF);
                                    bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                                }
                            } else {
                                for (int i = idx; i < end; i++) {
                                    int bf = SafetensorsInt8Dequantizer.floatToBf16Bits(srcBuf[i] * s);
                                    int p = i << 1;
                                    bf16Buf[p] = (byte) (bf & 0xFF);
                                    bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                                }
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

    private static void streamDequantizeConvrot(
        RandomAccessFile raf,
        QuantTensorPlan plan,
        float[] fp8Lut,
        float[] scales,
        OutputStream out,
        byte[] srcBuf,
        byte[] bf16Buf,
        float[] groupBuf
    ) throws IOException {
        final int group = plan.convrotGroupSize;
        final long k = plan.cols;
        final long totalRows = plan.weight.elements / k;
        final int maxChunkElems = (srcBuf.length / group) * group;

        for (long row = 0L; row < totalRows; row++) {
            if ((row & 127L) == 0L) checkInterrupted();
            final float s;
            if (plan.scaleMode == ScaleMode.NONE || scales == null) {
                s = 1.0f;
            } else if (plan.scaleMode == ScaleMode.SCALAR) {
                s = scales[0];
            } else {
                int scaleIdx = (int) ((row * k) / plan.rowWidth);
                s = scales[scaleIdx];
            }

            long col = 0L;
            while (col < k) {
                int n = (int) Math.min(maxChunkElems, k - col);
                raf.readFully(srcBuf, 0, n);
                if (group <= 1) {
                    for (int i = 0; i < n; i++) {
                        float val = fp8Lut != null ? fp8Lut[srcBuf[i] & 0xFF] : srcBuf[i];
                        int bf = SafetensorsInt8Dequantizer.floatToBf16Bits(plan.scaleMode == ScaleMode.NONE ? val : val * s);
                        int p = i << 1;
                        bf16Buf[p] = (byte) (bf & 0xFF);
                        bf16Buf[p + 1] = (byte) ((bf >>> 8) & 0xFF);
                    }
                } else {
                    for (int base = 0; base < n; base += group) {
                        for (int g = 0; g < group; g++) {
                            float val = fp8Lut != null ? fp8Lut[srcBuf[base + g] & 0xFF] : srcBuf[base + g];
                            groupBuf[g] = plan.scaleMode == ScaleMode.NONE ? val : val * s;
                        }
                        SafetensorsInt8Dequantizer.rotateConvrotInPlace(groupBuf, group);
                        for (int g = 0; g < group; g++) {
                            int bf = SafetensorsInt8Dequantizer.floatToBf16Bits(groupBuf[g]);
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

    private static boolean isSupportedScaleDtype(String dtype) {
        return "F32".equals(dtype) || "F16".equals(dtype) || "BF16".equals(dtype) || "F64".equals(dtype);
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

    private static ComfyQuantMeta parseComfyQuantJson(String tensorName, String jsonText) throws UnsupportedQuantFormatException {
        Object parsed;
        try {
            parsed = SafetensorsInt8Dequantizer.JsonCodec.parse(jsonText);
        } catch (IllegalArgumentException ex) {
            throw new UnsupportedQuantFormatException("comfy_quant JSON 파싱 실패 (" + tensorName + "): " + ex.getMessage());
        }
        if (!(parsed instanceof Map<?, ?>)) {
            throw new UnsupportedQuantFormatException("comfy_quant JSON 루트가 객체가 아닙니다: " + tensorName);
        }
        return extractComfyQuantMeta((Map<?, ?>) parsed);
    }

    private static void parseFileQuantizationMetadata(String jsonText, Map<String, ComfyQuantMeta> out) {
        try {
            Object parsed = SafetensorsInt8Dequantizer.JsonCodec.parse(jsonText);
            if (!(parsed instanceof Map<?, ?>)) return;
            Object layersObj = ((Map<?, ?>) parsed).get("layers");
            if (!(layersObj instanceof Map<?, ?>)) return;
            for (Map.Entry<?, ?> entry : ((Map<?, ?>) layersObj).entrySet()) {
                if (entry.getKey() instanceof String && entry.getValue() instanceof Map<?, ?>) {
                    out.put((String) entry.getKey(), extractComfyQuantMeta((Map<?, ?>) entry.getValue()));
                }
            }
        } catch (IllegalArgumentException ignored) {
            // Ignore malformed optional _quantization_metadata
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
                SafetensorsInt8Dequantizer.JsonCodec.appendEscapedString(sb, me.getKey());
                sb.append(':');
                SafetensorsInt8Dequantizer.JsonCodec.appendEscapedString(sb, me.getValue());
            }
            sb.append('}');
            firstEntry = false;
        }
        for (OutputTensorPlan tp : tensors) {
            if (!firstEntry) sb.append(',');
            firstEntry = false;
            SafetensorsInt8Dequantizer.JsonCodec.appendEscapedString(sb, tp.name);
            sb.append(":{\"dtype\":");
            SafetensorsInt8Dequantizer.JsonCodec.appendEscapedString(sb, tp.outputDtype);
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
}
