package com.korastudio.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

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
            "99",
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
            "99",
            "Q8_0",
            "q8_0",
            "AUTO"
        );
        assertEquals(base, same);

        assertNotEquals(base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_001L, 1700000000000L, 12_000_000L, 1700000001000L, "hexagon", "99", "q8_0", "q8_0", "auto"
        ));
        assertNotEquals(base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_001L, 1700000001000L, "hexagon", "99", "q8_0", "q8_0", "auto"
        ));
        assertNotEquals(base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L, "vulkan", "99", "q8_0", "q8_0", "auto"
        ));
        assertNotEquals(base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L, "hexagon", "0", "q8_0", "q8_0", "auto"
        ));
        assertNotEquals(base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L, "hexagon", "99", "f16", "q8_0", "auto"
        ));
        assertNotEquals(base, KoraOnDevicePlugin.buildLlamaProbeCacheKey(
            "/data/models/gemma4.gguf", 4_000_000_000L, 1700000000000L, 12_000_000L, 1700000001000L, "hexagon", "99", "q8_0", "q8_0", "off"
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
