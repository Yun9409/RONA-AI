package com.korastudio.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.HashMap;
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
}
