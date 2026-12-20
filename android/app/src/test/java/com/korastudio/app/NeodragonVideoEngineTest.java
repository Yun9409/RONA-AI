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
        assertEquals(3, req60.steps);
        assertEquals(1.0f, req60.cfgScale, 1e-5f);
        assertEquals("", req60.negativePrompt);

        NeodragonVideoEngine.Request reqCustom = new NeodragonVideoEngine.Request(
            "test", "i2v", "", "contain_pad", "#000000", 16, 40, 9, 4.5f, "blurry, dark", 123L, "litert_cpu", emptyPaths, null
        );
        assertEquals(9, reqCustom.steps);
        assertEquals(4.5f, reqCustom.cfgScale, 1e-5f);
        assertEquals("blurry, dark", reqCustom.negativePrompt);
    }

    @Test
    public void pyramidStepsAndScheduleSupportBaselineAndMultiStepEuler() {
        int[] s3 = NeodragonVideoEngine.distributeStepsAcrossStages(3);
        assertEquals(1, s3[0]);
        assertEquals(1, s3[1]);
        assertEquals(1, s3[2]);

        int[] s4 = NeodragonVideoEngine.distributeStepsAcrossStages(4);
        assertEquals(1, s4[0]);
        assertEquals(1, s4[1]);
        assertEquals(2, s4[2]);

        int[] s5 = NeodragonVideoEngine.distributeStepsAcrossStages(5);
        assertEquals(1, s5[0]);
        assertEquals(2, s5[1]);
        assertEquals(2, s5[2]);

        int[] s9 = NeodragonVideoEngine.distributeStepsAcrossStages(9);
        assertEquals(3, s9[0]);
        assertEquals(3, s9[1]);
        assertEquals(3, s9[2]);

        int[] sLow = NeodragonVideoEngine.distributeStepsAcrossStages(1);
        assertEquals(1, sLow[0]);
        assertEquals(1, sLow[1]);
        assertEquals(1, sLow[2]);

        NeodragonVideoEngine.PyramidSchedule sched =
            new NeodragonVideoEngine.PyramidSchedule(1000, 3, 1.0 / 3.0);
        for (int s = 0; s < 3; s++) {
            float[] t1 = sched.getStageTimesteps(s, 1);
            float[] sig1 = sched.getStageSigmas(s, 1);
            assertEquals(1, t1.length);
            assertEquals(sched.stageMaxTimesteps[s], t1[0], 1e-5f);
            assertEquals(2, sig1.length);
            assertEquals(1.0f, sig1[0], 1e-5f);
            assertEquals(0.0f, sig1[1], 1e-5f);

            float[] t4 = sched.getStageTimesteps(s, 4);
            float[] sig4 = sched.getStageSigmas(s, 4);
            assertEquals(4, t4.length);
            assertEquals(5, sig4.length);
            assertEquals(1.0f, sig4[0], 1e-5f);
            assertEquals(0.0f, sig4[4], 1e-5f);
            for (int k = 0; k < 3; k++) {
                assertTrue("Timesteps must decrease", t4[k] >= t4[k + 1]);
                assertTrue("Sigmas must strictly decrease", sig4[k] > sig4[k + 1]);
            }
        }
    }

    @Test
    public void multiChunkDriftStabilizationPreventsCollapseAndReplicatesBorderPadding() {
        int w = 64;
        int h = 40;
        int plane = w * h;
        NeodragonVideoEngine.CropRect active = new NeodragonVideoEngine.CropRect(8, 0, 48, 40);

        float[] refFrame = new float[3 * plane];
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                int idx = y * w + x;
                float fx = (float) x / (float) w;
                float fy = (float) y / (float) h;
                refFrame[idx] = -0.25f + 0.50f * fx;              // R
                refFrame[plane + idx] = -0.20f + 0.45f * fy;      // G
                refFrame[2 * plane + idx] = -0.15f + 0.40f * (1f - fx); // B
            }
        }
        NeodragonVideoEngine.replicateEdgePaddingFloat(refFrame, w, h, active);
        // Verify left/right border padding matches active edge exactly
        for (int y = 0; y < h; y++) {
            assertEquals(refFrame[y * w + 8], refFrame[y * w], 1e-6f);
            assertEquals(refFrame[y * w + 55], refFrame[y * w + 63], 1e-6f);
        }

        NeodragonVideoEngine.FrameColorStats refStats =
            NeodragonVideoEngine.computeFrameColorStats(refFrame, w, h, active);

        // Simulate 8 chained chunks with severe compound dark crush + magenta shift + vertical banding
        float[] curFrame = refFrame.clone();
        for (int chunk = 1; chunk <= 8; chunk++) {
            for (int y = 0; y < h; y++) {
                for (int x = 0; x < w; x++) {
                    int idx = y * w + x;
                    float band = ((x % 8) == 0) ? 0.12f : -0.02f;
                    // Simulate shadow crush on G + magenta blowout on R/B
                    curFrame[idx] = curFrame[idx] * 1.18f + 0.10f + band;
                    curFrame[plane + idx] = curFrame[plane + idx] * 0.85f - 0.16f - band;
                    curFrame[2 * plane + idx] = curFrame[2 * plane + idx] * 1.16f + 0.08f + band;
                }
            }
            NeodragonVideoEngine.stabilizeSeedFrameFloat(curFrame, w, h, active, refStats);
            NeodragonVideoEngine.replicateEdgePaddingFloat(curFrame, w, h, active);
        }

        NeodragonVideoEngine.FrameColorStats finalStats =
            NeodragonVideoEngine.computeFrameColorStats(curFrame, w, h, active);
        assertTrue("R mean should not blow out", Math.abs(finalStats.mean[0] - refStats.mean[0]) < 0.25f);
        assertTrue("G mean should not crush to black", Math.abs(finalStats.mean[1] - refStats.mean[1]) < 0.25f);
        assertTrue("B mean should not blow out", Math.abs(finalStats.mean[2] - refStats.mean[2]) < 0.25f);
        assertTrue("Chroma must not neon-oversaturate", finalStats.chromaRms < refStats.chromaRms * 1.6f);
        for (float v : curFrame) {
            assertFalse(Float.isNaN(v));
            assertFalse(Float.isInfinite(v));
            assertTrue(v >= -1.0f && v <= 1.0f);
        }

        // Verify latent channel stabilization & NaN guard
        int c = 16;
        int lPlane = 64;
        float[] refLat = new float[c * lPlane];
        for (int i = 0; i < refLat.length; i++) {
            refLat[i] = (float) Math.sin(i * 0.37) * 0.8f;
        }
        NeodragonVideoEngine.LatentChannelStats refLatStats =
            NeodragonVideoEngine.computeLatentChannelStats(refLat, c, lPlane);
        float[] driftedLat = new float[c * lPlane];
        for (int i = 0; i < driftedLat.length; i++) {
            driftedLat[i] = refLat[i] * 2.8f + 1.5f;
        }
        driftedLat[0] = Float.NaN;
        driftedLat[1] = 25.0f;
        NeodragonVideoEngine.stabilizeLatentUnit(driftedLat, c, lPlane, refLatStats);
        NeodragonVideoEngine.sanitizeLatentForDecode(driftedLat);
        for (float v : driftedLat) {
            assertFalse(Float.isNaN(v));
            assertFalse(Float.isInfinite(v));
            assertTrue("Sanitized latent must stay bounded", Math.abs(v) <= 6.1f);
        }
    }
}
