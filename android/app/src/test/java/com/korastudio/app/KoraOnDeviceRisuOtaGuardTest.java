package com.korastudio.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class KoraOnDeviceRisuOtaGuardTest {

    @Test
    public void normalizesLegacyYun9409RisuManifestUrls() {
        String canonical = KoraOnDevicePlugin.CANONICAL_RISU_OTA_MANIFEST_URL;

        assertEquals(canonical, KoraOnDevicePlugin.normalizeRisuOtaManifestUrlNative(
            "https://github.com/Yun9409/RONA-AI/releases/download/risu-latest/risu-version.json"
        ));
        assertEquals(canonical, KoraOnDevicePlugin.normalizeRisuOtaManifestUrlNative(
            "https://github.com/Yun9409/Kora-Studio/releases/download/risu-latest/risu-version.json"
        ));
        assertEquals(canonical, KoraOnDevicePlugin.normalizeRisuOtaManifestUrlNative(
            "https://github.com/Yun9409/KoraStudio/releases/download/risu-latest/risu-version.json"
        ));
        assertEquals(canonical, KoraOnDevicePlugin.normalizeRisuOtaManifestUrlNative(
            "https://github.com/Yun9409/RONA/releases/latest/download/risu-version.json"
        ));
        assertEquals(canonical, KoraOnDevicePlugin.normalizeRisuOtaManifestUrlNative(
            "https://github.com/Yun9409/rona-mod-risu-bridge-legacy/releases/download/v1.0.1/risu-version.json?t=99"
        ));
        assertEquals(canonical, KoraOnDevicePlugin.normalizeRisuOtaManifestUrlNative(
            "http://www.github.com/Yun9409/old-repo/releases/download/tag-1/risu-version.json"
        ));
        assertEquals(canonical, KoraOnDevicePlugin.normalizeRisuOtaManifestUrlNative(
            "https://raw.githubusercontent.com/Yun9409/RONA-AI/main/risu-version.json"
        ));

        // Canonical & other rona-mod-risu-bridge tags stay untouched
        assertEquals(canonical, KoraOnDevicePlugin.normalizeRisuOtaManifestUrlNative(canonical));
        String betaBridge =
            "https://github.com/Yun9409/rona-mod-risu-bridge/releases/download/risu-beta/risu-version.json";
        assertEquals(betaBridge, KoraOnDevicePlugin.normalizeRisuOtaManifestUrlNative(betaBridge));

        // Third-party custom URL stays untouched
        String custom = "https://github.com/example/custom-risu/releases/download/v1/risu-version.json";
        assertEquals(custom, KoraOnDevicePlugin.normalizeRisuOtaManifestUrlNative(custom));

        // Null/empty returns empty string so trust check rejects
        assertEquals("", KoraOnDevicePlugin.normalizeRisuOtaManifestUrlNative(null));
        assertEquals("", KoraOnDevicePlugin.normalizeRisuOtaManifestUrlNative("   "));
    }

    @Test
    public void blocksDowngradeOnlyWhenNotForcedInstalledAndRemoteBuiltAtIsOlder() {
        assertTrue(KoraOnDevicePlugin.isRemoteRisuBuildOlder(
            "2026-12-18T10:00:00Z",
            "2026-12-28T06:00:00Z"
        ));
        // Offset timezone ISO-8601 comparison
        assertTrue(KoraOnDevicePlugin.isRemoteRisuBuildOlder(
            "2026-12-18T19:00:00+09:00",
            "2026-12-28T06:00:00Z"
        ));
        assertFalse(KoraOnDevicePlugin.isRemoteRisuBuildOlder(
            "2026-12-28T06:00:00Z",
            "2026-12-28T06:00:00Z"
        ));
        assertFalse(KoraOnDevicePlugin.isRemoteRisuBuildOlder(
            "2026-12-29T00:00:00Z",
            "2026-12-28T06:00:00Z"
        ));
        assertFalse(KoraOnDevicePlugin.isRemoteRisuBuildOlder("", "2026-12-28T06:00:00Z"));
        assertFalse(KoraOnDevicePlugin.isRemoteRisuBuildOlder("2026-12-18T10:00:00Z", null));

        // Guard decision matrix
        assertTrue(KoraOnDevicePlugin.shouldBlockRisuOtaDowngrade(
            false, true, "2026-12-18T10:00:00Z", "2026-12-28T06:00:00Z"
        ));
        assertFalse(KoraOnDevicePlugin.shouldBlockRisuOtaDowngrade(
            true, true, "2026-12-18T10:00:00Z", "2026-12-28T06:00:00Z"
        ));
        assertFalse(KoraOnDevicePlugin.shouldBlockRisuOtaDowngrade(
            false, false, "2026-12-18T10:00:00Z", "2026-12-28T06:00:00Z"
        ));
        assertFalse(KoraOnDevicePlugin.shouldBlockRisuOtaDowngrade(
            false, true, "2026-12-28T06:00:00Z", "2026-12-28T06:00:00Z"
        ));
        assertFalse(KoraOnDevicePlugin.shouldBlockRisuOtaDowngrade(
            false, true, "2026-12-29T01:00:00Z", "2026-12-28T06:00:00Z"
        ));
    }
}
