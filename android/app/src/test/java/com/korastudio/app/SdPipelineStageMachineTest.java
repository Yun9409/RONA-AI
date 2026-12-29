package com.korastudio.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class SdPipelineStageMachineTest {

    @Test
    public void tracksAllFivePipelineStagesAndTimingsWithoutJumpingEarlyToVae() {
        KoraOnDevicePlugin.SdPipelineStageMachine sm = new KoraOnDevicePlugin.SdPipelineStageMachine();

        sm.onLogLine("[INFO] generating image: 'masterpiece'", 1_000L);
        assertEquals("conditioning", sm.currentStage);
        assertTrue(sm.timingCycleOpen);

        sm.onLogLine("[INFO] [KORA-STAGE] stage=conditioning", 1_050L);
        sm.onLogLine("[INFO] [KORA-STAGE] te_ms=1200", 2_250L);
        assertEquals(1_200L, sm.stageTeMs);

        sm.onLogLine("[INFO] [KORA-STAGE] stage=sampling", 2_300L);
        assertEquals("sampling", sm.currentStage);
        sm.onLogLine("  | 4/4 - 1.25s/it", 7_300L);
        assertEquals("sampling", sm.currentStage);
        assertEquals(4, sm.liveStep);
        assertEquals(4, sm.liveTotalSteps);

        // "sampling completed" alone must NOT switch to vae_decode
        sm.onLogLine("[INFO] sampling completed, taking 5.00s", 7_350L);
        assertEquals("sampling", sm.currentStage);
        sm.onLogLine("[INFO] [KORA-STAGE] dit_ms=5000 steps=4", 7_360L);
        assertEquals("sampling", sm.currentStage);
        assertEquals(5_000L, sm.stageDitMs);
        assertEquals(4, sm.stageDitSteps);

        // Hires.fix stage transition & step progress must stay in hires_fix
        sm.onLogLine("[INFO] hires fix: 1152x768 -> 1728x1152", 7_500L);
        assertEquals("hires_fix", sm.currentStage);
        sm.onLogLine("[INFO] hires latent upscale 1.5x", 7_700L);
        assertEquals("hires_fix", sm.currentStage);
        sm.onLogLine("  | 2/4 - 1.50s/it", 10_500L);
        assertEquals("hires_fix", sm.currentStage);
        assertEquals(3_000L, sm.getStageElapsedMs(true, 10_500L));

        // Actual VAE decode marker transitions to vae_decode and finalizes hiresMs
        sm.onLogLine("[INFO] [KORA-STAGE] stage=vae_decode", 12_000L);
        assertEquals("vae_decode", sm.currentStage);
        assertEquals(4_500L, sm.stageHiresMs);

        sm.onLogLine("[INFO] [KORA-STAGE] vae_ms=1500 tiled=0", 13_500L);
        assertEquals("ready", sm.currentStage);
        assertEquals(1_500L, sm.stageVaeMs);
        assertTrue(sm.timingCycleDone);
        assertFalse(sm.timingCycleOpen);
        assertTrue(sm.lastTimingSummary.contains("Hires.fix 4.5s"));
        assertFalse(sm.lastTimingSummary.contains("Upscale"));

        // Auto Upscale / ESRGAN transition preserves TE/DiT/Hires/VAE and adds upscaleMs
        sm.onLogLine("[INFO] upscaling from 1728x1152 with upscaler 4x-UltraSharp", 13_600L);
        assertEquals("upscale", sm.currentStage);
        assertEquals(1_200L, sm.stageTeMs);
        assertEquals(5_000L, sm.stageDitMs);
        assertEquals(4_500L, sm.stageHiresMs);
        assertEquals(1_500L, sm.stageVaeMs);
        assertEquals(1_000L, sm.getStageElapsedMs(true, 14_600L));

        sm.onLogLine("[INFO] upscale completed, taking 2.40s", 16_000L);
        assertEquals("ready", sm.currentStage);
        assertEquals(2_400L, sm.stageUpscaleMs);
        assertEquals(0L, sm.getStageElapsedMs(true, 20_000L));
        assertTrue(sm.lastTimingSummary.contains("TE 인코딩 1.2s"));
        assertTrue(sm.lastTimingSummary.contains("DiT 샘플링 5.0s"));
        assertTrue(sm.lastTimingSummary.contains("Hires.fix 4.5s"));
        assertTrue(sm.lastTimingSummary.contains("VAE 디코딩 1.5s"));
        assertTrue(sm.lastTimingSummary.contains("Upscale 2.4s"));
    }

    @Test
    public void omitsUnusedHiresAndUpscaleInThreeStageRun() {
        KoraOnDevicePlugin.SdPipelineStageMachine sm = new KoraOnDevicePlugin.SdPipelineStageMachine();

        sm.onLogLine("[INFO] [KORA-STAGE] stage=conditioning", 1_000L);
        sm.onLogLine("[INFO] [KORA-STAGE] te_ms=800", 1_800L);
        sm.onLogLine("[INFO] [KORA-STAGE] stage=sampling", 1_900L);
        sm.onLogLine("[INFO] sampling completed, taking 4.00s", 5_900L);
        assertEquals("sampling", sm.currentStage);
        sm.onLogLine("[INFO] [KORA-STAGE] dit_ms=4000 steps=4", 5_910L);
        sm.onLogLine("[INFO] decode_first_stage", 6_000L);
        assertEquals("vae_decode", sm.currentStage);
        sm.onLogLine("[INFO] [KORA-STAGE] vae_ms=1100 tiled=0", 7_100L);

        assertEquals("ready", sm.currentStage);
        assertEquals(0L, sm.stageHiresMs);
        assertEquals(0L, sm.stageUpscaleMs);
        assertFalse(sm.lastTimingSummary.contains("Hires.fix"));
        assertFalse(sm.lastTimingSummary.contains("Upscale"));
    }

    @Test
    public void generationAndHiresFailureLogsImmediatelyFlipToErrorAndStopElapsedTimer() {
        String[] failureLines = new String[] {
            "[E] hires sampling 1728x1152 failed",
            "[E] diffusion model compute failed",
            "[E] cannot make enough memory available",
            "[E] failed during weight preparation"
        };

        for (String errLine : failureLines) {
            KoraOnDevicePlugin.SdPipelineStageMachine sm = new KoraOnDevicePlugin.SdPipelineStageMachine();
            sm.onLogLine("[INFO] [KORA-STAGE] stage=sampling", 1_000L);
            sm.onLogLine("[INFO] sampling completed, taking 3.00s", 4_000L);
            sm.onLogLine("[INFO] hires fix: 1152x768 -> 1728x1152", 4_100L);
            assertEquals("hires_fix", sm.currentStage);
            assertTrue(sm.timingCycleOpen);

            sm.onLogLine(errLine, 5_000L);
            assertEquals("error", sm.currentStage);
            assertFalse(sm.timingCycleOpen);
            assertTrue(sm.didErrorOnLastLine);
            assertEquals(0L, sm.getStageElapsedMs(true, 30_000L));
        }
    }

    @Test
    public void hexagonMemoryBudgetAndWeightPreparationFailuresFlipHexagonRuntimeFailed() {
        String[] hexBudgetErrors = new String[] {
            "[E] model_manager.cpp:2106 cannot make enough memory available on HTP0 (budget 2.82 GiB)",
            "[E] failed during weight preparation for diffusion model"
        };
        for (String line : hexBudgetErrors) {
            KoraOnDevicePlugin.SdPipelineStageMachine sm = new KoraOnDevicePlugin.SdPipelineStageMachine();
            sm.onLogLine("[INFO] [KORA-STAGE] stage=sampling", 1_000L);
            sm.onLogLine(line, 2_000L);
            assertTrue("Expected hexagonRuntimeFailed=true for: " + line, sm.hexagonRuntimeFailed);
            assertEquals("error", sm.currentStage);
            assertFalse(sm.timingCycleOpen);
            assertTrue(KoraOnDevicePlugin.isHexagonMemoryBudgetErrorText(line));
        }
    }
}
