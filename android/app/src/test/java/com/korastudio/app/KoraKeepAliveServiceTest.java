package com.korastudio.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

public class KoraKeepAliveServiceTest {

    @Before
    public void setUp() {
        KoraKeepAliveService.resetStateForTest();
    }

    @After
    public void tearDown() {
        KoraKeepAliveService.resetStateForTest();
    }

    @Test
    public void idleStateHasNoActiveTasksAndTriggersAutoStop() {
        assertFalse(KoraKeepAliveService.hasActiveTasks());
        assertFalse(KoraKeepAliveService.hasActiveImageGenerationTask());
        assertTrue(KoraKeepAliveService.shouldStopWhenIdle());
        assertEquals(1500L, KoraKeepAliveService.STOP_WHEN_IDLE_DELAY_MS);
    }

    @Test
    public void imageGenerationTasksKeepAliveAndShowClearNotificationCopy() {
        KoraKeepAliveService.acquireTask(null, "sd_generation");
        assertTrue(KoraKeepAliveService.hasActiveTasks());
        assertTrue(KoraKeepAliveService.hasActiveImageGenerationTask());
        assertFalse(KoraKeepAliveService.shouldStopWhenIdle());
        assertEquals(
            "이미지 생성 진행 중 · 다른 앱을 사용해도 계속 생성됩니다",
            KoraKeepAliveService.resolveActiveNotificationText()
        );

        KoraKeepAliveService.setTaskActive(null, "js_image_generation", true);
        KoraKeepAliveService.releaseTask("sd_generation");
        assertTrue(KoraKeepAliveService.hasActiveTasks());
        assertTrue(KoraKeepAliveService.hasActiveImageGenerationTask());

        KoraKeepAliveService.setTaskActive(null, "js_image_generation", false);
        assertFalse(KoraKeepAliveService.hasActiveTasks());
        assertFalse(KoraKeepAliveService.hasActiveImageGenerationTask());
        assertTrue(KoraKeepAliveService.shouldStopWhenIdle());
    }

    @Test
    public void sdConvertAndNonImageTasksSelectExpectedNotificationCopy() {
        KoraKeepAliveService.acquireTask(null, "sd_convert");
        assertTrue(KoraKeepAliveService.hasActiveImageGenerationTask());
        assertEquals(
            "이미지 생성 진행 중 · 다른 앱을 사용해도 계속 생성됩니다",
            KoraKeepAliveService.resolveActiveNotificationText()
        );
        KoraKeepAliveService.releaseTask("sd_convert");
        assertTrue(KoraKeepAliveService.shouldStopWhenIdle());

        KoraKeepAliveService.acquireTask(null, "llm_inference");
        assertTrue(KoraKeepAliveService.hasActiveTasks());
        assertFalse(KoraKeepAliveService.hasActiveImageGenerationTask());
        assertEquals(
            "AI 작업 진행 중 · 완료되면 알림이 자동으로 닫힙니다",
            KoraKeepAliveService.resolveActiveNotificationText()
        );
        KoraKeepAliveService.releaseTask("llm_inference");
        assertFalse(KoraKeepAliveService.hasActiveTasks());
        assertTrue(KoraKeepAliveService.shouldStopWhenIdle());
    }

    @Test
    public void mobileNodeStandbyMaintainsActiveStateUntilDisabled() {
        KoraKeepAliveService.setMobileNodeStandby(null, true, "192.168.0.10:18790", null);
        assertTrue(KoraKeepAliveService.isMobileNodeStandbyActive());
        assertTrue(KoraKeepAliveService.hasActiveTasks());
        assertFalse(KoraKeepAliveService.shouldStopWhenIdle());
        assertEquals(
            "192.168.0.10:18790 · PC 연결 대기 중",
            KoraKeepAliveService.resolveActiveNotificationText()
        );

        KoraKeepAliveService.setMobileNodeStandby(null, false, "", null);
        assertFalse(KoraKeepAliveService.isMobileNodeStandbyActive());
        assertFalse(KoraKeepAliveService.hasActiveTasks());
        assertTrue(KoraKeepAliveService.shouldStopWhenIdle());
    }

    @Test
    public void wakeLockTimeoutDifferentiatesGeneralAndImageTasksAndAppExitKeepsOnlyImageTasks() {
        KoraKeepAliveService.acquireTask(null, "llama_inference");
        assertEquals(KoraKeepAliveService.GENERAL_WAKE_LOCK_TIMEOUT_MS, KoraKeepAliveService.resolveActiveWakeLockTimeoutMs());

        KoraKeepAliveService.acquireTask(null, "sd_generation");
        assertEquals(KoraKeepAliveService.IMAGE_WAKE_LOCK_TIMEOUT_MS, KoraKeepAliveService.resolveActiveWakeLockTimeoutMs());

        KoraKeepAliveService.setMobileNodeStandby(null, true, "192.168.0.10:18790", null);
        boolean keepAlive = KoraKeepAliveService.handleAppExitTaskCleanupLocked(null);
        assertTrue(keepAlive);
        assertFalse(KoraKeepAliveService.isMobileNodeStandbyActive());
        assertTrue(KoraKeepAliveService.hasActiveImageGenerationTask());
        assertEquals(KoraKeepAliveService.IMAGE_WAKE_LOCK_TIMEOUT_MS, KoraKeepAliveService.resolveActiveWakeLockTimeoutMs());

        final boolean[] drainedCalled = { false };
        KoraKeepAliveService.setOnImageTasksDrainedOnce(() -> drainedCalled[0] = true);
        KoraKeepAliveService.releaseTask("sd_generation");
        assertTrue(drainedCalled[0]);
        assertFalse(KoraKeepAliveService.hasActiveTasks());
        assertTrue(KoraKeepAliveService.shouldStopWhenIdle());
    }
}
