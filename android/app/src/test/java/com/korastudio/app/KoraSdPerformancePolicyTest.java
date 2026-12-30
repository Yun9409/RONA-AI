package com.korastudio.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.Test;

public class KoraSdPerformancePolicyTest {

    @Test
    public void fullDiskOffloadExcludesUpscalerSoEsrganWeightsStayInRam() {
        String hexLowRam = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            8_000_000_000L, 6_000_000_000L, 1_500_000_000L, 2_000_000_000L,
            false, false, false
        );
        assertEquals("diffusion=disk,te=disk,vae=disk", hexLowRam);
        assertFalse(hexLowRam.contains("all=disk"));

        String hexForced = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, true, true, false, true,
            3_000_000_000L, 2_000_000_000L, 400_000_000L, 10_000_000_000L,
            true, true, true
        );
        assertEquals("diffusion=disk,te=disk,vae=disk", hexForced);

        String nonHexLowRam = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, false, false, false,
            9_000_000_000L, 7_000_000_000L, 1_500_000_000L, 2_000_000_000L,
            false, false, false
        );
        assertEquals("diffusion=disk,te=disk,vae=disk", nonHexLowRam);
    }

    @Test
    public void hexagonV81StartsAtTeDiskAndDowngradesWhenHtpBudgetOrHeadroomExceeded() {
        // Small DiT (2.4GB) + VAE (0.35GB) = 2.75GB fits 12GB single HTP0 3.80 GiB auto budget and +1.85GB headroom
        long smallDitPlusVae = 2_750_000_000L;
        long smallVae = 350_000_000L;
        long smallTotal = 4_500_000_000L;
        String smallTier = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            smallTotal, smallDitPlusVae, smallVae, 6_800_000_000L,
            true, true, true, 81, false
        );
        assertEquals("te=disk", smallTier);

        // Large DiT (5.6GB + 0.4GB VAE = 6.0GB): primaryDit + 1 GiB exceeds 3.80 GiB HTP0 budget -> downgrades to disk streaming
        long largeDitPlusVae = 6_000_000_000L;
        long largeVae = 400_000_000L;
        long largeTotal = 9_500_000_000L;
        String largeTier = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            largeTotal, largeDitPlusVae, largeVae, 6_800_000_000L,
            false, false, false, 81, false
        );
        assertEquals("diffusion=disk,te=disk", largeTier);

        // Low free RAM (< vae + 2.6GB) downgrades to full disk (keeping upscaler in RAM)
        String tightRamTier = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            largeTotal, largeDitPlusVae, largeVae, 2_500_000_000L,
            false, false, false, 81, false
        );
        assertEquals(KoraOnDevicePlugin.SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER, tightRamTier);
    }

    @Test
    public void baselineMobileVulkanSafetyFlagsApplyToAllNonCpuAcceleratorModes() {
        Map<String, String> accelEnv = new HashMap<>();
        KoraOnDevicePlugin.applyBaselineMobileVulkanSafetyEnv(accelEnv, false);
        assertEquals("1", accelEnv.get("GGML_VK_DISABLE_COOPMAT"));
        assertEquals("1", accelEnv.get("GGML_VK_DISABLE_COOPMAT2"));
        assertEquals("1", accelEnv.get("GGML_VK_DISABLE_BFLOAT16"));
        assertEquals("1", accelEnv.get("GGML_VK_DISABLE_DOT2"));
        assertEquals("1", accelEnv.get("GGML_VK_DISABLE_STREAM_K"));

        Map<String, String> cpuEnv = new HashMap<>();
        KoraOnDevicePlugin.applyBaselineMobileVulkanSafetyEnv(cpuEnv, true);
        assertTrue(cpuEnv.isEmpty());
    }

    @Test
    public void capsAutoThreadsAtSixForAcceleratorsWhileKeepingCpuAndExplicitOverrides() {
        assertEquals(6, KoraOnDevicePlugin.resolveSdModeCpuThreads(0, 6, 8, "hexagon"));
        assertEquals(6, KoraOnDevicePlugin.resolveSdModeCpuThreads(0, 6, 8, "opencl"));
        assertEquals(6, KoraOnDevicePlugin.resolveSdModeCpuThreads(0, 6, 8, "vulkan"));
        assertEquals(4, KoraOnDevicePlugin.resolveSdModeCpuThreads(0, 4, 4, "hexagon"));
        assertEquals(8, KoraOnDevicePlugin.resolveSdModeCpuThreads(0, 6, 8, "cpu"));
        assertEquals(8, KoraOnDevicePlugin.resolveSdModeCpuThreads(8, 8, 8, "hexagon"));
    }

    @Test
    public void opt03CpuSupportsArmI8mmRequiresAllCoresToReportFeature() {
        String allSupport = "processor : 0\nFeatures : fp asimd evtstrm asimddp i8mm\nprocessor : 1\nFeatures : fp asimd i8mm bf16\n";
        String heterogeneousMissing = "processor : 0\nFeatures : fp asimd asimddp\nprocessor : 1\nFeatures : fp asimd i8mm\n";
        assertTrue(KoraOnDevicePlugin.cpuSupportsArmI8mm(allSupport));
        assertFalse(KoraOnDevicePlugin.cpuSupportsArmI8mm(heterogeneousMissing));
        assertFalse(KoraOnDevicePlugin.cpuSupportsArmI8mm(""));
    }

    @Test
    public void opt04MobileKvAndFaDefaultsActivateQ8AndFaOnlyOnVerifiedAccelerators() {
        assertTrue(KoraOnDevicePlugin.isVerifiedMobileLlamaAcceleratorDriver("auto", true, false, 34, "SM8750", 79));
        assertTrue(KoraOnDevicePlugin.isVerifiedMobileLlamaAcceleratorDriver("vulkan", false, false, 34, "SM8650", 75));
        assertFalse(KoraOnDevicePlugin.isVerifiedMobileLlamaAcceleratorDriver("cpu", true, true, 35, "SM8850", 81));
        assertFalse(KoraOnDevicePlugin.isVerifiedMobileLlamaAcceleratorDriver("vulkan", false, false, 29, "SM8650", 0));

        String[] fast = KoraOnDevicePlugin.resolveMobileLlamaKvAndFaDefaults("", "", "", "vulkan", "auto", true);
        assertEquals("q8_0", fast[0]);
        assertEquals("q8_0", fast[1]);
        assertEquals("on", fast[2]);

        String[] cpuSafe = KoraOnDevicePlugin.resolveMobileLlamaKvAndFaDefaults("", "", "", "cpu", "0", true);
        assertEquals("f16", cpuSafe[0]);
        assertEquals("f16", cpuSafe[1]);
        assertEquals("off", cpuSafe[2]);

        String[] legacyDriverSafe = KoraOnDevicePlugin.resolveMobileLlamaKvAndFaDefaults("", "", "", "vulkan", "auto", false);
        assertEquals("f16", legacyDriverSafe[0]);
        assertEquals("f16", legacyDriverSafe[1]);
        assertEquals("off", legacyDriverSafe[2]);
    }

    @Test
    public void opt05VulkanAdvancedMatrixAllowlistGatesCoopmatDot2AndStreamK() {
        assertTrue(KoraOnDevicePlugin.isVulkanAdvancedMatrixAllowlisted("SM8750", "ADRENO 830", 35, 79));
        assertTrue(KoraOnDevicePlugin.isVulkanAdvancedMatrixAllowlisted("MT6991", "IMMORTALIS-G925", 35, 0));
        assertFalse(KoraOnDevicePlugin.isVulkanAdvancedMatrixAllowlisted("SM8750", "ADRENO 830", 33, 79));
        assertFalse(KoraOnDevicePlugin.isVulkanAdvancedMatrixAllowlisted("SM7450", "ADRENO 710", 35, 0));

        Map<String, String> allowlistedEnv = new HashMap<>();
        allowlistedEnv.put("GGML_VK_DISABLE_COOPMAT", "1");
        KoraOnDevicePlugin.applyBaselineMobileVulkanSafetyEnv(allowlistedEnv, false, true);
        assertEquals("1", allowlistedEnv.get("GGML_VK_DISABLE_BFLOAT16"));
        assertFalse(allowlistedEnv.containsKey("GGML_VK_DISABLE_COOPMAT"));
        assertFalse(allowlistedEnv.containsKey("GGML_VK_DISABLE_COOPMAT2"));
        assertFalse(allowlistedEnv.containsKey("GGML_VK_DISABLE_DOT2"));
        assertFalse(allowlistedEnv.containsKey("GGML_VK_DISABLE_STREAM_K"));

        Map<String, String> fallbackEnv = new HashMap<>();
        KoraOnDevicePlugin.applyBaselineMobileVulkanSafetyEnv(fallbackEnv, false, false);
        assertEquals("1", fallbackEnv.get("GGML_VK_DISABLE_COOPMAT"));
        assertEquals("1", fallbackEnv.get("GGML_VK_DISABLE_COOPMAT2"));
        assertEquals("1", fallbackEnv.get("GGML_VK_DISABLE_DOT2"));
        assertEquals("1", fallbackEnv.get("GGML_VK_DISABLE_STREAM_K"));
    }

    @Test
    public void opt06CpuMoeNoMmapGuardRequiresStrictlyMoreThanModelPlus25GiB() {
        long modelBytes = 4_000_000_000L;
        long exactBoundary = modelBytes + KoraOnDevicePlugin.CPU_MOE_NO_MMAP_HEADROOM_BYTES;
        assertFalse(KoraOnDevicePlugin.shouldUseNoMmapForCpuMoe("all_cpu", 0, "vulkan", "auto", exactBoundary, modelBytes));
        assertTrue(KoraOnDevicePlugin.shouldUseNoMmapForCpuMoe("all_cpu", 0, "vulkan", "auto", exactBoundary + 1L, modelBytes));
        assertTrue(KoraOnDevicePlugin.shouldUseNoMmapForCpuMoe("partial_cpu", 8, "vulkan", "auto", exactBoundary + 1L, modelBytes));
        assertFalse(KoraOnDevicePlugin.shouldUseNoMmapForCpuMoe("all_cpu", 0, "cpu", "0", exactBoundary + 5_000_000_000L, modelBytes));
        assertFalse(KoraOnDevicePlugin.shouldUseNoMmapForCpuMoe("off", 0, "vulkan", "auto", exactBoundary + 5_000_000_000L, modelBytes));
    }

    @Test
    public void opt08AndroidSdBatchedCfgRequiresCfgAboveOneAnd5GiBHeadroom() {
        long fiveGiB = KoraOnDevicePlugin.ANDROID_SD_BATCHED_CFG_MIN_AVAIL_RAM_BYTES;
        assertTrue(KoraOnDevicePlugin.shouldEnableAndroidSdBatchedCfg(7.0, fiveGiB, false, false, "te=disk", false));
        assertFalse(KoraOnDevicePlugin.shouldEnableAndroidSdBatchedCfg(1.0, fiveGiB + 2_000_000_000L, false, false, "resident", false));
        assertFalse(KoraOnDevicePlugin.shouldEnableAndroidSdBatchedCfg(7.0, fiveGiB - 1L, false, false, "resident", false));
        assertFalse(KoraOnDevicePlugin.shouldEnableAndroidSdBatchedCfg(7.0, fiveGiB + 2_000_000_000L, false, false, "resident", true));
        assertFalse(KoraOnDevicePlugin.shouldEnableAndroidSdBatchedCfg(7.0, fiveGiB + 2_000_000_000L, false, false, KoraOnDevicePlugin.SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER, false));
    }

    @Test
    public void opt10HexagonV75AndV79EnforceTeDiskBaselineAndImmediateDiskFallback() {
        // v79: never returns full resident in auto mode; small DiT starts at te=disk, larger DiT drops to diffusion=disk,te=disk
        assertEquals("te=disk", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, false,
            3_100_000_000L, 2_500_000_000L, 350_000_000L, 6_000_000_000L,
            true, true, true, 79, false
        ));
        assertEquals("diffusion=disk,te=disk", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, false,
            6_500_000_000L, 3_800_000_000L, 400_000_000L, 5_500_000_000L,
            false, true, true, 79, false
        ));
        assertEquals("diffusion=disk,te=disk", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, false,
            8_000_000_000L, 5_000_000_000L, 400_000_000L, 6_000_000_000L,
            false, false, true, 79, false
        ));

        // v75: never returns full resident in auto mode; fits budget -> te=disk, over budget -> diffusion=disk,te=disk
        assertEquals("te=disk", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, false,
            2_200_000_000L, 1_900_000_000L, 300_000_000L, 6_000_000_000L,
            true, true, true, 75, false
        ));
        assertEquals("diffusion=disk,te=disk", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, false,
            5_000_000_000L, 2_900_000_000L, 350_000_000L, 6_000_000_000L,
            false, false, true, 75, false
        ));

        // Alloc failure immediately forces full disk mode even on v79/v81
        assertEquals(KoraOnDevicePlugin.SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER, KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            2_000_000_000L, 1_500_000_000L, 300_000_000L, 8_000_000_000L,
            true, true, true, 79, true
        ));
    }

    @Test
    public void batch12HexagonCollapsesFullEvictionAndBatch15CapsSingleHtpAndHostBuf() {
        List<String> dualHtp = Arrays.asList("HTP0", "HTP1");
        long dit310GiB = Math.round(3.10 * 1024.0 * 1024.0 * 1024.0);
        double totalGiB = 12.0;
        double availGiB = 6.80;
        double archCapGiB = 3.80;

        // 1) paramsBackendArg = "te=disk": DiT stays resident in RAM (only TE is on disk) -> keeps dual HTP when explicitly requested
        List<String> resolvedTeDisk = KoraOnDevicePlugin.resolveEffectiveSdHtpDevices(
            dualHtp, 1, true, 81, totalGiB, availGiB, "te=disk", false, false, dit310GiB, 0, archCapGiB
        );
        assertEquals(2, resolvedTeDisk.size());
        assertEquals("HTP0", resolvedTeDisk.get(0));
        assertEquals("HTP1", resolvedTeDisk.get(1));

        // 2) Full diffusion eviction ("diffusion=disk,te=disk,vae=disk") MUST collapse to single HTP0 and respect 3.80 GiB cap
        List<String> resolvedFullEvict = KoraOnDevicePlugin.resolveEffectiveSdHtpDevices(
            dualHtp, 1, true, 81, totalGiB, availGiB, KoraOnDevicePlugin.SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER, false, false, dit310GiB, 0, archCapGiB
        );
        assertEquals(1, resolvedFullEvict.size());
        assertEquals("HTP0", resolvedFullEvict.get(0));
        double singleMaxVram = KoraOnDevicePlugin.resolveSdHexagonMaxVramGiB(
            totalGiB, availGiB, 7.5, 0, resolvedFullEvict.size(), false
        );
        assertTrue("Expected single-HTP --max-vram <= 3.80 GiB on 12GB device, got " + singleMaxVram, singleMaxVram <= 3.80 + 1e-6);

        // 3) Batch 15: GGML_HEXAGON_HOSTBUF defaults to 0 (false) across all Hexagon modes
        assertFalse(KoraOnDevicePlugin.shouldEnableSafeHexagonHostBuf(false, false, false, 81, 12.0, 6.8, "resident"));
        assertFalse(KoraOnDevicePlugin.shouldEnableSafeHexagonHostBuf(false, false, false, 81, 12.0, 6.8, "te=disk"));
        assertFalse(KoraOnDevicePlugin.shouldEnableSafeHexagonHostBuf(false, false, false, 81, 12.0, 6.8, "diffusion=disk,te=disk,vae=disk"));
        assertFalse(KoraOnDevicePlugin.shouldEnableSafeHexagonHostBuf(true, false, false, 81, 12.0, 6.8, "te=disk"));
        assertFalse(KoraOnDevicePlugin.shouldEnableSafeHexagonHostBuf(false, false, false, 81, 16.0, 9.0, "te=disk"));
    }

    @Test
    public void batch12LiteRtSanitizerStripsNonBmpEmojiAndSurrogatesWhilePreservingKoreanAndBmp() {
        String input = "안녕하세요 선생님! \uD83D\uDE00\uD83C\uDF89 오늘 날씨 좋아요 \u2605\uFE0F \uD83D\uDC68\u200D\uD83D\uDCBB 테스트";
        String cleaned = KoraOnDevicePlugin.sanitizeLiteRtJniText(input);
        assertTrue(cleaned.contains("안녕하세요 선생님!"));
        assertTrue(cleaned.contains("오늘 날씨 좋아요"));
        assertTrue(cleaned.contains("\u2605"));
        assertTrue(cleaned.contains("테스트"));
        for (int i = 0; i < cleaned.length(); i++) {
            char c = cleaned.charAt(i);
            assertFalse("Surrogate leaked at index " + i, Character.isSurrogate(c));
        }

        // Unpaired lone surrogates must also be stripped
        String lone = "abc\uD800def\uDC00ghi";
        assertEquals("abcdefghi", KoraOnDevicePlugin.sanitizeLiteRtJniText(lone));
    }

    @Test
    public void batch14BuildDefaultSdConvertTensorRulesProtectsMossSensitiveLayersForQ4Only() {
        String ffnDownRule = "(^|\\.)layers\\..*\\.proj\\.ffn_down\\.weight$=q8_0";
        String edgeLayersRule = "(^|\\.)layers\\.(0|1|40|41)\\.proj\\.(q|k|v|qkv|o|ffn_up_gate)\\.weight$=q8_0";

        String q4Rules = KoraOnDevicePlugin.buildDefaultSdConvertTensorRules("q4_0");
        assertTrue(q4Rules.contains("(^|\\.)time_embedding\\.=f32"));
        assertTrue(q4Rules.contains("(^|\\.)video_embedder\\.=f16"));
        assertTrue(q4Rules.contains(ffnDownRule));
        assertTrue(q4Rules.contains(edgeLayersRule));

        String q4kRules = KoraOnDevicePlugin.buildDefaultSdConvertTensorRules("q4_K");
        assertTrue(q4kRules.contains(ffnDownRule));
        assertTrue(q4kRules.contains(edgeLayersRule));

        String q8Rules = KoraOnDevicePlugin.buildDefaultSdConvertTensorRules("q8_0");
        assertTrue(q8Rules.contains("(^|\\.)time_embedding\\.=f32"));
        assertFalse("q8_0 must not append downward =q8_0 rules", q8Rules.contains("=q8_0"));

        String q6kRules = KoraOnDevicePlugin.buildDefaultSdConvertTensorRules("q6_K");
        assertTrue(q6kRules.contains("(^|\\.)final_layer\\.=f16"));
        assertFalse(q6kRules.contains("=q8_0"));

        assertEquals("", KoraOnDevicePlugin.buildDefaultSdConvertTensorRules("f16"));
        assertEquals("", KoraOnDevicePlugin.buildDefaultSdConvertTensorRules("bf16"));
    }

    @Test
    public void batch14MossTokenRecognitionBoundaryStabilityAndDiagnosticSummary() {
        // Civitai MOSS derivative filenames must be recognized as image diffusion models
        assertTrue(KoraOnDevicePlugin.isImageDiffusionModelName("juggernaut_moss-q4_0.gguf"));
        assertTrue(KoraOnDevicePlugin.isImageDiffusionModelName("mossyume_v2-q8_0.gguf"));
        assertTrue(KoraOnDevicePlugin.isImageDiffusionGgufName("juggernaut_moss-q4_0.gguf"));
        assertTrue(KoraOnDevicePlugin.isImageDiffusionGgufName("mossyume-q8_0.gguf"));
        assertTrue(KoraOnDevicePlugin.isImageDiffusionGgufName("moss-image-q4_0.gguf"));
        assertFalse(KoraOnDevicePlugin.isImageDiffusionGgufName("qwen3-8b-q4_k_m.gguf"));

        // MOSS Q8_0 (5.8GB DiT + 0.35GB VAE = 6.15GB) on v81 exceeds single HTP0 budget -> downgrades cleanly to diffusion=disk,te=disk
        assertEquals("diffusion=disk,te=disk", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            9_500_000_000L, 6_150_000_000L, 350_000_000L, 6_900_000_000L,
            false, false, false, 81, false
        ));
        // MOSS Q4_0 (3.5GB DiT + 0.35GB VAE = 3.85GB) on 12GB v81 exceeds single HTP0 3.80 GiB budget (3.5 + 1 GiB) -> downgrades to diffusion=disk,te=disk
        assertEquals("diffusion=disk,te=disk", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            7_000_000_000L, 3_850_000_000L, 350_000_000L, 5_300_000_000L,
            false, true, true, 81, false
        ));
        // Non-Hexagon softens cliff: when DiT fits with +1.05GB margin, drops to te=disk,vae=disk instead of diffusion=disk
        assertEquals("te=disk,vae=disk", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, false, false, false,
            7_000_000_000L, 4_000_000_000L, 400_000_000L, 4_700_000_000L,
            false, false, true, 0, false
        ));

        // Batched CFG stays active at 4.2 GiB on te=disk / te=disk,vae=disk and at 5.0 GiB on diffusion=disk,te=disk
        long fourPointTwoGiB = Math.round(4.2 * 1024.0 * 1024.0 * 1024.0);
        long fiveGiB = KoraOnDevicePlugin.ANDROID_SD_BATCHED_CFG_DISK_STREAM_MIN_AVAIL_RAM_BYTES;
        assertTrue(KoraOnDevicePlugin.shouldEnableAndroidSdBatchedCfg(5.0, fourPointTwoGiB, false, false, "te=disk", false));
        assertTrue(KoraOnDevicePlugin.shouldEnableAndroidSdBatchedCfg(5.0, fourPointTwoGiB, false, false, "te=disk,vae=disk", false));
        assertFalse(KoraOnDevicePlugin.shouldEnableAndroidSdBatchedCfg(5.0, fourPointTwoGiB, false, false, "diffusion=disk,te=disk", false));
        assertTrue(KoraOnDevicePlugin.shouldEnableAndroidSdBatchedCfg(5.0, fiveGiB, false, false, "diffusion=disk,te=disk", false));

        // Diagnostic inference & formatting include paramsBackendArg, batchedCfg, weightType, steps, cfgScale
        assertEquals("q8_0", KoraOnDevicePlugin.inferSdWeightTypeDiag("", "/vault/juggernaut_moss-q8_0.gguf", ""));
        assertEquals("q4_0", KoraOnDevicePlugin.inferSdWeightTypeDiag("q4_0", "/vault/moss.safetensors", ""));
        String diag = KoraOnDevicePlugin.formatSdRunDiagLine("te=disk", true, "q8_0", 20, 4.5);
        assertTrue(diag.contains("paramsBackendArg=te=disk"));
        assertTrue(diag.contains("batchedCfg=on"));
        assertTrue(diag.contains("weightType=q8_0"));
        assertTrue(diag.contains("steps=20"));
        assertTrue(diag.contains("cfgScale=4.50"));
    }

    @Test
    public void batch141HexagonSingleHtpRecoveryEscalatesBatchedCfgAndResidentDiskFallback() {
        // Already single HTP0 with "generate_image returned no results" MUST escalate both flags
        assertTrue(KoraOnDevicePlugin.shouldEscalateHexagonRecoveryToDiskAndUnbatched(
            1,
            "generate_image returned no results",
            ""
        ));
        KoraOnDevicePlugin.HexagonRecoveryFlags singleFlags =
            KoraOnDevicePlugin.resolveHexagonSingleHtpRecoveryFlags(
                1,
                "generate_image returned no results",
                "",
                "default",
                "te=disk",
                true,
                false,
                false
            );
        assertTrue(singleFlags.tuningFallback);
        assertTrue(singleFlags.batchedCfgOomFallback);
        assertTrue(singleFlags.residentAllocFailed);
        assertEquals(KoraOnDevicePlugin.SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER, singleFlags.targetParamsBackendArg);
        assertEquals("off", singleFlags.targetBatchedCfg);

        // Dual HTP with HTP memory budget error in log tail ALSO escalates both flags
        KoraOnDevicePlugin.HexagonRecoveryFlags dualMemFlags =
            KoraOnDevicePlugin.resolveHexagonSingleHtpRecoveryFlags(
                2,
                "job failed",
                "cannot make enough memory available on HTP0",
                "default",
                "te=disk",
                true,
                false,
                false
            );
        assertTrue(dualMemFlags.batchedCfgOomFallback);
        assertTrue(dualMemFlags.residentAllocFailed);
        assertEquals(KoraOnDevicePlugin.SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER, dualMemFlags.targetParamsBackendArg);
        assertEquals("off", dualMemFlags.targetBatchedCfg);

        // Escalated flags actually force disk-streaming paramsBackendArg and batchedCfg=off in launch helpers
        String resolvedParams = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            7_000_000_000L, 3_850_000_000L, 350_000_000L, 8_000_000_000L,
            true, true, true, 81, singleFlags.residentAllocFailed
        );
        assertEquals(KoraOnDevicePlugin.SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER, resolvedParams);
        assertFalse(KoraOnDevicePlugin.shouldEnableAndroidSdBatchedCfg(
            7.0, 8_000_000_000L, false, false, resolvedParams, singleFlags.batchedCfgOomFallback
        ));
    }

    @Test
    public void batch141ForceMemoryReclaimDoesNotFastReturnAndTrimHandlesRunningLevels() {
        // Without forceMemoryReclaim and no engines loaded -> fast return allowed
        assertTrue(KoraOnDevicePlugin.shouldFastReturnFromUnloadAll(
            false, false, false, false, false, false, false, false
        ));
        // With forceMemoryReclaim = true and NO engines loaded -> MUST NOT fast-return
        assertFalse(KoraOnDevicePlugin.shouldFastReturnFromUnloadAll(
            false, false, false, false, false, false, false, true
        ));
        // When only Sherpa voice engine is loaded -> MUST NOT fast-return
        assertFalse(KoraOnDevicePlugin.shouldFastReturnFromUnloadAll(
            false, false, false, false, false, false, true, false
        ));

        // Trim memory foreground helper covers both RUNNING_LOW (10) and RUNNING_CRITICAL (15)
        assertTrue(KoraOnDevicePlugin.shouldTrimIdleForegroundEnginesOnMemoryLevel(10));
        assertTrue(KoraOnDevicePlugin.shouldTrimIdleForegroundEnginesOnMemoryLevel(15));
        assertFalse(KoraOnDevicePlugin.shouldTrimIdleForegroundEnginesOnMemoryLevel(5));
        assertFalse(KoraOnDevicePlugin.shouldTrimIdleForegroundEnginesOnMemoryLevel(60));
    }

    @Test
    public void batch141HiresUpscalersDirOmittedWhenUnrequestedAndIsolatedWhenRequested() throws Exception {
        assertFalse(KoraOnDevicePlugin.shouldPassHiresUpscalersDir(false, false, ""));
        assertFalse(KoraOnDevicePlugin.shouldPassHiresUpscalersDir(false, false, "4x-UltraSharp.pth"));
        assertFalse(KoraOnDevicePlugin.shouldPassHiresUpscalersDir(true, false, "Latent (bicubic antialiased)"));
        assertFalse(KoraOnDevicePlugin.shouldPassHiresUpscalersDir(true, false, "Lanczos"));
        assertTrue(KoraOnDevicePlugin.shouldPassHiresUpscalersDir(true, false, "4x-UltraSharp"));
        assertTrue(KoraOnDevicePlugin.shouldPassHiresUpscalersDir(true, false, "esrgan"));
        assertTrue(KoraOnDevicePlugin.shouldPassHiresUpscalersDir(false, true, ""));

        File tmpRoot = Files.createTempDirectory("rona-b141-upscalers-").toFile();
        try {
            File cacheDir = new File(tmpRoot, "cache");
            File vaultUpscalers = new File(tmpRoot, "upscalers");
            assertTrue(cacheDir.mkdirs());
            assertTrue(vaultUpscalers.mkdirs());

            File ultraSharp = new File(vaultUpscalers, "4x-UltraSharp.pth");
            File anime6b = new File(vaultUpscalers, "RealESRGAN_x4plus_anime_6B.pth");
            File unrelatedVae = new File(vaultUpscalers, "vae_extra.safetensors");
            File notes = new File(vaultUpscalers, "readme.txt");
            for (File f : new File[] { ultraSharp, anime6b, unrelatedVae, notes }) {
                try (FileOutputStream fos = new FileOutputStream(f)) {
                    fos.write(("dummy-" + f.getName()).getBytes(StandardCharsets.UTF_8));
                }
            }

            assertTrue(KoraOnDevicePlugin.isValidUpscalerModelFile(ultraSharp));
            assertTrue(KoraOnDevicePlugin.isValidUpscalerModelFile(anime6b));
            assertFalse(KoraOnDevicePlugin.isValidUpscalerModelFile(unrelatedVae));
            assertFalse(KoraOnDevicePlugin.isValidUpscalerModelFile(notes));

            // 1) Normal generation (enableHiresUpscalers = false) MUST NOT append --hires-upscalers-dir
            List<String> normalCmd = new ArrayList<>();
            assertFalse(KoraOnDevicePlugin.appendHiresUpscalersDirArgIfNeeded(
                normalCmd, false, "", cacheDir, vaultUpscalers
            ));
            assertFalse(normalCmd.contains("--hires-upscalers-dir"));

            // 2) Specific upscaler requested -> stages ONLY that single file into an isolated subdir (NOT vaultUpscalers)
            List<String> specificCmd = new ArrayList<>();
            assertTrue(KoraOnDevicePlugin.appendHiresUpscalersDirArgIfNeeded(
                specificCmd, true, "4x-UltraSharp", cacheDir, vaultUpscalers
            ));
            int flagIdx = specificCmd.indexOf("--hires-upscalers-dir");
            assertTrue(flagIdx >= 0 && flagIdx + 1 < specificCmd.size());
            File stagedDir = new File(specificCmd.get(flagIdx + 1));
            assertTrue(stagedDir.isDirectory());
            assertFalse(stagedDir.getCanonicalPath().equals(vaultUpscalers.getCanonicalPath()));
            assertTrue(new File(stagedDir, "4x-UltraSharp.pth").isFile());
            assertFalse(new File(stagedDir, "RealESRGAN_x4plus_anime_6B.pth").exists());
            assertFalse(new File(stagedDir, "vae_extra.safetensors").exists());
            assertFalse(new File(stagedDir, "readme.txt").exists());

            // 3) Auto-select upscaler -> prefers lightweight anime_6b valid upscaler only
            List<String> autoCmd = new ArrayList<>();
            assertTrue(KoraOnDevicePlugin.appendHiresUpscalersDirArgIfNeeded(
                autoCmd, true, "", cacheDir, vaultUpscalers
            ));
            File autoStagedDir = new File(autoCmd.get(autoCmd.indexOf("--hires-upscalers-dir") + 1));
            assertTrue(new File(autoStagedDir, "RealESRGAN_x4plus_anime_6B.pth").isFile());
            assertFalse(new File(autoStagedDir, "4x-UltraSharp.pth").exists());
        } finally {
            deleteTestDir(tmpRoot);
        }
    }

    @Test
    public void batch142WeightTypePatternUsesLookaheadForHyphenatedQuantFilenames() {
        assertEquals(
            "q4_0",
            KoraOnDevicePlugin.inferSdWeightTypeDiag(
                "",
                "/vault/MiaoMiao Harem _MOSS_1.1_FP16-q4_0.gguf",
                ""
            )
        );
        assertEquals(
            "q8_0",
            KoraOnDevicePlugin.inferSdWeightTypeDiag(
                "",
                "/vault/MOSS_1.1_FP16-q8_0.gguf",
                ""
            )
        );
        assertEquals(
            "q4_K_M",
            KoraOnDevicePlugin.inferSdWeightTypeDiag(
                "",
                "/vault/flux_bf16-q4_k_m.gguf",
                ""
            )
        );
        assertEquals(
            "fp16",
            KoraOnDevicePlugin.inferSdWeightTypeDiag(
                "",
                "/vault/model_FP16.safetensors",
                ""
            )
        );
    }

    @Test
    public void batch142HexagonTeCpuPromotionAndFloorConditionLoopBlocking() {
        // Text encoder larger than single HTP0 headroom -> auto-promote to te=CPU
        long teFourPointTwoGiB = Math.round(4.2 * 1024.0 * 1024.0 * 1024.0);
        long smallClipBytes = 250_000_000L;
        assertTrue(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu("default", teFourPointTwoGiB, 4.5, false));
        assertFalse(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu("default", smallClipBytes, 4.5, false));
        assertTrue(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu("off", smallClipBytes, 4.5, true));
        assertTrue(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu("on", smallClipBytes, 8.0, false));

        // 1) Not yet at floor (te=disk, batchedCfg=on) with "generate_image returned no results" -> single HTP + disk + unbatched + te=CPU
        KoraOnDevicePlugin.HexagonRecoveryFlags initialRecovery =
            KoraOnDevicePlugin.resolveHexagonSingleHtpRecoveryFlags(
                1,
                "generate_image returned no results",
                "",
                "default",
                "te=disk",
                true,
                false,
                false,
                "HTP0",
                false
            );
        assertEquals(KoraOnDevicePlugin.HexagonRecoveryAction.RELAUNCH_SINGLE_HTP, initialRecovery.action);
        assertTrue(initialRecovery.teOnCpuFallback);
        assertEquals("CPU", initialRecovery.targetTeLoc);
        assertEquals(KoraOnDevicePlugin.SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER, initialRecovery.targetParamsBackendArg);
        assertEquals("off", initialRecovery.targetBatchedCfg);

        // 2) Already at floor (single HTP0 + all disk + batchedCfg=off) with te=HTP0 -> promote to te=CPU once
        KoraOnDevicePlugin.HexagonRecoveryFlags tePromoteRecovery =
            KoraOnDevicePlugin.resolveHexagonSingleHtpRecoveryFlags(
                1,
                "cannot make enough memory available on HTP0",
                "",
                "default",
                KoraOnDevicePlugin.SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER,
                false,
                true,
                true,
                "HTP0",
                false
            );
        assertTrue(tePromoteRecovery.alreadyAtFloor);
        assertEquals(KoraOnDevicePlugin.HexagonRecoveryAction.PROMOTE_TE_TO_CPU, tePromoteRecovery.action);
        assertTrue(tePromoteRecovery.teOnCpuFallback);
        assertEquals("CPU", tePromoteRecovery.targetTeLoc);

        // 3) Already at floor AND te=CPU -> block duplicate Hexagon relaunch loop and switch to OpenCL/Vulkan fallback
        KoraOnDevicePlugin.HexagonRecoveryFlags nonHexFallback =
            KoraOnDevicePlugin.resolveHexagonSingleHtpRecoveryFlags(
                1,
                "generate_image returned no results",
                "",
                "default",
                KoraOnDevicePlugin.SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER,
                false,
                true,
                true,
                "CPU",
                true
            );
        assertTrue(nonHexFallback.alreadyAtFloor);
        assertEquals(KoraOnDevicePlugin.HexagonRecoveryAction.FALLBACK_NON_HEXAGON, nonHexFallback.action);
        assertEquals("CPU", nonHexFallback.targetTeLoc);
    }

    @Test
    public void batch15SingleHtp0AutoModeNeverOmitsParamsBackendAndDowngradesOverBudget() {
        // 1) v81 single HTP0 auto mode NEVER returns "resident" (never omits --params-backend), starts at >= te=disk
        long budget380GiB = KoraOnDevicePlugin.computeHexagonAutoBudgetBytes(12.0, 7.2, 3.80, 0, false);
        String smallModelArg = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            3_200_000_000L, 2_400_000_000L, 350_000_000L, 7_500_000_000L,
            true, true, true, 81, false, budget380GiB
        );
        assertEquals("te=disk", smallModelArg);
        assertFalse("Hexagon auto mode must not choose resident", "resident".equals(smallModelArg));

        // Explicit disableOffload ("off") still honors resident
        assertEquals("resident", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            true, false, true, false, true,
            3_200_000_000L, 2_400_000_000L, 350_000_000L, 7_500_000_000L,
            true, true, true, 81, false, budget380GiB
        ));

        // 2) Local Dream htp_auto_budget: dit_bytes + 1 GiB > budget -> automatic downgrade to disk streaming
        long primaryDitOverBudget = budget380GiB - KoraOnDevicePlugin.SD_HEXAGON_DIT_WORK_OVERHEAD_BYTES + 1L;
        long vae350Mb = 350_000_000L;
        String overBudgetArg = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            primaryDitOverBudget + vae350Mb + 1_000_000_000L,
            primaryDitOverBudget + vae350Mb,
            vae350Mb,
            8_000_000_000L,
            false, true, true, 81, false, budget380GiB
        );
        assertEquals("diffusion=disk,te=disk", overBudgetArg);

        // 3) rawMemAvailBytes < ditPlusVaeBytes + 1_850_000_000L -> automatic downgrade even if DiT fits budget
        long smallDitPlusVae = 2_400_000_000L;
        String lowHeadroomArg = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            3_000_000_000L,
            smallDitPlusVae,
            350_000_000L,
            smallDitPlusVae + 1_850_000_000L - 1L,
            false, true, true, 81, false, budget380GiB
        );
        assertEquals("diffusion=disk,te=disk", lowHeadroomArg);

        // Very tight RAM downgrades all the way to SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER
        String veryTightArg = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            3_000_000_000L,
            smallDitPlusVae,
            350_000_000L,
            2_000_000_000L,
            false, false, false, 81, false, budget380GiB
        );
        assertEquals(KoraOnDevicePlugin.SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER, veryTightArg);
    }

    @Test
    public void batch15ConservativeHexagonReserveAndMaxVramCaps() {
        // 12GB device standard reserve tiers: 1.85 / 2.00 / 2.25 GiB
        assertEquals(1.85, KoraOnDevicePlugin.resolveSdHexagonReserveGiB(12.0, 7.5, false), 1e-6);
        assertEquals(2.00, KoraOnDevicePlugin.resolveSdHexagonReserveGiB(12.0, 6.0, false), 1e-6);
        assertEquals(2.25, KoraOnDevicePlugin.resolveSdHexagonReserveGiB(12.0, 4.5, false), 1e-6);

        // Fallback reserve tiers: 2.10 / 2.30 / 2.50 GiB
        assertEquals(2.10, KoraOnDevicePlugin.resolveSdHexagonReserveGiB(12.0, 7.5, true), 1e-6);
        assertEquals(2.30, KoraOnDevicePlugin.resolveSdHexagonReserveGiB(12.0, 6.0, true), 1e-6);
        assertEquals(2.50, KoraOnDevicePlugin.resolveSdHexagonReserveGiB(12.0, 4.5, true), 1e-6);

        // 12GB device single HTP0 auto --max-vram MUST be capped <= 3.80 GiB
        double cap12gHighAvail = KoraOnDevicePlugin.resolveSdHexagonMaxVramGiB(12.0, 8.0, 7.5, 0, 1, false);
        assertEquals(3.80, cap12gHighAvail, 1e-6);
        double cap12gMidAvail = KoraOnDevicePlugin.resolveSdHexagonMaxVramGiB(12.0, 5.2, 7.5, 0, 1, false);
        assertEquals(2.95, cap12gMidAvail, 1e-6);

        // 16GB device allows up to 4.80 GiB proportional to free RAM
        double cap16gHighAvail = KoraOnDevicePlugin.resolveSdHexagonMaxVramGiB(16.0, 9.0, 7.5, 0, 1, false);
        assertEquals(4.80, cap16gHighAvail, 1e-6);
        double cap16gMidAvail = KoraOnDevicePlugin.resolveSdHexagonMaxVramGiB(16.0, 6.2, 7.5, 0, 1, false);
        assertEquals(4.20, cap16gMidAvail, 1e-6);

        // Explicit user vramBudgetMb still honored
        double explicitBudget = KoraOnDevicePlugin.resolveSdHexagonMaxVramGiB(12.0, 8.0, 3.80, 4608, 1, false);
        assertEquals(4.50, explicitBudget, 1e-6);
    }

    @Test
    public void batch15ConditioningCacheVaeTileSafetyHostBufAndLlmMutualExclusion() {
        // Conditioning cache size: 4 normally, 2 in safe mode or low RAM (< 4.5 GiB)
        assertEquals(4, KoraOnDevicePlugin.resolveSdConditioningCacheSize(6.5, false));
        assertEquals(4, KoraOnDevicePlugin.resolveSdConditioningCacheSize(4.5, false));
        assertEquals(2, KoraOnDevicePlugin.resolveSdConditioningCacheSize(4.4, false));
        assertEquals(2, KoraOnDevicePlugin.resolveSdConditioningCacheSize(7.0, true));

        // GGML_HEXAGON_HOSTBUF defaults to 0 (false)
        assertFalse(KoraOnDevicePlugin.shouldEnableSafeHexagonHostBuf(false, false, false, 81, 12.0, 7.5, "te=disk"));
        assertFalse(KoraOnDevicePlugin.shouldEnableSafeHexagonHostBuf(false, false, false, 81, 16.0, 10.0, "resident"));

        // Hexagon VAE tile safety thresholds: < 5.5 GiB -> 768x768, < 4.2 GiB -> 512x512
        String[] tileMid = KoraOnDevicePlugin.resolveSdVaeTilingPolicy("on", true, 5.0, 5_368_709_120L);
        assertEquals("768x768", tileMid[0]);
        String[] tileLow = KoraOnDevicePlugin.resolveSdVaeTilingPolicy("on", true, 4.0, 4_294_967_296L);
        assertEquals("512x512", tileLow[0]);
        String[] autoTileMid = KoraOnDevicePlugin.resolveSdVaeTilingPolicy("default", true, 5.0, 5_368_709_120L);
        assertEquals("768x768", autoTileMid[0]);
        String[] autoTileLow = KoraOnDevicePlugin.resolveSdVaeTilingPolicy("default", true, 3.9, 4_187_593_113L);
        assertEquals("512x512", autoTileLow[0]);

        // Layla LLM <-> SD mutual exclusion guard triggers whenever llama or LiteRT is active
        assertTrue(KoraOnDevicePlugin.shouldEnforceSdPreLaunchLlmUnload(true, false));
        assertTrue(KoraOnDevicePlugin.shouldEnforceSdPreLaunchLlmUnload(false, true));
        assertTrue(KoraOnDevicePlugin.shouldEnforceSdPreLaunchLlmUnload(true, true));
        assertFalse(KoraOnDevicePlugin.shouldEnforceSdPreLaunchLlmUnload(false, false));
    }

    @Test
    public void batch16CfgScaleDrivesBatchedCfgDecisionAndDiagLineOneToOne() {
        long sixGiB = 6L * 1024L * 1024L * 1024L;

        // cfgScale = 1.0 (distilled / turbo DiT) -> batchedCfg MUST be off and diag prints cfgScale=1.00
        boolean batchedAt1 = KoraOnDevicePlugin.shouldEnableAndroidSdBatchedCfg(
            1.0, sixGiB, false, false, "diffusion=disk,te=disk", false
        );
        assertFalse(batchedAt1);
        String diagAt1 = KoraOnDevicePlugin.formatSdRunDiagLine(
            "diffusion=disk,te=disk", batchedAt1, "q4_0", 8, 1.0
        );
        assertEquals(
            "[KORA-SD-DIAG] paramsBackendArg=diffusion=disk,te=disk | batchedCfg=off | weightType=q4_0 | steps=8 | cfgScale=1.00",
            diagAt1
        );

        // cfgScale = 4.5 on sufficient RAM -> batchedCfg MUST be on and diag prints cfgScale=4.50
        boolean batchedAt45 = KoraOnDevicePlugin.shouldEnableAndroidSdBatchedCfg(
            4.5, sixGiB, false, false, "diffusion=disk,te=disk", false
        );
        assertTrue(batchedAt45);
        String diagAt45 = KoraOnDevicePlugin.formatSdRunDiagLine(
            "diffusion=disk,te=disk", batchedAt45, "q4_0", 20, 4.5
        );
        assertEquals(
            "[KORA-SD-DIAG] paramsBackendArg=diffusion=disk,te=disk | batchedCfg=on | weightType=q4_0 | steps=20 | cfgScale=4.50",
            diagAt45
        );
    }

    @Test
    public void batch17HexagonV81SingleHtpWithTeDiskKeepsTextEncoderOnHtp0ByDefault() {
        long largeTextEncoderBytes = Math.round(4.2 * 1024.0 * 1024.0 * 1024.0);
        double singleHtpHeadroomGiB = 3.80;

        // Hexagon v81+ single HTP0 with te=disk active, default keepClipOnCpu, and no TE fallback -> te=HTP0 (offload=false)
        assertFalse(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu(
            "default", largeTextEncoderBytes, singleHtpHeadroomGiB, false, 81, 1, "te=disk"
        ));
        assertFalse(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu(
            "", largeTextEncoderBytes, singleHtpHeadroomGiB, false, 81, 1, "diffusion=disk,te=disk"
        ));
        assertFalse(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu(
            "default", largeTextEncoderBytes, singleHtpHeadroomGiB, false, 85, 1,
            KoraOnDevicePlugin.SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER
        ));

        // Non-te=disk (resident), pre-v81 arch, or multi-HTP still respects total TE size threshold -> te=CPU (offload=true)
        assertTrue(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu(
            "default", largeTextEncoderBytes, singleHtpHeadroomGiB, false, 81, 1, "resident"
        ));
        assertTrue(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu(
            "default", largeTextEncoderBytes, singleHtpHeadroomGiB, false, 79, 1, "te=disk"
        ));
        assertTrue(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu(
            "default", largeTextEncoderBytes, singleHtpHeadroomGiB, false, 81, 2, "te=disk"
        ));
    }

    @Test
    public void batch17HexagonV81SingleHtpWithTeDiskSwitchesToCpuOnExplicitKeepOrFallback() {
        long largeTextEncoderBytes = Math.round(4.2 * 1024.0 * 1024.0 * 1024.0);
        double singleHtpHeadroomGiB = 3.80;

        // Explicit keepClipOnCpu="on" always switches to te=CPU even with te=disk on v81 single HTP0
        assertTrue(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu(
            "on", largeTextEncoderBytes, singleHtpHeadroomGiB, false, 81, 1, "te=disk"
        ));
        assertTrue(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu(
            "ON", largeTextEncoderBytes, singleHtpHeadroomGiB, false, 81, 1, "diffusion=disk,te=disk"
        ));

        // Actual HTP0 TE fallback switches to te=CPU even when keepClipOnCpu is default or off
        assertTrue(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu(
            "default", largeTextEncoderBytes, singleHtpHeadroomGiB, true, 81, 1, "te=disk"
        ));
        assertTrue(KoraOnDevicePlugin.shouldOffloadHexagonTextEncoderToCpu(
            "off", largeTextEncoderBytes, singleHtpHeadroomGiB, true, 81, 1, "diffusion=disk,te=disk"
        ));
    }

    @Test
    public void batch17ToggleChangeResetsAllThreeHexagonSessionFallbackFlags() {
        KoraOnDevicePlugin plugin = new KoraOnDevicePlugin();

        // First call records initial normalized toggles without treating it as a change
        assertFalse(plugin.resetHexagonSessionFallbacksIfToggleChanged("default", "default"));
        assertEquals("default", plugin.sdLastAppliedOffloadParamsToCpu);
        assertEquals("default", plugin.sdLastAppliedKeepClipOnCpu);

        // Simulate session fallbacks triggered during prior runs
        plugin.sdHexagonTuningFallback = true;
        plugin.sdHexagonTeOnCpuFallback = true;
        plugin.sdHexagonResidentAllocFailed = true;

        // Equivalent normalized toggles preserve active session fallback protection
        assertFalse(plugin.resetHexagonSessionFallbacksIfToggleChanged("", "DEFAULT"));
        assertTrue(plugin.sdHexagonTuningFallback);
        assertTrue(plugin.sdHexagonTeOnCpuFallback);
        assertTrue(plugin.sdHexagonResidentAllocFailed);

        // Changing offloadParamsToCpu immediately resets all three Hexagon session fallback flags
        assertTrue(plugin.resetHexagonSessionFallbacksIfToggleChanged("off", "default"));
        assertFalse(plugin.sdHexagonTuningFallback);
        assertFalse(plugin.sdHexagonTeOnCpuFallback);
        assertFalse(plugin.sdHexagonResidentAllocFailed);
        assertEquals("off", plugin.sdLastAppliedOffloadParamsToCpu);
        assertEquals("default", plugin.sdLastAppliedKeepClipOnCpu);

        // Re-arm all three flags and verify changing keepClipOnCpu resets all three flags immediately
        plugin.sdHexagonTuningFallback = true;
        plugin.sdHexagonTeOnCpuFallback = true;
        plugin.sdHexagonResidentAllocFailed = true;
        assertTrue(plugin.resetHexagonSessionFallbacksIfToggleChanged("off", "on"));
        assertFalse(plugin.sdHexagonTuningFallback);
        assertFalse(plugin.sdHexagonTeOnCpuFallback);
        assertFalse(plugin.sdHexagonResidentAllocFailed);
        assertEquals("off", plugin.sdLastAppliedOffloadParamsToCpu);
        assertEquals("on", plugin.sdLastAppliedKeepClipOnCpu);
    }

    @Test
    public void batch17ExplicitDisableOffloadEscapesResidentTrapAfterHexagonResidentAllocFailure() {
        long budget380GiB = KoraOnDevicePlugin.computeHexagonAutoBudgetBytes(12.0, 7.2, 3.80, 0, false);

        // Before alloc failure, explicitDisableOffload=true honors resident
        assertEquals("resident", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            true, false, true, false, true,
            5_500_000_000L, 4_200_000_000L, 350_000_000L, 7_500_000_000L,
            true, true, true, 81, false, budget380GiB
        ));

        // After Hexagon resident alloc failure, explicitDisableOffload=true safely drops to diffusion=disk,te=disk
        assertEquals("diffusion=disk,te=disk", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            true, false, true, false, true,
            5_500_000_000L, 4_200_000_000L, 350_000_000L, 7_500_000_000L,
            true, true, true, 81, true, budget380GiB
        ));

        // Recovery flags calculation stays aligned with diffusion=disk,te=disk when offloadParamsToCpu is "off"
        KoraOnDevicePlugin.HexagonRecoveryFlags recoveryFlags =
            KoraOnDevicePlugin.resolveHexagonSingleHtpRecoveryFlags(
                1,
                "cannot make enough memory available on HTP0",
                "",
                "off",
                "resident",
                true,
                false,
                false
            );
        assertTrue(recoveryFlags.residentAllocFailed);
        assertEquals("diffusion=disk,te=disk", recoveryFlags.targetParamsBackendArg);

        // Non-Hexagon path still respects explicitDisableOffload=true
        assertEquals("resident", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            true, false, false, false, false,
            5_500_000_000L, 4_200_000_000L, 350_000_000L, 7_500_000_000L,
            true, true, true, 0, true, 0L
        ));
    }

    private static void deleteTestDir(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory() && !Files.isSymbolicLink(f.toPath())) {
            File[] kids = f.listFiles();
            if (kids != null) {
                for (File k : kids) deleteTestDir(k);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}
