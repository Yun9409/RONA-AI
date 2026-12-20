package com.korastudio.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class NeodragonVideoEngineTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private File writeUtf8(String name, String content) throws IOException {
        File f = tmp.newFile(name);
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
        }
        return f;
    }

    @Test
    public void clipBpeTokenizerInitializesAndEncodesWithoutUnicodeFlagCrash() throws Exception {
        String vocabJson = "\uFEFF{"
            + "\"a</w>\": 10,"
            + "\"cat</w>\": 11,"
            + "\"c\": 12,"
            + "\"a\": 13,"
            + "\"t</w>\": 14,"
            + "\"at</w>\": 15,"
            + "\"s</w>\": 16,"
            + "\"<|startoftext|>\": 49406,"
            + "\"<|endoftext|>\": 49407"
            + "}";
        String mergesTxt = "\uFEFF#version: 0.2\n"
            + "a t</w>\n"
            + "c at</w>\n";

        File vocabFile = writeUtf8("clip_vocab.json", vocabJson);
        File mergesFile = writeUtf8("clip_merges.txt", mergesTxt);

        NeodragonVideoEngine.ClipBpeTokenizer tok =
            new NeodragonVideoEngine.ClipBpeTokenizer(vocabFile, mergesFile);

        long[] clipL = tok.encodeLong("A cat", NeodragonVideoEngine.ClipBpeTokenizer.PAD_ID_CLIP_L, 77);
        assertEquals(77, clipL.length);
        assertEquals(49406L, clipL[0]);
        assertEquals(10L, clipL[1]); // a</w>
        assertEquals(11L, clipL[2]); // cat</w> merged from c + (a + t</w>)
        assertEquals(49407L, clipL[3]); // EOS
        assertEquals(49407L, clipL[76]); // CLIP-L pad

        long[] clipG = tok.encodeLong("A cat", NeodragonVideoEngine.ClipBpeTokenizer.PAD_ID_CLIP_G, 77);
        assertEquals(49406L, clipG[0]);
        assertEquals(10L, clipG[1]);
        assertEquals(11L, clipG[2]);
        assertEquals(49407L, clipG[3]);
        assertEquals(0L, clipG[76]); // CLIP-G pad
    }

    @Test
    public void fitPlacementConverts832x624FourByThreeTo512x320WithoutDistortion() {
        NeodragonVideoEngine.FitPlacement padded =
            NeodragonVideoEngine.computeFitPlacement(832, 624, 512, 320, false);
        int drawW = padded.dstRight - padded.dstLeft;
        int drawH = padded.dstBottom - padded.dstTop;
        assertEquals(320, drawH);
        assertEquals(427, drawW);
        assertEquals(42, padded.dstLeft);
        assertEquals(0, padded.dstTop);
        // Preserves 4:3 aspect ratio closely (427/320 = 1.334 vs 1.333)
        double srcAspect = 832.0 / 624.0;
        double dstAspect = (double) drawW / (double) drawH;
        assertTrue(Math.abs(srcAspect - dstAspect) < 0.01);

        // Portrait 624x832 -> 512x320 contain pad
        NeodragonVideoEngine.FitPlacement portrait =
            NeodragonVideoEngine.computeFitPlacement(624, 832, 512, 320, false);
        assertEquals(320, portrait.dstBottom - portrait.dstTop);
        assertEquals(240, portrait.dstRight - portrait.dstLeft);

        // Crop mode for 832x624 -> 512x320 crops vertically while filling 512x320
        NeodragonVideoEngine.FitPlacement cropped =
            NeodragonVideoEngine.computeFitPlacement(832, 624, 512, 320, true);
        assertEquals(0, cropped.dstLeft);
        assertEquals(0, cropped.dstTop);
        assertEquals(512, cropped.dstRight);
        assertEquals(320, cropped.dstBottom);
        assertEquals(832, cropped.srcRight - cropped.srcLeft);
        assertEquals(520, cropped.srcBottom - cropped.srcTop);
    }

    @Test
    public void userErrorFormatterNeverLeaksRawJavaClassNames() {
        Throwable rawErr = new NoClassDefFoundError("com.korastudio.app.NeodragonVideoEngine$ClipBpeTokenizer");
        String formatted = NeodragonVideoEngine.formatUserErrorMessage(rawErr);
        assertFalse(formatted.contains("com.korastudio"));
        assertFalse(formatted.contains("$ClipBpeTokenizer"));
        assertTrue(formatted.contains("초기화") || formatted.contains("오류"));

        Throwable wrapped = new IOException("com.korastudio.app.NeodragonVideoEngine$ClipBpeTokenizer");
        String formattedWrapped = NeodragonVideoEngine.formatUserErrorMessage(wrapped);
        assertFalse(formattedWrapped.contains("com.korastudio"));
        assertFalse(formattedWrapped.contains("$ClipBpeTokenizer"));

        Throwable friendly = new IOException("참조 이미지를 디코딩하지 못했습니다.");
        assertEquals("참조 이미지를 디코딩하지 못했습니다.", NeodragonVideoEngine.formatUserErrorMessage(friendly));
    }

    @Test
    public void multiChunkFrameSnapAndReverseCropWorkCorrectly() {
        assertEquals(1, NeodragonVideoEngine.computeChunkCount(9));
        assertEquals(9, NeodragonVideoEngine.snapFrameCount(5));
        assertEquals(17, NeodragonVideoEngine.snapFrameCount(17));
        assertEquals(25, NeodragonVideoEngine.snapFrameCount(24));
        assertEquals(33, NeodragonVideoEngine.snapFrameCount(33));
        assertEquals(49, NeodragonVideoEngine.snapFrameCount(99));

        NeodragonVideoEngine.FitPlacement padded43 =
            NeodragonVideoEngine.computeFitPlacement(832, 624, 512, 320, false);
        NeodragonVideoEngine.CropRect crop43 =
            NeodragonVideoEngine.computeReverseCropRect(padded43, 512, 320);
        assertTrue(crop43 != null);
        assertEquals(0, crop43.width % 2);
        assertEquals(0, crop43.height % 2);
        assertEquals(426, crop43.width);
        assertEquals(320, crop43.height);
        assertTrue(crop43.left >= 42 && crop43.left + crop43.width <= 512);

        NeodragonVideoEngine.FitPlacement exact =
            NeodragonVideoEngine.computeFitPlacement(512, 320, 512, 320, false);
        assertEquals(null, NeodragonVideoEngine.computeReverseCropRect(exact, 512, 320));

        NeodragonVideoEngine.ModelPaths emptyPaths = new NeodragonVideoEngine.ModelPaths(
            "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""
        );
        NeodragonVideoEngine.Request req30 = new NeodragonVideoEngine.Request(
            "test", "i2v", "", "contain_pad", "#000000", 30, 25, 123L, "litert_cpu", emptyPaths, null
        );
        assertEquals(30, req30.fps);
        assertEquals(25, req30.targetFrames);
    }
}
