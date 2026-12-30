import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ASSET_STUDIO_CHAR_BASE_PROMPTS_STORAGE_KEY,
  ASSET_STUDIO_SHARED_PROMPTS_STORAGE_KEY,
  clearSharedAssetStudioPrompts,
  isRetryableAssetBatchError,
  loadCharBasePromptDraft,
  loadSharedAssetStudioPrompts,
  mergeSharedCustomEmotionsWithCharacter,
  mergeSharedScenesWithCharacterAssets,
  runAssetBatchQueueWithRetry,
  saveCharBasePromptDraft,
  saveSharedAssetStudioPrompts,
} from '../src/utils/assetStudioTemplate';
import {
  buildMobileServerIntegrationPatch,
  getMobileServerIntegrationMode,
  hasPcServerConfigured,
  hasPcServerSyncConfigured,
  isPcServerFeatureEnabled,
  isPcServerImage,
  isPcServerLlm,
  isPcServerSyncEnabled,
  isPcServerSyncOnlyMode,
} from '../src/utils/pcServerClient';
import { isSyncAllowedBySettings } from '../src/utils/ronaSyncClient';
import { canUsePcEmbeddingServer } from '../src/utils/unifiedEmbeddingRouter';
import {
  canUsePcAudioServerForStt,
  canUsePcAudioServerForTts,
  ONDEVICE_QWEN3_CHUNK_TIMEOUT_MS,
} from '../src/utils/unifiedVoiceRouter';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    rawMap: map,
  };
}

describe('Batch 13 (RONA-AI): Voice guards, Mobile CPU TTS watchdog, Asset Studio persistence & retry, Sync-only mode', () => {
  it('1. Asset Studio shared prompts persist without image dataUrls, survive character switch, and reset cleanly', () => {
    const store = createMemoryStorage();

    saveSharedAssetStudioPrompts(
      {
        tagOverrides: { happy: 'bright beaming smile, sparkling eyes', angry: 'fierce glare' },
        negativePrompt: 'lowres, worst quality, extra fingers',
        presetMode: 'custom',
        selectedKeys: ['neutral', 'happy', 'angry', 'smug_wink'],
        customEmotions: [{ key: 'smug_wink', labelKo: '도도한 윙크', tags: 'smug wink, playful smirk' }],
        moodPresetId: 'night_mood',
        customMoodTags: 'warm moonlight',
        sceneItems: [
          {
            key: 'cafe_window',
            name: 'cafe_window',
            label: '저녁 카페 창가',
            prompt: 'cozy cafe window at dusk, warm coffee cup',
            enabled: true,
            dataUrl: 'data:image/png;base64,SHOULD_NEVER_BE_SAVED',
            thumbnailDataUrl: 'data:image/jpeg;base64,THUMB_NEVER_SAVED',
          },
        ],
        normalAiRequest: '수채화 애니풍',
        extendedAiRequest: '달빛 무드',
        sceneAiRequest: '일상 장면',
        seedLocked: false,
        denoisingStrength: 0.62,
      },
      store
    );

    const rawJson = store.getItem(ASSET_STUDIO_SHARED_PROMPTS_STORAGE_KEY);
    assert.ok(rawJson, 'Shared prompts key must be written');
    assert.equal(rawJson.includes('SHOULD_NEVER_BE_SAVED'), false, 'dataUrl must never be saved to localStorage');
    assert.equal(rawJson.includes('THUMB_NEVER_SAVED'), false, 'thumbnailDataUrl must never be saved to localStorage');

    const loaded = loadSharedAssetStudioPrompts(store);
    assert.ok(loaded);
    assert.equal(loaded.tagOverrides.happy, 'bright beaming smile, sparkling eyes');
    assert.equal(loaded.negativePrompt, 'lowres, worst quality, extra fingers');
    assert.equal(loaded.presetMode, 'custom');
    assert.deepEqual(loaded.selectedKeys, ['neutral', 'happy', 'angry', 'smug_wink']);
    assert.equal(loaded.customEmotions.length, 1);
    assert.equal(loaded.customEmotions[0].tags, 'smug wink, playful smirk');
    assert.equal(loaded.moodPresetId, 'night_mood');
    assert.equal(loaded.customMoodTags, 'warm moonlight');
    assert.equal(loaded.normalAiRequest, '수채화 애니풍');
    assert.equal(loaded.extendedAiRequest, '달빛 무드');
    assert.equal(loaded.sceneAiRequest, '일상 장면');
    assert.equal(loaded.seedLocked, false);
    assert.equal(loaded.denoisingStrength, 0.62);
    assert.equal(loaded.sceneItems.length, 1);
    assert.equal(loaded.sceneItems[0].prompt, 'cozy cafe window at dusk, warm coffee cup');
    assert.equal('dataUrl' in loaded.sceneItems[0], false);

    // Character switch: match ONLY character B's image dataUrl without overwriting shared prompt text
    const mergedScenesCharB = mergeSharedScenesWithCharacterAssets(loaded.sceneItems, [
      {
        name: 'cafe_window',
        alias: '다른 캐릭터 라벨',
        type: 'image/png',
        ext: 'png',
        prompt: 'old character prompt that must not overwrite shared prompt',
        dataUrl: 'data:image/png;base64,CHAR_B_IMAGE',
      },
      {
        name: 'char_b_only_scene',
        alias: '캐릭터 B 전용 씬',
        type: 'image/png',
        ext: 'png',
        prompt: 'rooftop sunset',
        dataUrl: 'data:image/png;base64,CHAR_B_EXTRA',
      },
    ]);
    assert.equal(mergedScenesCharB[0].key, 'cafe_window');
    assert.equal(mergedScenesCharB[0].prompt, 'cozy cafe window at dusk, warm coffee cup');
    assert.equal(mergedScenesCharB[0].label, '저녁 카페 창가');
    assert.equal(mergedScenesCharB[0].dataUrl, 'data:image/png;base64,CHAR_B_IMAGE');
    assert.equal(mergedScenesCharB.length, 2);

    // Custom emotions preserved across character switch; character's own unknown custom key appended
    const mergedCustom = mergeSharedCustomEmotionsWithCharacter(loaded.customEmotions, {
      smug_wink: { emotionKey: 'smug_wink', label: 'old label', expressionTags: 'old tags', dataUrl: 'x' },
      sleepy_yawn: { emotionKey: 'sleepy_yawn', label: '하품', expressionTags: 'yawning, drowsy', dataUrl: 'y' },
    });
    assert.equal(mergedCustom.length, 2);
    assert.equal(mergedCustom[0].tags, 'smug wink, playful smirk');
    assert.equal(mergedCustom[1].key, 'sleepy_yawn');

    // Per-character base prompt draft stored independently by character ID
    saveCharBasePromptDraft('char_a', { appearancePrompt: 'silver hair, blue eyes', outfitPrompt: 'school uniform' }, store);
    saveCharBasePromptDraft('char_b', { appearancePrompt: 'black bob hair, crimson eyes', outfitPrompt: 'hoodie' }, store);
    assert.ok(store.getItem(ASSET_STUDIO_CHAR_BASE_PROMPTS_STORAGE_KEY));
    assert.deepEqual(loadCharBasePromptDraft('char_a', store), {
      appearancePrompt: 'silver hair, blue eyes',
      outfitPrompt: 'school uniform',
    });
    assert.deepEqual(loadCharBasePromptDraft('char_b', store), {
      appearancePrompt: 'black bob hair, crimson eyes',
      outfitPrompt: 'hoodie',
    });
    assert.equal(loadCharBasePromptDraft('char_c_new', store), null);

    // Reset removes shared prompts cleanly without touching per-character drafts
    clearSharedAssetStudioPrompts(store);
    assert.equal(loadSharedAssetStudioPrompts(store), null);
    assert.ok(loadCharBasePromptDraft('char_a', store));
  });

  it('2. Asset Studio batch queue retries transient timeouts once, records persistent failures, and continues remaining cuts', async () => {
    assert.equal(isRetryableAssetBatchError(new Error('요청 시간 초과 (180초)')), true);
    assert.equal(isRetryableAssetBatchError(new Error('PC 서버 응답 시간이 초과되었습니다')), true);
    assert.equal(isRetryableAssetBatchError(new Error('Failed to fetch')), true);
    assert.equal(isRetryableAssetBatchError(new Error('API 키 인증에 실패했습니다 (401)')), false);

    const abortErr = new Error('cancelled');
    abortErr.name = 'AbortError';
    assert.equal(isRetryableAssetBatchError(abortErr), false);

    const attempts = new Map();
    const retries = [];
    const successes = [];
    const failures = [];
    const ac = new AbortController();

    const items = [
      { key: 'happy', label: '기쁨' },
      { key: 'sad', label: '슬픔' },
      { key: 'angry', label: '화남' },
    ];

    const res = await runAssetBatchQueueWithRetry({
      items,
      signal: ac.signal,
      retryDelayMs: 5,
      maxRetries: 1,
      runItem: async (item) => {
        const count = (attempts.get(item.key) || 0) + 1;
        attempts.set(item.key, count);
        if (item.key === 'happy' && count === 1) {
          throw new Error('요청 시간 초과 (네트워크 지연)');
        }
        if (item.key === 'sad') {
          throw new Error('PC 서버 응답 시간이 초과되었습니다');
        }
      },
      onRetry: (item, _idx, attempt) => retries.push(`${item.key}#${attempt}`),
      onItemSuccess: (item) => successes.push(item.key),
      onItemFailure: (item) => failures.push(item.key),
    });

    assert.equal(res.aborted, false);
    assert.equal(res.completedCount, 2);
    assert.deepEqual(successes, ['happy', 'angry']);
    assert.deepEqual(failures, ['sad']);
    assert.deepEqual(retries, ['happy#1', 'sad#1']);
    assert.equal(res.failedItems.length, 1);
    assert.equal(res.failedItems[0].key, 'sad');
    assert.equal(res.failedItems[0].label, '슬픔');
    assert.equal(attempts.get('happy'), 2);
    assert.equal(attempts.get('sad'), 2);
    assert.equal(attempts.get('angry'), 1);
  });

  it('3. Mobile sync-only mode blocks all PC AI inference routing while enabling /api/sync/* data synchronization', () => {
    const base = {
      pcServerBaseUrl: 'http://192.168.0.10:8787',
      pcServerAccessToken: 'secret',
      pcServerLlmActive: true,
      pcServerImageActive: true,
      activeLlmRuntime: 'api',
      imageBackend: 'custom_api',
      llmBaseUrl: 'http://192.168.0.10:8787/v1',
    };

    const offPatch = buildMobileServerIntegrationPatch('off');
    const syncPatch = buildMobileServerIntegrationPatch('sync_only');
    const fullPatch = buildMobileServerIntegrationPatch('full');

    const offSettings = { ...base, ...offPatch };
    const syncOnlySettings = { ...base, ...syncPatch };
    const fullSettings = { ...base, ...fullPatch };

    // Mode resolution
    assert.equal(getMobileServerIntegrationMode(offSettings), 'off');
    assert.equal(getMobileServerIntegrationMode(syncOnlySettings), 'sync_only');
    assert.equal(getMobileServerIntegrationMode(fullSettings), 'full');
    assert.equal(isPcServerSyncOnlyMode(syncOnlySettings), true);
    assert.equal(isPcServerSyncOnlyMode(offSettings), false);
    assert.equal(isPcServerSyncOnlyMode(fullSettings), false);

    // OFF mode blocks BOTH AI and sync
    assert.equal(isPcServerFeatureEnabled(offSettings), false);
    assert.equal(isPcServerSyncEnabled(offSettings), false);
    assert.equal(isSyncAllowedBySettings(offSettings), false);
    assert.equal(isPcServerLlm(offSettings), false);
    assert.equal(isPcServerImage(offSettings), false);
    assert.equal(canUsePcAudioServerForTts(offSettings, 'pc_voxcpm2_tts'), false);
    assert.equal(canUsePcAudioServerForStt(offSettings, 'pc_qwen3_asr'), false);
    assert.equal(canUsePcEmbeddingServer(offSettings), false);

    // SYNC-ONLY mode blocks ALL PC AI inference routing (LLM, Image, Voice, Embedding) while ALLOWING sync
    assert.equal(isPcServerFeatureEnabled(syncOnlySettings), false);
    assert.equal(hasPcServerConfigured(syncOnlySettings), false);
    assert.equal(isPcServerSyncEnabled(syncOnlySettings), true);
    assert.equal(hasPcServerSyncConfigured(syncOnlySettings), true);
    assert.equal(isSyncAllowedBySettings(syncOnlySettings), true);
    assert.equal(isPcServerLlm(syncOnlySettings), false);
    assert.equal(isPcServerImage(syncOnlySettings), false);
    assert.equal(canUsePcAudioServerForTts(syncOnlySettings, 'pc_voxcpm2_tts'), false);
    assert.equal(canUsePcAudioServerForTts(syncOnlySettings, 'pc_qwen3_tts_clone'), false);
    assert.equal(canUsePcAudioServerForTts(syncOnlySettings, 'auto_korean_best'), false);
    assert.equal(canUsePcAudioServerForStt(syncOnlySettings, 'pc_qwen3_asr'), false);
    assert.equal(canUsePcEmbeddingServer(syncOnlySettings), false);

    // FULL mode allows BOTH AI and sync
    assert.equal(isPcServerFeatureEnabled(fullSettings), true);
    assert.equal(hasPcServerConfigured(fullSettings), true);
    assert.equal(isPcServerSyncEnabled(fullSettings), true);
    assert.equal(isSyncAllowedBySettings(fullSettings), true);
    assert.equal(isPcServerLlm(fullSettings), true);
    assert.equal(isPcServerImage(fullSettings), true);
    assert.equal(canUsePcAudioServerForTts(fullSettings, 'pc_voxcpm2_tts'), true);
    assert.equal(canUsePcAudioServerForStt(fullSettings, 'pc_qwen3_asr'), true);
    assert.equal(canUsePcEmbeddingServer(fullSettings), true);
  });

  it('4. Voice guard removes desktopSpeakText fallback, blocks clone fallback, aligns JS/native timeouts, and monitors CPU ticks', () => {
    const mobileNodeCard = readNorm('src/components/MobileNodeSettingsCard.tsx');
    assert.equal(mobileNodeCard.includes('desktopSpeakText'), false, 'desktopSpeakText default fallback must be removed');
    assert.match(mobileNodeCard, /character:\s*activeCharacter\s*\?\?\s*null/);

    assert.ok(
      ONDEVICE_QWEN3_CHUNK_TIMEOUT_MS >= 420_000,
      `JS chunk timeout (${ONDEVICE_QWEN3_CHUNK_TIMEOUT_MS}ms) must not undercut native 420s ceiling`
    );

    const kt = readNorm('android/app/src/main/java/com/korastudio/app/KoraQwen3TtsEngine.kt');
    assert.match(kt, /CLI_TIMEOUT_SECONDS\s*=\s*420L/);
    assert.match(kt, /parseProcStatCpuTicks/);
    assert.match(kt, /readProcessCpuTicks/);
    assert.match(kt, /VOXCPM2_DEFAULT_INFERENCE_STEPS\s*=\s*6/);
    assert.match(kt, /VOXCPM2_RETRY_BADCASE_MAX_TIMES\s*=\s*1/);
    assert.match(kt, /extractStructuredStderrDetail/);
    assert.equal(kt.includes('CLI_STALL_TIMEOUT_MS = 90_000L'), false);

    const serverHub = readNorm('src/components/ServerHubView.tsx');
    assert.match(serverHub, /grid-cols-3/);
    assert.match(serverHub, /데이터 동기화만/);
    assert.match(serverHub, /전체 연동/);
    assert.match(serverHub, /stopMobileNode/);

    const assetStudio = readNorm('src/components/AssetStudioView.tsx');
    assert.match(assetStudio, /asset-studio-reset-shared-btn/);
    assert.match(assetStudio, /asset-studio-reset-shared-modal/);
    assert.match(assetStudio, /runAssetBatchQueueWithRetry/);
  });
});
