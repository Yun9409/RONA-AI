package com.korastudio.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class ModelFileIntegrityValidatorTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private File writeSafetensorsFile(String name, String headerJson, int payloadBytes) throws IOException {
        File f = tmp.newFile(name);
        byte[] headerBytes = headerJson.getBytes(StandardCharsets.UTF_8);
        ByteBuffer lenBuf = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN);
        lenBuf.putLong(headerBytes.length);
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(lenBuf.array());
            fos.write(headerBytes);
            if (payloadBytes > 0) {
                fos.write(new byte[payloadBytes]);
            }
        }
        return f;
    }

    @Test
    public void acceptsValidDiffusionSafetensorsFile() throws IOException {
        String header = "{"
            + "\"__metadata__\":{\"format\":\"pt\"},"
            + "\"double_blocks.0.img_attn.qkv.weight\":{\"dtype\":\"BF16\",\"shape\":[4,4],\"data_offsets\":[0,32]},"
            + "\"final_layer.linear.weight\":{\"dtype\":\"BF16\",\"shape\":[4,4],\"data_offsets\":[32,64]}"
            + "}";
        File f = writeSafetensorsFile("flux2_klein.safetensors", header, 64);

        ModelFileIntegrityValidator.ValidationResult res =
            ModelFileIntegrityValidator.validateDownloadedModelFile(f, "checkpoints");
        assertTrue(res.errorMessage, res.valid);
        assertFalse(ModelFileIntegrityValidator.isLikelyTruncatedModelHeader(f));
    }

    @Test
    public void rejectsTruncatedSafetensorsFileWhenDataOffsetsExceedFileLength() throws IOException {
        String header = "{"
            + "\"double_blocks.0.img_attn.qkv.weight\":{\"dtype\":\"BF16\",\"shape\":[4,4],\"data_offsets\":[0,32]},"
            + "\"final_layer.linear.weight\":{\"dtype\":\"BF16\",\"shape\":[4,4],\"data_offsets\":[32,2048]}"
            + "}";
        // Only write 100 payload bytes instead of 2048
        File f = writeSafetensorsFile("truncated_model.safetensors", header, 100);

        ModelFileIntegrityValidator.ValidationResult res =
            ModelFileIntegrityValidator.validateDownloadedModelFile(f, "checkpoints");
        assertFalse(res.valid);
        assertTrue(res.deleteCorruptFile);
        assertTrue(res.errorMessage.contains("파일이 중간에 잘렸습니다"));
    }

    @Test
    public void rejectsTextEncoderMisclassifiedAsCheckpointButAllowsInEncodersCategory() throws IOException {
        String clipHeader = "{"
            + "\"text_model.embeddings.token_embedding.weight\":{\"dtype\":\"F16\",\"shape\":[4,4],\"data_offsets\":[0,32]},"
            + "\"text_model.encoder.layers.0.self_attn.q_proj.weight\":{\"dtype\":\"F16\",\"shape\":[4,4],\"data_offsets\":[32,64]}"
            + "}";
        File clipFile = writeSafetensorsFile("clip_l.safetensors", clipHeader, 64);

        ModelFileIntegrityValidator.ValidationResult blocked =
            ModelFileIntegrityValidator.validateDownloadedModelFile(clipFile, "checkpoints");
        assertFalse(blocked.valid);
        assertTrue(blocked.deleteCorruptFile);
        assertEquals(
            "이미지 생성 본체 모델이 아닌 텍스트 인코더 파일입니다. 인코더 슬롯에 등록해 주세요.",
            blocked.errorMessage
        );

        ModelFileIntegrityValidator.ValidationResult allowedInEncoders =
            ModelFileIntegrityValidator.validateDownloadedModelFile(clipFile, "encoders");
        assertTrue(allowedInEncoders.errorMessage, allowedInEncoders.valid);

        // Pure Qwen LLM text encoder in checkpoints must also be blocked
        String llmHeader = "{"
            + "\"model.embed_tokens.weight\":{\"dtype\":\"BF16\",\"shape\":[4,4],\"data_offsets\":[0,32]},"
            + "\"model.layers.0.self_attn.q_proj.weight\":{\"dtype\":\"BF16\",\"shape\":[4,4],\"data_offsets\":[32,64]},"
            + "\"model.norm.weight\":{\"dtype\":\"BF16\",\"shape\":[4],\"data_offsets\":[64,72]}"
            + "}";
        File llmFile = writeSafetensorsFile("qwen3_text_encoder.safetensors", llmHeader, 72);
        ModelFileIntegrityValidator.ValidationResult blockedLlm =
            ModelFileIntegrityValidator.validateDownloadedModelFile(llmFile, "checkpoints");
        assertFalse(blockedLlm.valid);
        assertTrue(blockedLlm.errorMessage.contains("텍스트 인코더"));
    }

    @Test
    public void validatesGgufMagicAndMinimumSize() throws IOException {
        File validGguf = tmp.newFile("valid.gguf");
        try (FileOutputStream fos = new FileOutputStream(validGguf)) {
            fos.write(new byte[] { 'G', 'G', 'U', 'F' });
            fos.write(new byte[32]);
        }
        assertTrue(ModelFileIntegrityValidator.validateDownloadedModelFile(validGguf, "checkpoints").valid);
        assertFalse(ModelFileIntegrityValidator.isLikelyTruncatedModelHeader(validGguf));

        File badMagic = tmp.newFile("bad_magic.gguf");
        try (FileOutputStream fos = new FileOutputStream(badMagic)) {
            fos.write("HTML<!DOCTYPE html>not a gguf file".getBytes(StandardCharsets.UTF_8));
        }
        ModelFileIntegrityValidator.ValidationResult badRes =
            ModelFileIntegrityValidator.validateDownloadedModelFile(badMagic, "checkpoints");
        assertFalse(badRes.valid);
        assertTrue(badRes.deleteCorruptFile);
        assertTrue(ModelFileIntegrityValidator.isLikelyTruncatedModelHeader(badMagic));

        File tooShort = tmp.newFile("short.gguf");
        try (FileOutputStream fos = new FileOutputStream(tooShort)) {
            fos.write(new byte[] { 'G', 'G', 'U', 'F', 1, 2, 3, 4 });
        }
        assertFalse(ModelFileIntegrityValidator.validateDownloadedModelFile(tooShort, "checkpoints").valid);
        assertTrue(ModelFileIntegrityValidator.isLikelyTruncatedModelHeader(tooShort));
    }

    @Test
    public void detectsFlatColorAndBlankPixelsAccurately() {
        int[] solidBlack = new int[64];
        for (int i = 0; i < solidBlack.length; i++) solidBlack[i] = 0xFF000000;
        assertTrue(ModelFileIntegrityValidator.isFlatColorPixels(solidBlack));

        int[] nearFlatGray = new int[64];
        for (int i = 0; i < nearFlatGray.length; i++) {
            int v = 128 + (i % 3); // span = 2 -> still flat
            nearFlatGray[i] = 0xFF000000 | (v << 16) | (v << 8) | v;
        }
        assertTrue(ModelFileIntegrityValidator.isFlatColorPixels(nearFlatGray));

        int[] normalImage = new int[64];
        for (int i = 0; i < normalImage.length; i++) {
            int r = (i * 4) & 0xFF;
            int g = (i * 2) & 0xFF;
            int b = 200;
            normalImage[i] = 0xFF000000 | (r << 16) | (g << 8) | b;
        }
        assertFalse(ModelFileIntegrityValidator.isFlatColorPixels(normalImage));
    }

    @Test
    public void parsesHttpContentRangeTotalBytes() {
        assertEquals(1048576L, ModelFileIntegrityValidator.parseContentRangeTotal("bytes 524288-1048575/1048576"));
        assertEquals(2048L, ModelFileIntegrityValidator.parseContentRangeTotal("bytes */2048"));
        assertEquals(-1L, ModelFileIntegrityValidator.parseContentRangeTotal("bytes 0-100/*"));
        assertEquals(-1L, ModelFileIntegrityValidator.parseContentRangeTotal(null));
    }
}
