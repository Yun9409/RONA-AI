package com.korastudio.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import org.junit.Test;

public class KoraOnDeviceProbeCacheTest {

    @Test
    public void probeCacheKeyChangesWhenAnyTupleMemberChanges() {
        String base = KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf",
            4_000_000_000L,
            1700000000000L,
            12_000_000L,
            1700000001000L,
            "hexagon",
            "999",
            "q8_0",
            "q8_0",
            "auto"
        );
        String same = KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf",
            4_000_000_000L,
            1700000000000L,
            12_000_000L,
            1700000001000L,
            "HEXAGON",
            "999",
            "Q8_0",
            "q8_0",
            "AUTO"
        );
        assertEquals(base, same);

        assertNotEquals(base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_001L, 1700000000000L, 12_000_000L, 1700000001000L, "hexagon", "999", "q8_0", "q8_0", "auto"
        ));
        assertNotEquals(base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_001L, 1700000001000L, "hexagon", "999", "q8_0", "q8_0", "auto"
        ));
        assertNotEquals(base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L, "vulkan", "999", "q8_0", "q8_0", "auto"
        ));
        assertNotEquals(base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L, "hexagon", "0", "q8_0", "q8_0", "auto"
        ));
        assertNotEquals(base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L, "hexagon", "999", "f16", "q8_0", "auto"
        ));
        assertNotEquals(base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L, "hexagon", "999", "q8_0", "q8_0", "off"
        ));
    }

    @Test
    public void probeCacheKeySeparatesVulkanFp32MmprojDraftMtpCtxAndExtraArgs() {
        String fp16Base = KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf",
            4_000_000_000L,
            1700000000000L,
            12_000_000L,
            1700000001000L,
            "vulkan",
            "auto",
            "f16",
            "f16",
            "off",
            false,
            "/data/models/mmproj.gguf",
            "/data/models/draft.gguf",
            "/data/models/mtp.gguf",
            8192,
            Arrays.asList("--temp", "0.7")
        );
        // BUG-02: Vulkan FP32 fallback must NOT collide with Vulkan FP16 cache key
        assertNotEquals(fp16Base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L,
            "vulkan", "auto", "f16", "f16", "off", true,
            "/data/models/mmproj.gguf", "/data/models/draft.gguf", "/data/models/mtp.gguf", 8192, Arrays.asList("--temp", "0.7")
        ));
        // mmproj path
        assertNotEquals(fp16Base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L,
            "vulkan", "auto", "f16", "f16", "off", false,
            "", "/data/models/draft.gguf", "/data/models/mtp.gguf", 8192, Arrays.asList("--temp", "0.7")
        ));
        // draft path
        assertNotEquals(fp16Base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L,
            "vulkan", "auto", "f16", "f16", "off", false,
            "/data/models/mmproj.gguf", "", "/data/models/mtp.gguf", 8192, Arrays.asList("--temp", "0.7")
        ));
        // mtpModel path
        assertNotEquals(fp16Base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L,
            "vulkan", "auto", "f16", "f16", "off", false,
            "/data/models/mmproj.gguf", "/data/models/draft.gguf", "", 8192, Arrays.asList("--temp", "0.7")
        ));
        // ctxSize
        assertNotEquals(fp16Base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L,
            "vulkan", "auto", "f16", "f16", "off", false,
            "/data/models/mmproj.gguf", "/data/models/draft.gguf", "/data/models/mtp.gguf", 16384, Arrays.asList("--temp", "0.7")
        ));
        // extraArgs
        assertNotEquals(fp16Base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L,
            "vulkan", "auto", "f16", "f16", "off", false,
            "/data/models/mmproj.gguf", "/data/models/draft.gguf", "/data/models/mtp.gguf", 8192, Collections.emptyList()
        ));
    }

    @Test
    public void hexagonBootSoftFailureLogDoesNotFalsePositiveOnHealthyBoot() {
        assertFalse(KoraOnDevicePlugin.isHexagonBootSoftFailureLog(
            "[INFO] Using backend 'HTP0' (Snapdragon Hexagon NPU)\n[INFO] sd-server listening on 127.0.0.1:8088"
        ));
        assertFalse(KoraOnDevicePlugin.isHexagonBootSoftFailureLog(
            "[INFO] Loaded backend 'HTP0'\n[WARN] optional cache file not found, continuing"
        ));
        assertTrue(KoraOnDevicePlugin.isHexagonBootSoftFailureLog(
            "[ERROR] backend 'HTP0' was not found"
        ));
        assertTrue(KoraOnDevicePlugin.isHexagonBootSoftFailureLog(
            "[ERROR] failed to initialize backend 'HTP0'"
        ));
        assertTrue(KoraOnDevicePlugin.isHexagonBootSoftFailureLog(
            "[WARN] ggml-hex: failed to load libggml-htp.so"
        ));
        assertTrue(KoraOnDevicePlugin.isHexagonBootSoftFailureLog(
            "[INFO] Using CPU backend"
        ));
    }

    @Test
    public void pruneVerifiedProbeEntriesKeepsNewestSixtyFour() {
        Map<String, Long> entries = new HashMap<>();
        for (int i = 0; i < 70; i++) {
            entries.put("k" + i, 1000L + i);
        }
        KoraOnDevicePlugin.pruneVerifiedProbeMap(entries, 64);
        assertEquals(64, entries.size());
        for (int i = 0; i < 6; i++) {
            assertFalse("oldest key k" + i + " should be evicted", entries.containsKey("k" + i));
        }
        for (int i = 6; i < 70; i++) {
            assertTrue("newer key k" + i + " should be kept", entries.containsKey("k" + i));
        }
    }
}
