package com.korastudio.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import org.junit.Test;

public class SafetensorsInt8DequantizerTest {

    private static final class SynthTensor {
        final String name;
        final String dtype;
        final long[] shape;
        final byte[] data;

        SynthTensor(String name, String dtype, long[] shape, byte[] data) {
            this.name = name;
            this.dtype = dtype;
            this.shape = shape;
            this.data = data;
        }
    }

    private static final class ParsedOutSafetensors {
        final int headerLen;
        final Map<String, Object> header;
        final long dataStart;
        final byte[] rawFile;

        ParsedOutSafetensors(int headerLen, Map<String, Object> header, long dataStart, byte[] rawFile) {
            this.headerLen = headerLen;
            this.header = header;
            this.dataStart = dataStart;
            this.rawFile = rawFile;
        }

        @SuppressWarnings("unchecked")
        Map<String, Object> tensorMeta(String name) {
            return (Map<String, Object>) header.get(name);
        }

        byte[] tensorBytes(String name) {
            Map<String, Object> m = tensorMeta(name);
            assertNotNull("Missing tensor in output: " + name, m);
            List<?> offs = (List<?>) m.get("data_offsets");
            int start = (int) (dataStart + ((Number) offs.get(0)).longValue());
            int end = (int) (dataStart + ((Number) offs.get(1)).longValue());
            byte[] slice = new byte[end - start];
            System.arraycopy(rawFile, start, slice, 0, slice.length);
            return slice;
        }

        float[] tensorBf16AsFloat(String name) {
            Map<String, Object> m = tensorMeta(name);
            assertEquals("BF16", m.get("dtype"));
            byte[] b = tensorBytes(name);
            assertEquals(0, b.length % 2);
            float[] out = new float[b.length / 2];
            for (int i = 0; i < out.length; i++) {
                int bits = (b[i * 2] & 0xFF) | ((b[i * 2 + 1] & 0xFF) << 8);
                out[i] = SafetensorsInt8Dequantizer.bf16ToFloat(bits);
            }
            return out;
        }
    }

    private static File writeSyntheticSafetensors(
        File dir,
        String fileName,
        Map<String, String> metadata,
        List<SynthTensor> tensors
    ) throws IOException {
        StringBuilder sb = new StringBuilder("{");
        boolean first = true;
        if (metadata != null && !metadata.isEmpty()) {
            sb.append("\"__metadata__\":{");
            boolean fm = true;
            for (Map.Entry<String, String> e : metadata.entrySet()) {
                if (!fm) sb.append(',');
                fm = false;
                SafetensorsInt8Dequantizer.JsonCodec.appendEscapedString(sb, e.getKey());
                sb.append(':');
                SafetensorsInt8Dequantizer.JsonCodec.appendEscapedString(sb, e.getValue());
            }
            sb.append('}');
            first = false;
        }
        long offset = 0L;
        for (SynthTensor t : tensors) {
            if (!first) sb.append(',');
            first = false;
            SafetensorsInt8Dequantizer.JsonCodec.appendEscapedString(sb, t.name);
            sb.append(":{\"dtype\":");
            SafetensorsInt8Dequantizer.JsonCodec.appendEscapedString(sb, t.dtype);
            sb.append(",\"shape\":[");
            for (int i = 0; i < t.shape.length; i++) {
                if (i > 0) sb.append(',');
                sb.append(t.shape[i]);
            }
            sb.append("],\"data_offsets\":[");
            sb.append(offset).append(',').append(offset + t.data.length);
            sb.append("]}");
            offset += t.data.length;
        }
        sb.append('}');
        byte[] headerBytes = sb.toString().getBytes(StandardCharsets.UTF_8);

        File f = new File(dir, fileName);
        try (FileOutputStream fos = new FileOutputStream(f)) {
            byte[] lenBuf = new byte[8];
            SafetensorsInt8Dequantizer.writeLittleEndianLong(lenBuf, 0, headerBytes.length);
            fos.write(lenBuf);
            fos.write(headerBytes);
            for (SynthTensor t : tensors) {
                fos.write(t.data);
            }
        }
        return f;
    }

    @SuppressWarnings("unchecked")
    private static ParsedOutSafetensors readSafetensors(File f) throws IOException {
        byte[] all = Files.readAllBytes(f.toPath());
        long hLen = SafetensorsInt8Dequantizer.readLittleEndianLong(all, 0);
        String hStr = new String(all, 8, (int) hLen, StandardCharsets.UTF_8);
        Map<String, Object> map = (Map<String, Object>) SafetensorsInt8Dequantizer.JsonCodec.parse(hStr);
        return new ParsedOutSafetensors((int) hLen, map, 8L + hLen, all);
    }

    private static byte[] floatsToLeBytes(float[] vals) {
        byte[] b = new byte[vals.length * 4];
        for (int i = 0; i < vals.length; i++) {
            int bits = Float.floatToRawIntBits(vals[i]);
            b[i * 4] = (byte) (bits & 0xFF);
            b[i * 4 + 1] = (byte) ((bits >>> 8) & 0xFF);
            b[i * 4 + 2] = (byte) ((bits >>> 16) & 0xFF);
            b[i * 4 + 3] = (byte) ((bits >>> 24) & 0xFF);
        }
        return b;
    }

    private static byte[] floatsToBf16Bytes(float[] vals) {
        byte[] b = new byte[vals.length * 2];
        for (int i = 0; i < vals.length; i++) {
            int bf = SafetensorsInt8Dequantizer.floatToBf16Bits(vals[i]);
            b[i * 2] = (byte) (bf & 0xFF);
            b[i * 2 + 1] = (byte) ((bf >>> 8) & 0xFF);
        }
        return b;
    }

    private static byte[] f16PatternsToLeBytes(int[] halfBits) {
        byte[] b = new byte[halfBits.length * 2];
        for (int i = 0; i < halfBits.length; i++) {
            b[i * 2] = (byte) (halfBits[i] & 0xFF);
            b[i * 2 + 1] = (byte) ((halfBits[i] >>> 8) & 0xFF);
        }
        return b;
    }

    private static SynthTensor comfyQuantTensor(String modulePrefix, String json) {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        return new SynthTensor(modulePrefix + ".comfy_quant", "U8", new long[] { bytes.length }, bytes);
    }

    /**
     * Independent Kronecker H4 reference matrix oracle for testing ConvRot (does not call production rotate code).
     */
    private static float[][] buildReferenceRegularHadamard(int groupSize) {
        if (groupSize == 1) {
            return new float[][] { { 1.0f } };
        }
        float[][] h4 = new float[][] {
            {  0.5f,  0.5f,  0.5f, -0.5f },
            {  0.5f,  0.5f, -0.5f,  0.5f },
            {  0.5f, -0.5f,  0.5f,  0.5f },
            { -0.5f,  0.5f,  0.5f,  0.5f }
        };
        float[][] cur = h4;
        while (cur.length < groupSize) {
            int n = cur.length;
            float[][] next = new float[n * 4][n * 4];
            for (int r0 = 0; r0 < 4; r0++) {
                for (int c0 = 0; c0 < 4; c0++) {
                    float factor = h4[r0][c0];
                    for (int r1 = 0; r1 < n; r1++) {
                        for (int c1 = 0; c1 < n; c1++) {
                            next[r0 * n + r1][c0 * n + c1] = factor * cur[r1][c1];
                        }
                    }
                }
            }
            cur = next;
        }
        return cur;
    }

    private static float[] referenceMultiplyRowByBlockDiag(float[] row, float[][] hBlock) {
        int g = hBlock.length;
        float[] out = new float[row.length];
        for (int base = 0; base < row.length; base += g) {
            for (int c = 0; c < g; c++) {
                double sum = 0.0;
                for (int r = 0; r < g; r++) {
                    sum += row[base + r] * hBlock[r][c];
                }
                out[base + c] = (float) sum;
            }
        }
        return out;
    }

    @Test
    public void fastPathSkipsNonInt8SafetensorsWithZeroPreprocessing() throws Exception {
        File dir = Files.createTempDirectory("st_fastpath_").toFile();
        try {
            List<SynthTensor> list = new ArrayList<>();
            list.add(new SynthTensor("blk.0.weight", "F16", new long[] { 2, 4 }, f16PatternsToLeBytes(new int[] {
                0x3C00, 0x4000, 0x4200, 0x4400, 0xBC00, 0xC000, 0x0000, 0x3800
            })));
            list.add(new SynthTensor("blk.0.bias", "F32", new long[] { 2 }, floatsToLeBytes(new float[] { 0.5f, -0.25f })));
            File in = writeSyntheticSafetensors(dir, "fp16_model.safetensors", null, list);

            SafetensorsInt8Dequantizer.InspectionResult res = SafetensorsInt8Dequantizer.inspect(in);
            assertTrue(res.isSafetensors);
            assertFalse(res.hasInt8Tensors);
            assertEquals(0, res.int8TensorCount);
        } finally {
            deleteRecursive(dir);
        }
    }

    @Test
    public void dequantizesTensorwiseAndPreservesMixedF16Bf16F32AndStripsAuxTensors() throws Exception {
        File dir = Files.createTempDirectory("st_tensorwise_").toFile();
        try {
            byte[] qBytes = new byte[] { -127, -64, -1, 0, 1, 42, 100, 127 };
            float scaleVal = 0.03125f;
            byte[] f16Raw = f16PatternsToLeBytes(new int[] { 0x3C00, 0xC000, 0x3800, 0x4500 });
            byte[] bf16Raw = floatsToBf16Bytes(new float[] { 1.5f, -3.25f });
            byte[] f32Raw = floatsToLeBytes(new float[] { 0.125f, -0.75f, 2.5f, 4.0f });

            Map<String, String> meta = new LinkedHashMap<>();
            meta.put("format", "pt");
            meta.put("_quantization_metadata", "{\"format_version\":\"1.0\",\"layers\":{\"blk.0.proj\":{\"format\":\"int8_tensorwise\"}}}");

            List<SynthTensor> list = new ArrayList<>();
            list.add(new SynthTensor("blk.0.proj.weight", "I8", new long[] { 2, 4 }, qBytes));
            list.add(new SynthTensor("blk.0.proj.weight_scale", "F32", new long[] {}, floatsToLeBytes(new float[] { scaleVal })));
            list.add(new SynthTensor("blk.0.proj.input_scale", "F32", new long[] {}, floatsToLeBytes(new float[] { 1.0f })));
            list.add(comfyQuantTensor("blk.0.proj", "{\"format\":\"int8_tensorwise\"}"));
            list.add(new SynthTensor("blk.0.bias_f16", "F16", new long[] { 4 }, f16Raw));
            list.add(new SynthTensor("blk.0.norm_bf16", "BF16", new long[] { 2 }, bf16Raw));
            list.add(new SynthTensor("blk.0.time_f32", "F32", new long[] { 4 }, f32Raw));

            File in = writeSyntheticSafetensors(dir, "tensorwise.safetensors", meta, list);
            File out = new File(dir, "tensorwise.dequant_bf16.tmp.safetensors");

            List<Integer> progressPcts = new ArrayList<>();
            SafetensorsInt8Dequantizer.InspectionResult insp = SafetensorsInt8Dequantizer.inspect(in);
            assertTrue(insp.hasInt8Tensors);
            assertEquals(1, insp.int8TensorCount);
            assertEquals(3, insp.copiedTensorCount);
            assertEquals(3, insp.droppedAuxTensorCount);
            assertTrue(insp.detectedFormats.contains("int8_tensorwise"));

            SafetensorsInt8Dequantizer.DequantizeSummary summary = SafetensorsInt8Dequantizer.dequantizeToBf16(
                in,
                out,
                insp,
                insp.requiredDiskBytes + 1024L * 1024L,
                (pct, done, total, wb, tb, status) -> progressPcts.add(pct)
            );
            assertTrue(out.isFile());
            assertEquals(1, summary.int8TensorCount);
            assertEquals(3, summary.copiedTensorCount);
            assertEquals(3, summary.droppedAuxTensorCount);
            assertFalse(progressPcts.isEmpty());
            assertEquals(Integer.valueOf(100), progressPcts.get(progressPcts.size() - 1));

            ParsedOutSafetensors parsed = readSafetensors(out);
            assertEquals(0, (8 + parsed.headerLen) % 8);
            assertFalse(parsed.header.containsKey("blk.0.proj.weight_scale"));
            assertFalse(parsed.header.containsKey("blk.0.proj.comfy_quant"));
            assertFalse(parsed.header.containsKey("blk.0.proj.input_scale"));

            @SuppressWarnings("unchecked")
            Map<String, Object> outMeta = (Map<String, Object>) parsed.header.get("__metadata__");
            assertNotNull(outMeta);
            assertEquals("pt", outMeta.get("format"));
            assertFalse(outMeta.containsKey("_quantization_metadata"));

            float[] got = parsed.tensorBf16AsFloat("blk.0.proj.weight");
            assertEquals(qBytes.length, got.length);
            for (int i = 0; i < qBytes.length; i++) {
                float expected = SafetensorsInt8Dequantizer.bf16ToFloat(
                    SafetensorsInt8Dequantizer.floatToBf16Bits(qBytes[i] * scaleVal)
                );
                assertEquals("Mismatch at index " + i, expected, got[i], 0.0f);
            }

            assertArrayEquals(f16Raw, parsed.tensorBytes("blk.0.bias_f16"));
            assertArrayEquals(bf16Raw, parsed.tensorBytes("blk.0.norm_bf16"));
            assertArrayEquals(f32Raw, parsed.tensorBytes("blk.0.time_f32"));
        } finally {
            deleteRecursive(dir);
        }
    }

    @Test
    public void dequantizesPerRowPerChannelAndScaleVariants() throws Exception {
        File dir = Files.createTempDirectory("st_rowwise_").toFile();
        try {
            // 1) 2D [3, 4] with scale_weight [3, 1] F32
            byte[] w1 = new byte[] {
                10, -20, 30, -40,
                50, -60, 70, -80,
                -127, 0, 64, 127
            };
            float[] s1 = new float[] { 0.01f, 0.02f, 0.005f };

            // 2) 2D [2, 4] with weight_scale_inv [2] BF16
            byte[] w2 = new byte[] { -100, 25, -50, 125, 12, -12, 60, -60 };
            float[] s2 = new float[] { 0.0625f, 0.25f };

            // 3) 4D Conv2d [2, 1, 2, 2] with weight_scale [2, 1, 1, 1] F16 (0.5 = 0x3800, 0.25 = 0x3400)
            byte[] w3 = new byte[] { 2, -4, 6, -8, 12, -16, 20, -24 };
            int[] s3Half = new int[] { 0x3800, 0x3400 };
            float[] s3 = new float[] { 0.5f, 0.25f };

            List<SynthTensor> list = new ArrayList<>();
            list.add(new SynthTensor("layer1.weight", "I8", new long[] { 3, 4 }, w1));
            list.add(new SynthTensor("layer1.scale_weight", "F32", new long[] { 3, 1 }, floatsToLeBytes(s1)));
            list.add(new SynthTensor("layer2.weight", "I8", new long[] { 2, 4 }, w2));
            list.add(new SynthTensor("layer2.weight_scale_inv", "BF16", new long[] { 2 }, floatsToBf16Bytes(s2)));
            list.add(new SynthTensor("conv.weight", "I8", new long[] { 2, 1, 2, 2 }, w3));
            list.add(new SynthTensor("conv.weight_scale", "F16", new long[] { 2, 1, 1, 1 }, f16PatternsToLeBytes(s3Half)));

            File in = writeSyntheticSafetensors(dir, "rowwise.safetensors", null, list);
            File out = new File(dir, "rowwise.dequant_bf16.tmp.safetensors");

            SafetensorsInt8Dequantizer.InspectionResult insp = SafetensorsInt8Dequantizer.inspect(in);
            assertEquals(3, insp.int8TensorCount);
            assertEquals(3, insp.droppedAuxTensorCount);
            SafetensorsInt8Dequantizer.dequantizeToBf16(in, out, insp, 100L * 1024L * 1024L, null);

            ParsedOutSafetensors parsed = readSafetensors(out);
            assertFalse(parsed.header.containsKey("layer1.scale_weight"));
            assertFalse(parsed.header.containsKey("layer2.weight_scale_inv"));
            assertFalse(parsed.header.containsKey("conv.weight_scale"));

            float[] g1 = parsed.tensorBf16AsFloat("layer1.weight");
            for (int r = 0; r < 3; r++) {
                for (int c = 0; c < 4; c++) {
                    int idx = r * 4 + c;
                    float exp = SafetensorsInt8Dequantizer.bf16ToFloat(SafetensorsInt8Dequantizer.floatToBf16Bits(w1[idx] * s1[r]));
                    assertEquals(exp, g1[idx], 0.0f);
                }
            }

            float[] g2 = parsed.tensorBf16AsFloat("layer2.weight");
            for (int r = 0; r < 2; r++) {
                for (int c = 0; c < 4; c++) {
                    int idx = r * 4 + c;
                    float exp = SafetensorsInt8Dequantizer.bf16ToFloat(SafetensorsInt8Dequantizer.floatToBf16Bits(w2[idx] * s2[r]));
                    assertEquals(exp, g2[idx], 0.0f);
                }
            }

            float[] g3 = parsed.tensorBf16AsFloat("conv.weight");
            for (int ch = 0; ch < 2; ch++) {
                for (int j = 0; j < 4; j++) {
                    int idx = ch * 4 + j;
                    float exp = SafetensorsInt8Dequantizer.bf16ToFloat(SafetensorsInt8Dequantizer.floatToBf16Bits(w3[idx] * s3[ch]));
                    assertEquals(exp, g3[idx], 0.0f);
                }
            }
        } finally {
            deleteRecursive(dir);
        }
    }

    @Test
    public void dequantizesInt8Blockwise2DAnd1DGroupwiseAndCeilTiles() throws Exception {
        File dir = Files.createTempDirectory("st_blockwise_").toFile();
        try {
            Random rng = new Random(42L);

            // 1) 2D tile blockwise [16, 24] with block_size=8 -> scale [2, 3]
            int n1 = 16, k1 = 24, bs1 = 8;
            byte[] w1 = new byte[n1 * k1];
            rng.nextBytes(w1);
            float[] s1 = new float[] { 0.01f, 0.02f, 0.03f, 0.04f, 0.05f, 0.06f };

            // 2) 2D ceil tile blockwise [10, 18] with block_size=8 -> scale [2, 3]
            int n2 = 10, k2 = 18, bs2 = 8;
            byte[] w2 = new byte[n2 * k2];
            rng.nextBytes(w2);
            float[] s2 = new float[] { 0.015f, 0.025f, 0.035f, 0.045f, 0.055f, 0.065f };

            // 3) 1D row-groupwise [4, 16] with group_size=4 -> scale [4, 4] (no comfy_quant)
            int n3 = 4, k3 = 16, g3 = 4;
            byte[] w3 = new byte[n3 * k3];
            rng.nextBytes(w3);
            float[] s3 = new float[n3 * (k3 / g3)];
            for (int i = 0; i < s3.length; i++) s3[i] = 0.005f * (i + 1);

            List<SynthTensor> list = new ArrayList<>();
            list.add(new SynthTensor("b2d.weight", "I8", new long[] { n1, k1 }, w1));
            list.add(new SynthTensor("b2d.weight_scale", "F32", new long[] { 2, 3 }, floatsToLeBytes(s1)));
            list.add(comfyQuantTensor("b2d", "{\"format\":\"int8_blockwise\",\"group_size\":8}"));

            list.add(new SynthTensor("bceil.weight", "I8", new long[] { n2, k2 }, w2));
            list.add(new SynthTensor("bceil.weight_scale", "F32", new long[] { 2, 3 }, floatsToLeBytes(s2)));
            list.add(comfyQuantTensor("bceil", "{\"format\":\"int8_blockwise\",\"block_size\":8}"));

            list.add(new SynthTensor("b1d.weight", "I8", new long[] { n3, k3 }, w3));
            list.add(new SynthTensor("b1d.weight_scale", "F32", new long[] { n3, k3 / g3 }, floatsToLeBytes(s3)));

            File in = writeSyntheticSafetensors(dir, "blockwise.safetensors", null, list);
            File out = new File(dir, "blockwise.dequant_bf16.tmp.safetensors");

            SafetensorsInt8Dequantizer.InspectionResult insp = SafetensorsInt8Dequantizer.inspect(in);
            assertTrue(insp.detectedFormats.contains("int8_blockwise"));
            SafetensorsInt8Dequantizer.dequantizeToBf16(in, out, insp, 100L * 1024L * 1024L, null);

            ParsedOutSafetensors parsed = readSafetensors(out);
            assertFalse(parsed.header.containsKey("b2d.comfy_quant"));
            assertFalse(parsed.header.containsKey("b2d.weight_scale"));
            assertFalse(parsed.header.containsKey("bceil.comfy_quant"));
            assertFalse(parsed.header.containsKey("bceil.weight_scale"));
            assertFalse(parsed.header.containsKey("b1d.weight_scale"));

            float[] out1 = parsed.tensorBf16AsFloat("b2d.weight");
            for (int r = 0; r < n1; r++) {
                for (int c = 0; c < k1; c++) {
                    float scale = s1[(r / bs1) * 3 + (c / bs1)];
                    float exp = SafetensorsInt8Dequantizer.bf16ToFloat(SafetensorsInt8Dequantizer.floatToBf16Bits(w1[r * k1 + c] * scale));
                    assertEquals(exp, out1[r * k1 + c], 0.0f);
                }
            }

            float[] out2 = parsed.tensorBf16AsFloat("bceil.weight");
            for (int r = 0; r < n2; r++) {
                for (int c = 0; c < k2; c++) {
                    float scale = s2[(r / bs2) * 3 + (c / bs2)];
                    float exp = SafetensorsInt8Dequantizer.bf16ToFloat(SafetensorsInt8Dequantizer.floatToBf16Bits(w2[r * k2 + c] * scale));
                    assertEquals(exp, out2[r * k2 + c], 0.0f);
                }
            }

            float[] out3 = parsed.tensorBf16AsFloat("b1d.weight");
            for (int r = 0; r < n3; r++) {
                for (int c = 0; c < k3; c++) {
                    float scale = s3[r * (k3 / g3) + (c / g3)];
                    float exp = SafetensorsInt8Dequantizer.bf16ToFloat(SafetensorsInt8Dequantizer.floatToBf16Bits(w3[r * k3 + c] * scale));
                    assertEquals(exp, out3[r * k3 + c], 0.0f);
                }
            }
        } finally {
            deleteRecursive(dir);
        }
    }

    @Test
    public void dequantizesInt8ConvrotMatchesReferenceHadamardInverseAcrossGroupSizes() throws Exception {
        File dir = Files.createTempDirectory("st_convrot_").toFile();
        try {
            int[] groups = new int[] { 4, 16, 64, 256 };
            Random rng = new Random(1337L);

            for (int g : groups) {
                int rows = 3;
                int cols = g * 2;
                float[][] hRef = buildReferenceRegularHadamard(g);

                float[] origW = new float[rows * cols];
                byte[] qRot = new byte[rows * cols];
                float[] rowScales = new float[rows];

                for (int r = 0; r < rows; r++) {
                    float[] row = new float[cols];
                    for (int c = 0; c < cols; c++) {
                        // Inject realistic outliers to exercise Hadamard spreading
                        float v = (float) rng.nextGaussian() * 0.5f;
                        if (c == 0) v = 6.0f * (r + 1);
                        row[c] = v;
                        origW[r * cols + c] = v;
                    }
                    float[] rotated = referenceMultiplyRowByBlockDiag(row, hRef);
                    float amax = 0.0f;
                    for (float v : rotated) amax = Math.max(amax, Math.abs(v));
                    float scale = amax / 127.0f;
                    rowScales[r] = scale;
                    for (int c = 0; c < cols; c++) {
                        int q = Math.round(rotated[c] / scale);
                        q = Math.max(-127, Math.min(127, q));
                        qRot[r * cols + c] = (byte) q;
                    }
                }

                // Omit convrot_groupsize for g==256 to also test default=256 behavior
                String comfyJson = (g == 256)
                    ? "{\"format\":\"int8_tensorwise\",\"convrot\":true}"
                    : ("{\"format\":\"int8_tensorwise\",\"convrot\":true,\"convrot_groupsize\":" + g + "}");

                List<SynthTensor> list = new ArrayList<>();
                list.add(new SynthTensor("dit.attn.weight", "I8", new long[] { rows, cols }, qRot));
                list.add(new SynthTensor("dit.attn.weight_scale", "F32", new long[] { rows, 1 }, floatsToLeBytes(rowScales)));
                list.add(comfyQuantTensor("dit.attn", comfyJson));

                File in = writeSyntheticSafetensors(dir, "convrot_h" + g + ".safetensors", null, list);
                File out = new File(dir, "convrot_h" + g + ".dequant_bf16.tmp.safetensors");

                SafetensorsInt8Dequantizer.InspectionResult insp = SafetensorsInt8Dequantizer.inspect(in);
                assertTrue(insp.detectedFormats.contains("int8_convrot_h" + g));
                SafetensorsInt8Dequantizer.dequantizeToBf16(in, out, insp, 100L * 1024L * 1024L, null);

                ParsedOutSafetensors parsed = readSafetensors(out);
                assertFalse(parsed.header.containsKey("dit.attn.comfy_quant"));
                assertFalse(parsed.header.containsKey("dit.attn.weight_scale"));

                float[] restored = parsed.tensorBf16AsFloat("dit.attn.weight");
                assertEquals(origW.length, restored.length);

                double dot = 0.0, normA = 0.0, normB = 0.0, sqErr = 0.0;
                double rawRotSqErr = 0.0;
                for (int i = 0; i < origW.length; i++) {
                    double a = origW[i];
                    double b = restored[i];
                    dot += a * b;
                    normA += a * a;
                    normB += b * b;
                    sqErr += (a - b) * (a - b);
                    double rawDeq = qRot[i] * rowScales[i / cols];
                    rawRotSqErr += (a - rawDeq) * (a - rawDeq);
                }
                double cosSim = dot / (Math.sqrt(normA) * Math.sqrt(normB));
                double relRmse = Math.sqrt(sqErr / normA);
                double rawRelRmse = Math.sqrt(rawRotSqErr / normA);

                assertTrue("ConvRot H" + g + " cosine sim too low: " + cosSim, cosSim > 0.999);
                assertTrue("ConvRot H" + g + " relRMSE too high: " + relRmse, relRmse < 0.03);
                assertTrue("Expected unrotated error >> restored error for H" + g, rawRelRmse > 0.5);
            }
        } finally {
            deleteRecursive(dir);
        }
    }

    @Test
    public void rejectsUnsupportedInt8FormatsWithoutCreatingCorruptOutput() throws Exception {
        File dir = Files.createTempDirectory("st_reject_").toFile();
        try {
            // 1) w6a8_int8
            List<SynthTensor> w6a8 = new ArrayList<>();
            w6a8.add(new SynthTensor("m.weight", "I8", new long[] { 4, 24 }, new byte[96]));
            w6a8.add(new SynthTensor("m.weight_s_channel", "F32", new long[] { 4 }, floatsToLeBytes(new float[] { 1, 1, 1, 1 })));
            w6a8.add(new SynthTensor("m.weight_s_rel", "F32", new long[] { 4, 2 }, floatsToLeBytes(new float[8])));
            w6a8.add(comfyQuantTensor("m", "{\"format\":\"w6a8_int8\",\"group_size\":16}"));
            assertRejected(writeSyntheticSafetensors(dir, "w6a8.safetensors", null, w6a8), "w6a8");

            // 2) convrot_w4a4
            List<SynthTensor> w4a4 = new ArrayList<>();
            w4a4.add(new SynthTensor("m.weight", "I8", new long[] { 4, 32 }, new byte[128]));
            w4a4.add(new SynthTensor("m.weight_scale", "F32", new long[] { 4 }, floatsToLeBytes(new float[] { 1, 1, 1, 1 })));
            w4a4.add(comfyQuantTensor("m", "{\"format\":\"convrot_w4a4\"}"));
            assertRejected(writeSyntheticSafetensors(dir, "w4a4.safetensors", null, w4a4), "convrot_w4a4");

            // 3) Missing scale tensor
            List<SynthTensor> noScale = new ArrayList<>();
            noScale.add(new SynthTensor("m.weight", "I8", new long[] { 4, 8 }, new byte[32]));
            assertRejected(writeSyntheticSafetensors(dir, "missing_scale.safetensors", null, noScale), "누락");

            // 4) Asymmetric zero_point
            List<SynthTensor> asym = new ArrayList<>();
            asym.add(new SynthTensor("m.weight", "I8", new long[] { 4, 8 }, new byte[32]));
            asym.add(new SynthTensor("m.weight_scale", "F32", new long[] { 4 }, floatsToLeBytes(new float[] { 1, 1, 1, 1 })));
            asym.add(new SynthTensor("m.weight_zero_point", "I8", new long[] { 4 }, new byte[4]));
            assertRejected(writeSyntheticSafetensors(dir, "asym.safetensors", null, asym), "zero_point");

            // 5) Invalid convrot_groupsize (128 is not power of 4)
            List<SynthTensor> badConvrot = new ArrayList<>();
            badConvrot.add(new SynthTensor("m.weight", "I8", new long[] { 2, 128 }, new byte[256]));
            badConvrot.add(new SynthTensor("m.weight_scale", "F32", new long[] { 2 }, floatsToLeBytes(new float[] { 1, 1 })));
            badConvrot.add(comfyQuantTensor("m", "{\"format\":\"int8_tensorwise\",\"convrot\":true,\"convrot_groupsize\":128}"));
            assertRejected(writeSyntheticSafetensors(dir, "bad_convrot.safetensors", null, badConvrot), "convrot_groupsize");

            // 6) Incompatible scale shape
            List<SynthTensor> badShape = new ArrayList<>();
            badShape.add(new SynthTensor("m.weight", "I8", new long[] { 4, 8 }, new byte[32]));
            badShape.add(new SynthTensor("m.weight_scale", "F32", new long[] { 3, 3 }, floatsToLeBytes(new float[9])));
            assertRejected(writeSyntheticSafetensors(dir, "bad_shape.safetensors", null, badShape), "shape");
        } finally {
            deleteRecursive(dir);
        }
    }

    @Test
    public void checksDiskSpaceAndCleansUpTempFileOnFailureOrCancellation() throws Exception {
        File dir = Files.createTempDirectory("st_cleanup_").toFile();
        try {
            // 1) Insufficient disk space -> fails before creating output file
            List<SynthTensor> ok = new ArrayList<>();
            ok.add(new SynthTensor("m.weight", "I8", new long[] { 8, 16 }, new byte[128]));
            ok.add(new SynthTensor("m.weight_scale", "F32", new long[] {}, floatsToLeBytes(new float[] { 0.05f })));
            File in = writeSyntheticSafetensors(dir, "space.safetensors", null, ok);
            File out = new File(dir, "space.dequant_bf16.tmp.safetensors");

            SafetensorsInt8Dequantizer.InspectionResult insp = SafetensorsInt8Dequantizer.inspect(in);
            try {
                SafetensorsInt8Dequantizer.dequantizeToBf16(in, out, insp, insp.requiredDiskBytes - 1L, null);
                fail("Expected InsufficientDiskSpaceException");
            } catch (SafetensorsInt8Dequantizer.InsufficientDiskSpaceException expected) {
                assertTrue(expected.getMessage().contains("공간이 부족"));
            }
            assertFalse("Temp file must not exist after disk space rejection", out.exists());

            // 2) NaN scale during streaming -> deletes partial temp file
            List<SynthTensor> nanList = new ArrayList<>();
            nanList.add(new SynthTensor("m.weight", "I8", new long[] { 4, 8 }, new byte[32]));
            nanList.add(new SynthTensor("m.weight_scale", "F32", new long[] {}, floatsToLeBytes(new float[] { Float.NaN })));
            File nanIn = writeSyntheticSafetensors(dir, "nan.safetensors", null, nanList);
            File nanOut = new File(dir, "nan.dequant_bf16.tmp.safetensors");
            SafetensorsInt8Dequantizer.InspectionResult nanInsp = SafetensorsInt8Dequantizer.inspect(nanIn);
            try {
                SafetensorsInt8Dequantizer.dequantizeToBf16(nanIn, nanOut, nanInsp, 100L * 1024L * 1024L, null);
                fail("Expected UnsupportedInt8FormatException for NaN scale");
            } catch (SafetensorsInt8Dequantizer.UnsupportedInt8FormatException expected) {
                assertTrue(expected.getMessage().contains("NaN"));
            }
            assertFalse("Temp file must be deleted on NaN failure", nanOut.exists());

            // 3) Thread interruption -> cancels and deletes partial temp file
            File cancelOut = new File(dir, "cancel.dequant_bf16.tmp.safetensors");
            Thread.currentThread().interrupt();
            try {
                SafetensorsInt8Dequantizer.dequantizeToBf16(in, cancelOut, insp, 100L * 1024L * 1024L, null);
                fail("Expected IOException on cancellation");
            } catch (IOException expected) {
                assertTrue(expected.getMessage().contains("취소"));
            } finally {
                Thread.interrupted(); // clear interrupt flag
            }
            assertFalse("Temp file must be deleted on cancellation", cancelOut.exists());
        } finally {
            deleteRecursive(dir);
        }
    }

    @Test
    public void streamsLargeMultiChunkTensorAndNestedComfyParamsAndFileQuantMetadata() throws Exception {
        File dir = Files.createTempDirectory("st_large_stream_").toFile();
        try {
            // Single tensor > DEQUANT_CHUNK_ELEMS (512*1024 = 524,288) to verify chunk boundary continuity
            int rows = 16;
            int cols = 40960; // 16 * 40960 = 655,360 elements > 524,288
            byte[] bigW = new byte[rows * cols];
            for (int i = 0; i < bigW.length; i++) {
                bigW[i] = (byte) ((i % 251) - 125);
            }
            float bigScale = 0.015625f;

            // Nested params convrot (H16)
            int crRows = 2, crCols = 32;
            float[][] h16 = buildReferenceRegularHadamard(16);
            float[] origCr = new float[crRows * crCols];
            byte[] qCr = new byte[crRows * crCols];
            float[] sCr = new float[crRows];
            for (int r = 0; r < crRows; r++) {
                float[] row = new float[crCols];
                for (int c = 0; c < crCols; c++) {
                    row[c] = (c == 0 ? 5.0f : ((c - 16) * 0.1f)) * (r == 0 ? 1.0f : -1.0f);
                    origCr[r * crCols + c] = row[c];
                }
                float[] rot = referenceMultiplyRowByBlockDiag(row, h16);
                float amax = 0.0f;
                for (float v : rot) amax = Math.max(amax, Math.abs(v));
                sCr[r] = amax / 127.0f;
                for (int c = 0; c < crCols; c++) {
                    qCr[r * crCols + c] = (byte) Math.max(-127, Math.min(127, Math.round(rot[c] / sCr[r])));
                }
            }

            // File-level _quantization_metadata fallback (no .comfy_quant tensor)
            byte[] blkW = new byte[12 * 12];
            for (int i = 0; i < blkW.length; i++) blkW[i] = (byte) ((i % 100) - 50);
            float[] blkS = new float[] { 0.02f, 0.04f, 0.06f, 0.08f };

            Map<String, String> meta = new LinkedHashMap<>();
            meta.put("_quantization_metadata", "{\"format_version\":\"1.0\",\"layers\":{\"meta_blk\":{\"format\":\"int8_blockwise\",\"group_size\":8}}}");

            List<SynthTensor> list = new ArrayList<>();
            list.add(new SynthTensor("big.weight", "I8", new long[] { rows, cols }, bigW));
            list.add(new SynthTensor("big.weight_scale", "F32", new long[] { 1 }, floatsToLeBytes(new float[] { bigScale })));
            list.add(new SynthTensor("nested_cr.weight", "I8", new long[] { crRows, crCols }, qCr));
            list.add(new SynthTensor("nested_cr.weight_scale", "F32", new long[] { crRows, 1 }, floatsToLeBytes(sCr)));
            list.add(comfyQuantTensor("nested_cr", "{\"format\":\"int8_tensorwise\",\"params\":{\"convrot\":true,\"convrot_groupsize\":16}}"));
            list.add(new SynthTensor("meta_blk.weight", "I8", new long[] { 12, 12 }, blkW));
            list.add(new SynthTensor("meta_blk.weight_scale", "F32", new long[] { 2, 2 }, floatsToLeBytes(blkS)));

            File in = writeSyntheticSafetensors(dir, "large_multi.safetensors", meta, list);
            File out = new File(dir, "large_multi.dequant_bf16.tmp.safetensors");

            SafetensorsInt8Dequantizer.InspectionResult insp = SafetensorsInt8Dequantizer.inspect(in);
            assertEquals(3, insp.int8TensorCount);
            SafetensorsInt8Dequantizer.dequantizeToBf16(in, out, insp, insp.requiredDiskBytes + 1024L * 1024L, null);

            ParsedOutSafetensors parsed = readSafetensors(out);
            float[] gotBig = parsed.tensorBf16AsFloat("big.weight");
            assertEquals(bigW.length, gotBig.length);
            int[] sampleIdx = new int[] { 0, 1, 524287, 524288, 524289, bigW.length - 1 };
            for (int idx : sampleIdx) {
                float exp = SafetensorsInt8Dequantizer.bf16ToFloat(SafetensorsInt8Dequantizer.floatToBf16Bits(bigW[idx] * bigScale));
                assertEquals("Chunk boundary mismatch at " + idx, exp, gotBig[idx], 0.0f);
            }

            float[] gotCr = parsed.tensorBf16AsFloat("nested_cr.weight");
            for (int i = 0; i < origCr.length; i++) {
                assertEquals("Nested params convrot mismatch at " + i, origCr[i], gotCr[i], 0.15f);
            }

            float[] gotBlk = parsed.tensorBf16AsFloat("meta_blk.weight");
            for (int r = 0; r < 12; r++) {
                for (int c = 0; c < 12; c++) {
                    float s = blkS[(r / 8) * 2 + (c / 8)];
                    float exp = SafetensorsInt8Dequantizer.bf16ToFloat(SafetensorsInt8Dequantizer.floatToBf16Bits(blkW[r * 12 + c] * s));
                    assertEquals(exp, gotBlk[r * 12 + c], 0.0f);
                }
            }
        } finally {
            deleteRecursive(dir);
        }
    }

    private static void assertRejected(File inputFile, String expectedMsgFragment) throws IOException {
        try {
            SafetensorsInt8Dequantizer.inspect(inputFile);
            fail("Expected UnsupportedInt8FormatException for " + inputFile.getName());
        } catch (SafetensorsInt8Dequantizer.UnsupportedInt8FormatException expected) {
            assertTrue(
                "Error message did not contain '" + expectedMsgFragment + "': " + expected.getMessage(),
                expected.getMessage().toLowerCase().contains(expectedMsgFragment.toLowerCase())
            );
        }
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        File[] children = f.listFiles();
        if (children != null) {
            for (File c : children) deleteRecursive(c);
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}
