package com.korastudio.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.Test;

public class SafetensorsDequantizerTest {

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

    private static byte[] floatsToLeBytes(float[] vals) {
        byte[] out = new byte[vals.length * 4];
        for (int i = 0; i < vals.length; i++) {
            int bits = Float.floatToRawIntBits(vals[i]);
            out[i * 4] = (byte) (bits & 0xFF);
            out[i * 4 + 1] = (byte) ((bits >>> 8) & 0xFF);
            out[i * 4 + 2] = (byte) ((bits >>> 16) & 0xFF);
            out[i * 4 + 3] = (byte) ((bits >>> 24) & 0xFF);
        }
        return out;
    }

    private static float[] bf16BytesToFloats(byte[] raw) {
        float[] out = new float[raw.length / 2];
        for (int i = 0; i < out.length; i++) {
            int bits = (raw[i * 2] & 0xFF) | ((raw[i * 2 + 1] & 0xFF) << 8);
            out[i] = SafetensorsInt8Dequantizer.bf16ToFloat(bits);
        }
        return out;
    }

    private static File writeSyntheticSafetensors(
        File dir,
        String fileName,
        Map<String, String> metadata,
        List<SynthTensor> tensors
    ) throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append('{');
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
        long cursor = 0L;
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
            sb.append(cursor);
            sb.append(',');
            sb.append(cursor + t.data.length);
            sb.append("]}");
            cursor += t.data.length;
        }
        sb.append('}');

        byte[] headerBytes = sb.toString().getBytes(StandardCharsets.UTF_8);
        byte[] lenBuf = new byte[8];
        SafetensorsInt8Dequantizer.writeLittleEndianLong(lenBuf, 0, headerBytes.length);

        File out = new File(dir, fileName);
        try (FileOutputStream fos = new FileOutputStream(out)) {
            fos.write(lenBuf);
            fos.write(headerBytes);
            for (SynthTensor t : tensors) {
                fos.write(t.data);
            }
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> readHeader(File f) throws IOException {
        byte[] all = Files.readAllBytes(f.toPath());
        long hLen = SafetensorsInt8Dequantizer.readLittleEndianLong(all, 0);
        String json = new String(all, 8, (int) hLen, StandardCharsets.UTF_8);
        return (Map<String, Object>) SafetensorsInt8Dequantizer.JsonCodec.parse(json);
    }

    @SuppressWarnings("unchecked")
    private static byte[] readTensorBytes(File f, String tensorName) throws IOException {
        byte[] all = Files.readAllBytes(f.toPath());
        long hLen = SafetensorsInt8Dequantizer.readLittleEndianLong(all, 0);
        int dataStart = 8 + (int) hLen;
        String json = new String(all, 8, (int) hLen, StandardCharsets.UTF_8);
        Map<String, Object> hdr = (Map<String, Object>) SafetensorsInt8Dequantizer.JsonCodec.parse(json);
        Map<String, Object> entry = (Map<String, Object>) hdr.get(tensorName);
        assertNotNull("Missing tensor " + tensorName, entry);
        List<Object> offs = (List<Object>) entry.get("data_offsets");
        int b = ((Number) offs.get(0)).intValue();
        int e = ((Number) offs.get(1)).intValue();
        byte[] out = new byte[e - b];
        System.arraycopy(all, dataStart + b, out, 0, out.length);
        return out;
    }

    @Test
    public void fp8E4M3AndE5M2DecodeMatchesStandardValues() {
        // E4M3FN
        assertEquals(0.0f, SafetensorsDequantizer.f8E4M3ToFloat(0x00), 0.0f);
        assertEquals(1.0f, SafetensorsDequantizer.f8E4M3ToFloat(0x38), 0.0f);
        assertEquals(1.5f, SafetensorsDequantizer.f8E4M3ToFloat(0x3C), 0.0f);
        assertEquals(2.0f, SafetensorsDequantizer.f8E4M3ToFloat(0x40), 0.0f);
        assertEquals(-1.0f, SafetensorsDequantizer.f8E4M3ToFloat(0xB8), 0.0f);
        assertEquals(448.0f, SafetensorsDequantizer.f8E4M3ToFloat(0x7E), 0.0f);
        assertEquals(-448.0f, SafetensorsDequantizer.f8E4M3ToFloat(0xFE), 0.0f);
        assertEquals((float) Math.pow(2.0, -9), SafetensorsDequantizer.f8E4M3ToFloat(0x01), 1e-9f);
        assertTrue(Float.isNaN(SafetensorsDequantizer.f8E4M3ToFloat(0x7F)));
        assertTrue(Float.isNaN(SafetensorsDequantizer.f8E4M3ToFloat(0xFF)));

        // E5M2
        assertEquals(0.0f, SafetensorsDequantizer.f8E5M2ToFloat(0x00), 0.0f);
        assertEquals(1.0f, SafetensorsDequantizer.f8E5M2ToFloat(0x3C), 0.0f);
        assertEquals(1.5f, SafetensorsDequantizer.f8E5M2ToFloat(0x3E), 0.0f);
        assertEquals(2.0f, SafetensorsDequantizer.f8E5M2ToFloat(0x40), 0.0f);
        assertEquals(-1.0f, SafetensorsDequantizer.f8E5M2ToFloat(0xBC), 0.0f);
        assertEquals(57344.0f, SafetensorsDequantizer.f8E5M2ToFloat(0x7B), 0.0f);
        assertEquals((float) Math.pow(2.0, -16), SafetensorsDequantizer.f8E5M2ToFloat(0x01), 1e-10f);
        assertEquals(Float.POSITIVE_INFINITY, SafetensorsDequantizer.f8E5M2ToFloat(0x7C), 0.0f);
        assertEquals(Float.NEGATIVE_INFINITY, SafetensorsDequantizer.f8E5M2ToFloat(0xFC), 0.0f);
        assertTrue(Float.isNaN(SafetensorsDequantizer.f8E5M2ToFloat(0x7F)));
    }

    @Test
    public void dequantizesScaledAndUnscaledFp8AndMixedInt8ToBf16() throws Exception {
        File tmpDir = Files.createTempDirectory("rona-fp8-test-").toFile();
        try {
            // E4M3: [1.0, 1.5, -2.0, 0.5]
            byte[] e4m3 = new byte[] { 0x38, 0x3C, (byte) 0xC0, 0x30 };
            // E5M2: [1.0, -1.5, 2.0, 0.5]
            byte[] e5m2 = new byte[] { 0x3C, (byte) 0xBE, 0x40, 0x38 };
            // INT8: [2, -4, 8, -16]
            byte[] i8 = new byte[] { 2, -4, 8, -16 };
            byte[] biasRaw = floatsToLeBytes(new float[] { 0.25f, -0.75f });

            List<SynthTensor> list = new ArrayList<>();
            list.add(new SynthTensor("blk.0.attn.weight", "F8_E4M3", new long[] { 2, 2 }, e4m3));
            list.add(new SynthTensor("blk.0.attn.weight_scale", "F32", new long[] {}, floatsToLeBytes(new float[] { 0.5f })));
            list.add(new SynthTensor("blk.0.attn.input_scale", "F32", new long[] {}, floatsToLeBytes(new float[] { 3.0f })));

            list.add(new SynthTensor("blk.1.mlp.weight", "F8_E5M2", new long[] { 2, 2 }, e5m2));
            list.add(new SynthTensor("blk.1.mlp.scale_weight", "F32", new long[] { 2, 1 }, floatsToLeBytes(new float[] { 2.0f, 0.25f })));

            list.add(new SynthTensor("blk.2.unscaled.weight", "F8_E4M3", new long[] { 2, 2 }, e4m3));

            list.add(new SynthTensor("blk.3.i8.weight", "I8", new long[] { 2, 2 }, i8));
            list.add(new SynthTensor("blk.3.i8.weight_scale", "F32", new long[] {}, floatsToLeBytes(new float[] { 0.25f })));

            list.add(new SynthTensor("scaled_fp8", "F8_E4M3", new long[] { 2 }, new byte[] { 0, 0 }));
            list.add(new SynthTensor("blk.0.attn.bias", "F32", new long[] { 2 }, biasRaw));

            Map<String, String> meta = new LinkedHashMap<>();
            meta.put("format", "pt");

            File inFile = writeSyntheticSafetensors(tmpDir, "moss_v2_fp8.safetensors", meta, list);
            SafetensorsDequantizer.InspectionResult insp = SafetensorsDequantizer.inspect(inFile);

            assertTrue(insp.isSafetensors);
            assertTrue(insp.hasInt8Tensors);
            assertTrue(insp.hasFp8Tensors);
            assertTrue(insp.hasDequantTensors);
            assertEquals(1, insp.int8TensorCount);
            assertEquals(3, insp.fp8TensorCount);
            assertEquals(4, insp.dequantTensorCount);
            assertEquals(1, insp.copiedTensorCount);

            File outFile = new File(tmpDir, "moss_v2_fp8.dequant_bf16.tmp.safetensors");
            SafetensorsDequantizer.DequantizeSummary summary =
                SafetensorsDequantizer.dequantizeToBf16(inFile, outFile, insp, Long.MAX_VALUE, null);

            assertEquals(3, summary.fp8TensorCount);
            assertEquals(1, summary.int8TensorCount);
            assertEquals(4, summary.dequantTensorCount);

            Map<String, Object> outHeader = readHeader(outFile);
            assertNull(outHeader.get("blk.0.attn.weight_scale"));
            assertNull(outHeader.get("blk.0.attn.input_scale"));
            assertNull(outHeader.get("blk.1.mlp.scale_weight"));
            assertNull(outHeader.get("blk.3.i8.weight_scale"));
            assertNull(outHeader.get("scaled_fp8"));

            assertArrayEquals(
                new float[] { 0.5f, 0.75f, -1.0f, 0.25f },
                bf16BytesToFloats(readTensorBytes(outFile, "blk.0.attn.weight")),
                1e-4f
            );
            assertArrayEquals(
                new float[] { 2.0f, -3.0f, 0.5f, 0.125f },
                bf16BytesToFloats(readTensorBytes(outFile, "blk.1.mlp.weight")),
                1e-4f
            );
            assertArrayEquals(
                new float[] { 1.0f, 1.5f, -2.0f, 0.5f },
                bf16BytesToFloats(readTensorBytes(outFile, "blk.2.unscaled.weight")),
                1e-4f
            );
            assertArrayEquals(
                new float[] { 0.5f, -1.0f, 2.0f, -4.0f },
                bf16BytesToFloats(readTensorBytes(outFile, "blk.3.i8.weight")),
                1e-4f
            );
            assertArrayEquals(biasRaw, readTensorBytes(outFile, "blk.0.attn.bias"));
        } finally {
            File[] files = tmpDir.listFiles();
            if (files != null) {
                for (File f : files) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
            //noinspection ResultOfMethodCallIgnored
            tmpDir.delete();
        }
    }

    @Test
    public void bypassesPureFp16SafetensorsWithFastPath() throws Exception {
        File tmpDir = Files.createTempDirectory("rona-fp16-fast-").toFile();
        try {
            List<SynthTensor> list = new ArrayList<>();
            list.add(new SynthTensor("blk.0.weight", "F16", new long[] { 2 }, new byte[] { 0x00, 0x3C, 0x00, 0x40 }));
            File inFile = writeSyntheticSafetensors(tmpDir, "pure_fp16.safetensors", null, list);
            SafetensorsDequantizer.InspectionResult insp = SafetensorsDequantizer.inspect(inFile);
            assertTrue(insp.isSafetensors);
            assertFalse(insp.hasInt8Tensors);
            assertFalse(insp.hasFp8Tensors);
            assertFalse(insp.hasDequantTensors);
        } finally {
            File[] files = tmpDir.listFiles();
            if (files != null) {
                for (File f : files) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
            //noinspection ResultOfMethodCallIgnored
            tmpDir.delete();
        }
    }

    @Test
    public void matchesQuantizationMetadataWithAndWithoutModelDiffusionModelPrefix() throws Exception {
        File tmpDir = Files.createTempDirectory("rona-prefix-meta-test-").toFile();
        try {
            // Case A: tensor has "model.diffusion_model." prefix, _quantization_metadata omits it (ConvRot H4)
            // H4 applied to [1, 1, 1, -1] / 2 -> [2, 0, 0, 0] (using unit row scale 0.5 and q=[2,2,2,-2] -> [1,1,1,-1] -> H4 -> [2,0,0,0])
            byte[] convrotI8 = new byte[] { 2, 2, 2, -2 };
            byte[] convrotScale = floatsToLeBytes(new float[] { 0.5f });

            // Case B: tensor omits "model.diffusion_model." prefix, _quantization_metadata includes it (blockwise 2x2)
            byte[] blockI8 = new byte[] {
                2, 4, 6, 8,
                -2, -4, -6, -8
            };
            byte[] blockScale = floatsToLeBytes(new float[] { 0.5f, 0.25f });

            String quantMetaJson = "{"
                + "\"format_version\":\"1.0\","
                + "\"layers\":{"
                + "\"layers.0.proj.qkv\":{\"format\":\"int8_tensorwise\",\"convrot\":true,\"convrot_groupsize\":4},"
                + "\"model.diffusion_model.layers.1.proj.ffn_down\":{\"format\":\"int8_blockwise\",\"block_size\":2}"
                + "}"
                + "}";

            List<SynthTensor> list = new ArrayList<>();
            list.add(new SynthTensor("model.diffusion_model.layers.0.proj.qkv.weight", "I8", new long[] { 1, 4 }, convrotI8));
            list.add(new SynthTensor("model.diffusion_model.layers.0.proj.qkv.weight_scale", "F32", new long[] {}, convrotScale));
            list.add(new SynthTensor("layers.1.proj.ffn_down.weight", "I8", new long[] { 2, 4 }, blockI8));
            list.add(new SynthTensor("layers.1.proj.ffn_down.weight_scale", "F32", new long[] { 1, 2 }, blockScale));

            Map<String, String> meta = new LinkedHashMap<>();
            meta.put("_quantization_metadata", quantMetaJson);

            File inFile = writeSyntheticSafetensors(tmpDir, "moss_prefix_meta.safetensors", meta, list);
            SafetensorsDequantizer.InspectionResult insp = SafetensorsDequantizer.inspect(inFile);
            assertTrue(insp.hasInt8Tensors);
            assertEquals(2, insp.int8TensorCount);
            assertTrue("Expected int8_convrot_h4 from stripped-prefix metadata", insp.detectedFormats.contains("int8_convrot_h4"));
            assertTrue("Expected int8_blockwise from prefixed metadata", insp.detectedFormats.contains("int8_blockwise"));

            File outFile = new File(tmpDir, "moss_prefix_meta.bf16.safetensors");
            SafetensorsDequantizer.dequantizeToBf16(inFile, outFile, insp, Long.MAX_VALUE, null);

            // H4([1, 1, 1, -1]) = 0.5 * [1+1+1-(-1), 1+1-1+(-1), 1-1+1+(-1), -1+1+1+(-1)] = [2, 0, 0, 0]
            assertArrayEquals(
                new float[] { 2.0f, 0.0f, 0.0f, 0.0f },
                bf16BytesToFloats(readTensorBytes(outFile, "model.diffusion_model.layers.0.proj.qkv.weight")),
                1e-3f
            );
            // Blockwise [2, 4] with block_size=2 and scales [0.5, 0.25]
            assertArrayEquals(
                new float[] { 1.0f, 2.0f, 1.5f, 2.0f, -1.0f, -2.0f, -1.5f, -2.0f },
                bf16BytesToFloats(readTensorBytes(outFile, "layers.1.proj.ffn_down.weight")),
                1e-3f
            );
        } finally {
            File[] files = tmpDir.listFiles();
            if (files != null) {
                for (File f : files) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
            //noinspection ResultOfMethodCallIgnored
            tmpDir.delete();
        }
    }
}
