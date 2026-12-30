package com.korastudio.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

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
    public void hexagonV81AllowsTeDiskResidencyAtPlus1700MbHeadroom() {
        long ditPlusVae = 6_000_000_000L;
        long vaeBytes = 400_000_000L;
        long totalBytes = 9_500_000_000L;

        String at1700Mb = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            totalBytes, ditPlusVae, vaeBytes, ditPlusVae + 1_700_000_000L,
            false, false, false
        );
        assertEquals("te=disk", at1700Mb);

        String ditResidentTier = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            totalBytes, ditPlusVae, vaeBytes, ditPlusVae + 1_650_000_000L,
            false, false, false
        );
        assertEquals("te=disk,vae=disk", ditResidentTier);

        String vaeResidentTier = KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, true,
            totalBytes, ditPlusVae, vaeBytes, 6_800_000_000L,
            false, false, false
        );
        assertEquals("diffusion=disk,te=disk", vaeResidentTier);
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
    public void opt10HexagonV75AndV79EnforceConservativeResidencyCapsAndImmediateDiskFallback() {
        // v79: <= 2.8GB total fits resident; 3.5GB DiT exceeds 3.1GB FastRPC cap -> falls back to disk
        assertEquals("resident", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, false,
            2_700_000_000L, 2_200_000_000L, 350_000_000L, 6_000_000_000L,
            true, true, true, 79, false
        ));
        assertEquals("te=disk", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, false,
            5_500_000_000L, 3_000_000_000L, 350_000_000L, 6_000_000_000L,
            false, true, true, 79, false
        ));
        assertEquals("diffusion=disk,te=disk", KoraOnDevicePlugin.resolveSdParamsBackendArg(
            false, false, true, false, false,
            6_500_000_000L, 3_600_000_000L, 400_000_000L, 6_000_000_000L,
            false, false, true, 79, false
        ));

        // v75: stricter <= 2.3GB resident, <= 2.6GB te=disk
        assertEquals("resident", KoraOnDevicePlugin.resolveSdParamsBackendArg(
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
    public void batch12HexagonPreservesDualHtpAndHostBufForTeDiskWhileCollapsingFullEviction() {
        List<String> dualHtp = Arrays.asList("HTP0", "HTP1");
        long dit310GiB = Math.round(3.10 * 1024.0 * 1024.0 * 1024.0);
        double totalGiB = 12.0;
        double availGiB = 6.80;
        double archCapGiB = 7.5;

        // 1) paramsBackendArg = "te=disk": DiT stays resident in RAM (only TE is on disk) -> MUST keep dual HTP0&HTP1
        List<String> resolvedTeDisk = KoraOnDevicePlugin.resolveEffectiveSdHtpDevices(
            dualHtp, 1, true, 81, totalGiB, availGiB, "te=disk", false, false, dit310GiB, 0, archCapGiB
        );
        assertEquals(2, resolvedTeDisk.size());
        assertEquals("HTP0", resolvedTeDisk.get(0));
        assertEquals("HTP1", resolvedTeDisk.get(1));

        // 2) Full diffusion eviction ("diffusion=disk,te=disk,vae=disk") MUST collapse to single HTP0
        List<String> resolvedFullEvict = KoraOnDevicePlugin.resolveEffectiveSdHtpDevices(
            dualHtp, 1, true, 81, totalGiB, availGiB, KoraOnDevicePlugin.SD_PARAMS_BACKEND_FULL_DISK_KEEP_UPSCALER, false, false, dit310GiB, 0, archCapGiB
        );
        assertEquals(1, resolvedFullEvict.size());
        assertEquals("HTP0", resolvedFullEvict.get(0));
        double singleMaxVram = KoraOnDevicePlugin.resolveSdHexagonMaxVramGiB(
            totalGiB, availGiB, archCapGiB, 0, resolvedFullEvict.size(), false
        );
        assertTrue("Expected full single-HTP --max-vram >= 5.50 GiB, got " + singleMaxVram, singleMaxVram >= 5.50);

        // 3) GGML_HEXAGON_HOSTBUF stays enabled for both "resident" and "te=disk" when safe conditions hold,
        // and disables for full eviction or fallback states.
        assertTrue(KoraOnDevicePlugin.shouldEnableSafeHexagonHostBuf(false, false, false, 81, 12.0, 6.8, "resident"));
        assertTrue(KoraOnDevicePlugin.shouldEnableSafeHexagonHostBuf(false, false, false, 81, 12.0, 6.8, "te=disk"));
        assertFalse(KoraOnDevicePlugin.shouldEnableSafeHexagonHostBuf(false, false, false, 81, 12.0, 6.8, "diffusion=disk,te=disk,vae=disk"));
        assertFalse(KoraOnDevicePlugin.shouldEnableSafeHexagonHostBuf(true, false, false, 81, 12.0, 6.8, "te=disk"));
        assertFalse(KoraOnDevicePlugin.shouldEnableSafeHexagonHostBuf(false, false, false, 81, 12.0, 6.0, "te=disk"));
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
}
