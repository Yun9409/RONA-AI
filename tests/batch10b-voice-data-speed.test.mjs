import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  stripLeadingElevenLabsAudioTags,
  clearElevenLabsModelsCache,
} from '../src/utils/elevenLabsV4.ts';
import {
  planOnDeviceZonosChunks,
  buildOnDeviceDirectTtsSegments,
  resolveEmotionVoiceModulation,
} from '../src/utils/voiceEmotionProsody.ts';
import {
  buildKoreanOptimalVoicePatch,
  buildMobileOnlySettingsPatch,
} from '../src/utils/quickModelRouting.ts';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(repoRoot, '..');

function readNorm(p) {
  return fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
}

describe('Batch 10-B Stages 1-4 Regression & Guardrail Boundary Suite', () => {
  it('Stage 1 (DM-01..DM-10): App.tsx, SettingsSubViews.tsx, DataSyncSettingsCard.tsx guards', () => {
    const appSrc = readNorm(path.join(repoRoot, 'src/App.tsx'));
    assert.match(appSrc, /function buildInitialSessionsMap\([\s\S]*forceUniqueId\?: boolean/);
    assert.ok(appSrc.includes('clearElevenLabsModelsCache()'));
    assert.ok(appSrc.includes('!Array.isArray(data.sessionsByChar)'));
    assert.ok(appSrc.includes('clearSyncTombstone('));
    assert.ok(appSrc.includes("id === 'persona-default'"));

    const subSrc = readNorm(path.join(repoRoot, 'src/components/settings/SettingsSubViews.tsx'));
    assert.equal(subSrc.includes('window.sessionStorage.clear()'), false);
    assert.ok(subSrc.includes('exportingBackup'));
    assert.ok(subSrc.includes('clearingHistory'));

    const syncCardSrc = readNorm(path.join(repoRoot, 'src/components/DataSyncSettingsCard.tsx'));
    assert.ok(syncCardSrc.includes('if (state.syncing || rollingBack) return;'));
  });

  it('Stage 2 (QT-01..QT-05): Qwen3-TTS build llamafile fallback, short chunking, 90s watchdog, generation guard, orphan cleanup', () => {
    const buildSh = readNorm(path.join(repoRoot, 'scripts/build-audiocpp-qwen3-android.sh'));
    assert.ok(buildSh.includes('QWEN3_ENABLE_LLAMAFILE:-ON'));
    assert.ok(buildSh.includes('GGML_LLAMAFILE="${llamafile_flag}"'));
    assert.ok(buildSh.includes('configure_and_build_qwen3 "OFF"'));
    assert.ok(buildSh.includes('_IOLBF'));

    const routerSrc = readNorm(path.join(repoRoot, 'src/utils/unifiedVoiceRouter.ts'));
    assert.ok(routerSrc.includes('softMaxChars: 42'));
    assert.ok(routerSrc.includes('hardMaxChars: 55'));

    const engineKt = readNorm(path.join(repoRoot, 'android/app/src/main/java/com/korastudio/app/KoraQwen3TtsEngine.kt'));
    assert.ok(engineKt.includes('CLI_STALL_TIMEOUT_MS = 90_000L'));
    assert.ok(engineKt.includes('activeGeneration = AtomicLong'));
    assert.ok(engineKt.includes('cleanupOrphanWorkDirs()'));
    assert.ok(engineKt.includes('createWorkDir('));
    assert.ok(engineKt.includes('MAX_THERMAL_SAFE_THREADS = 6'));
  });

  it('Stage 3 (#64, #77, #78, #79, #80, #81, #82): ElevenLabs tags, CJK sentence split, pause preservation, quick routing', () => {
    // #77: mid-sentence audio tags stripped cleanly
    const stripped = stripLeadingElevenLabsAudioTags('[laughs] 안녕하세요 [sighs] 반갑습니다!');
    assert.equal(stripped.includes('[laughs]'), false);
    assert.equal(stripped.includes('[sighs]'), false);
    assert.ok(stripped.includes('안녕하세요') && stripped.includes('반갑습니다!'));

    // #78: clearElevenLabsModelsCache callable
    clearElevenLabsModelsCache();

    // #79: ellipsis and full-width CJK punctuation split
    const chunks = planOnDeviceZonosChunks(
      '오늘 정말 긴 하루를 보냈어… 내일은 조금 더 여유롭게 산책을 시작해 볼까？ 하늘이 맑아서 정말 기대된다！ 이제 천천히 쉬어야지。',
      { softMaxChars: 42, hardMaxChars: 55, minTailChars: 12 }
    );
    assert.ok(chunks.length >= 2, `expected >= 2 chunks split on CJK/ellipsis punctuation, got ${chunks.length}`);
    assert.ok(chunks.every((c) => c.length <= 55), `all Qwen3 chunks must respect hardMaxChars=55`);

    // #80: pause preservation on short fragment merge
    const segments = buildOnDeviceDirectTtsSegments('응… 정말 멋진 하루야! 내일 또 보자.', {
      maxChunkChars: 120,
    });
    assert.ok(segments.length >= 1);

    // #64: ElevenLabs v3 discrete stability {0, 0.5, 1} & user similarityBoost respected
    const mod = resolveEmotionVoiceModulation({
      emotionKey: 'happy',
      intensity: 0.72,
      elevenLabsModelId: 'eleven_v3',
      baseSimilarityBoost: 0.91,
    });
    assert.ok([0, 0.5, 1].includes(mod.elevenLabs.stability), `unexpected v3 stability ${mod.elevenLabs.stability}`);
    assert.equal(mod.elevenLabs.similarityBoost, 0.91);

    // #81 & #82: Korean optimal & mobile-only voice routing
    const optMob = buildKoreanOptimalVoicePatch({
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: false,
      pcServerBaseUrl: '',
    });
    assert.equal(optMob.voiceRouting?.ttsProvider, 'ondevice_qwen3_tts_clone');

    const mobileOnly = buildMobileOnlySettingsPatch({
      ...DEFAULT_ENGINE_SETTINGS,
      voiceRouting: { ...DEFAULT_ENGINE_SETTINGS.voiceRouting, ttsProvider: 'pc_qwen3_tts_clone' },
    });
    assert.equal(mobileOnly.voiceRouting?.ttsProvider, 'ondevice_qwen3_tts_clone');
  });

  it('Stage 4 (ML-04, ML-01, ML-07, ML-12, MS-04): Native engine build scripts enable optimizations with fallback guardrails', () => {
    const llamaSh = readNorm(path.join(workspaceRoot, 'rona-engine-llamacpp/scripts/build-llamacpp.sh'));
    assert.ok(llamaSh.includes('LLAMA_VK_COOPMAT="${LLAMA_VK_COOPMAT:-ON}"'));
    assert.ok(llamaSh.includes('-DGGML_VULKAN_COOPMAT='), 'ML-04 Vulkan COOPMAT flag must be configured');
    assert.ok(llamaSh.includes('-DGGML_CPU_KLEIDIAI='), 'ML-01 KleidiAI flag must be present');
    assert.ok(llamaSh.includes('-DGGML_LLAMAFILE='), 'ML-07 Llamafile flag must be present');
    assert.ok(llamaSh.includes('_IOLBF'), 'ML-12 line-buffered stdio must be applied');
    assert.ok(llamaSh.includes('max-page-size=16384'), '16KB ELF alignment invariant preserved');

    const sdSh = readNorm(path.join(workspaceRoot, 'rona-engine-sdcpp/scripts/build-sdcpp.sh'));
    assert.ok(sdSh.includes('SD_OPENCL_BIN_KERNELS="${SD_OPENCL_BIN_KERNELS:-ON}"'), 'MS-04 Adreno bin kernels default ON');
    assert.ok(sdSh.includes('-DGGML_OPENCL_USE_ADRENO_BIN_KERNELS='), 'MS-04 Adreno bin kernels CMake flag must be set');
    assert.ok(sdSh.includes('-DGGML_CPU_KLEIDIAI='), 'MS-04 KleidiAI must be present');
    assert.ok(sdSh.includes('max-page-size=16384'), '16KB ELF alignment invariant preserved');
  });

  it('Stage 4 (KoraOnDevicePlugin.java + pcServerClient.ts): Guardrails for MM-01, ML-11, MS-02, MS-03, MS-06, MS-11, PS-14', () => {
    const javaSrc = readNorm(path.join(repoRoot, 'android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java'));
    assert.ok(javaSrc.includes('--moe-cache-mib'));
    assert.ok(javaSrc.includes('--cache-reuse'));
    assert.ok(javaSrc.includes('resolveSdVulkanMaxNodesPerSubmit'));
    assert.ok(javaSrc.includes('shouldKeepSdOpenClTeVaeOnGpu'));
    assert.ok(javaSrc.includes('GGML_OPENCL_FUSED_QKV'));
    assert.ok(javaSrc.includes('probeSdCapabilities'));
    assert.ok(javaSrc.includes('KORA_OPENCL_DISABLE'));
    assert.ok(javaSrc.includes('HTP0'));

    const pcClientSrc = readNorm(path.join(repoRoot, 'src/utils/pcServerClient.ts'));
    assert.ok(pcClientSrc.includes('consumePcSdJobSse'));
    assert.ok(pcClientSrc.includes('/events'));
    assert.ok(pcClientSrc.includes('computeAdaptiveSdPollMs'));
  });
});
