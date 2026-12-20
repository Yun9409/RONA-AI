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
    public void multiChunkUnlimitedFramesStreamingAndReverseCropWorkCorrectly() throws Exception {
        // Exact ceiling chunk math with NO 49-frame / 6-chunk cap
        assertEquals(1, NeodragonVideoEngine.computeChunkCount(1));
        assertEquals(1, NeodragonVideoEngine.computeChunkCount(8));
        assertEquals(1, NeodragonVideoEngine.computeChunkCount(9));
        assertEquals(2, NeodragonVideoEngine.computeChunkCount(10));
        assertEquals(2, NeodragonVideoEngine.computeChunkCount(17));
        assertEquals(3, NeodragonVideoEngine.computeChunkCount(24));
        assertEquals(4, NeodragonVideoEngine.computeChunkCount(33));
        // 5s x 60fps = 300 frames -> 38 chunks (305 raw frames -> trim last 5 -> exact 300)
        assertEquals(38, NeodragonVideoEngine.computeChunkCount(300));
        assertEquals(305, NeodragonVideoEngine.computeGeneratedFrameCount(300));
        assertEquals(300, NeodragonVideoEngine.snapFrameCount(300));
        // 10s x 60fps = 600 frames -> 75 chunks (601 raw frames -> trim last 1 -> exact 600)
        assertEquals(75, NeodragonVideoEngine.computeChunkCount(600));
        assertEquals(601, NeodragonVideoEngine.computeGeneratedFrameCount(600));
        assertEquals(600, NeodragonVideoEngine.snapFrameCount(600));

        // Verify streaming frame delivery, exact trimming, and O(1) live frame memory (peak <= 1 live bitmap)
        int[] peak300 = new int[1];
        int[] chunks300 = new int[1];
        int written300 = NeodragonVideoEngine.simulateStreamingLoopForTest(300, null, peak300, chunks300);
        assertEquals(300, written300);
        assertEquals(38, chunks300[0]);
        assertTrue("Peak retained frames must stay O(1), got " + peak300[0], peak300[0] <= 2);

        int[] peak600 = new int[1];
        int[] chunks600 = new int[1];
        int written600 = NeodragonVideoEngine.simulateStreamingLoopForTest(600, null, peak600, chunks600);
        assertEquals(600, written600);
        assertEquals(75, chunks600[0]);
        assertTrue("Peak retained frames must stay O(1), got " + peak600[0], peak600[0] <= 2);

        // Verify mid-stream cancellation stops cleanly
        java.util.concurrent.atomic.AtomicBoolean cancelFlag = new java.util.concurrent.atomic.AtomicBoolean(true);
        boolean caughtCancel = false;
        try {
            NeodragonVideoEngine.simulateStreamingLoopForTest(600, cancelFlag, new int[1], new int[1]);
        } catch (NeodragonVideoEngine.CancelledException expected) {
            caughtCancel = true;
        }
        assertTrue(caughtCancel);

        // Verify 1712x1280 (1.34:1) -> internal 512x320 -> reverse-cropped 428x320 (1.34:1)
        NeodragonVideoEngine.FitPlacement padded1712 =
            NeodragonVideoEngine.computeFitPlacement(1712, 1280, 512, 320, false);
        NeodragonVideoEngine.CropRect crop1712 =
            NeodragonVideoEngine.computeReverseCropRect(padded1712, 512, 320);
        assertTrue(crop1712 != null);
        assertEquals(428, crop1712.width);
        assertEquals(320, crop1712.height);
        assertEquals(0, crop1712.width % 2);
        assertEquals(0, crop1712.height % 2);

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
        NeodragonVideoEngine.Request req60 = new NeodragonVideoEngine.Request(
            "test", "i2v", "", "contain_pad", "#000000", 60, 600, 123L, "litert_cpu", emptyPaths, null
        );
        assertEquals(60, req60.fps);
        assertEquals(600, req60.targetFrames);
    }
}
