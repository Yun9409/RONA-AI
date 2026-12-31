import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXPRESSION_ASSET_STORE_NAME,
  extractEmotionKeyFromAssetStudioGalleryId,
  mergeExpressionImageMaps,
  sanitizeExpressionEntry,
  syncAndMigrateCharacterExpressions,
} from '../src/utils/assetStore';
import {
  applyLanaPrefixPresetToRequest,
  composePromptWithLanaPreset,
  resolveActiveLanaPrefixPreset,
} from '../src/utils/pcServerRouting';
import { OFFLINE_BACKOFF_DELAYS_MS } from '../src/utils/visibilityPolling';
import { DEFAULT_ENGINE_SETTINGS, DEFAULT_IMAGE_PREFIX_PRESETS } from '../src/data/defaults';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const WORKSPACE_ROOT = path.resolve(REPO_ROOT, '..');

function readFile(p) {
  return fs.readFileSync(p, 'utf8');
}

test('1 & 2. Dedicated character expression store, auto-migration of legacy 20 cuts, independent copy & Gallery isolation', async () => {
  assert.equal(EXPRESSION_ASSET_STORE_NAME, 'char_expression_assets');

  // Legacy gallery ID parser extracts emotion key cleanly
  assert.equal(
    extractEmotionKeyFromAssetStudioGalleryId('asset-studio-char1-happy-1735280000123-ab12', 'char1'),
    'happy'
  );
  assert.equal(
    extractEmotionKeyFromAssetStudioGalleryId('asset-studio-char2-happy-1735280000123-ab12', 'char1'),
    null
  );

  // sanitizeExpressionEntry strips galleryItemId completely
  const cleaned = sanitizeExpressionEntry('happy', {
    emotionKey: 'happy',
    dataUrl: 'data:image/png;base64,AAA',
    galleryItemId: 'asset-studio-char1-happy-1735280000123-ab12',
    updatedAt: '2026-12-27T00:00:00Z',
  });
  assert.equal('galleryItemId' in cleaned, false);

  // mergeExpressionImageMaps never loses existing cuts and keeps newer timestamps
  const merged = mergeExpressionImageMaps(
    {
      neutral: { emotionKey: 'neutral', dataUrl: 'data:image/png;base64,OLD', updatedAt: '2026-12-26T00:00:00Z' },
      shy: { emotionKey: 'shy', dataUrl: 'data:image/png;base64,SHY', updatedAt: '2026-12-26T00:00:00Z' },
    },
    {
      neutral: { emotionKey: 'neutral', dataUrl: 'data:image/png;base64,NEW', updatedAt: '2026-12-27T00:00:00Z' },
      happy: { emotionKey: 'happy', dataUrl: 'data:image/png;base64,HAPPY', updatedAt: '2026-12-27T00:00:00Z' },
    }
  );
  assert.equal(Object.keys(merged).length, 3);
  assert.equal(merged.neutral.dataUrl, 'data:image/png;base64,NEW');
  assert.equal(merged.shy.dataUrl, 'data:image/png;base64,SHY');

  // Auto-migration recovers legacy Asset Studio gallery items & char.assets into canonical store without gallery linkage
  const migrated = await syncAndMigrateCharacterExpressions({
    charId: 'char-arona',
    inMemoryExpressions: {
      neutral: {
        emotionKey: 'neutral',
        dataUrl: 'data:image/png;base64,NEUTRAL',
        galleryItemId: 'gal-old',
        updatedAt: '2026-12-27T01:00:00Z',
      },
    },
    charAssets: [
      { name: 'blush.png', type: 'image/png', ext: 'png', dataUrl: 'data:image/png;base64,BLUSH' },
    ],
    knownEmotionKeys: ['neutral', 'happy', 'blush', 'angry'],
    legacyGalleryItems: [
      {
        id: 'asset-studio-char-arona-happy-1735280000123-xy99',
        dataUrl: 'data:image/png;base64,GAL_HAPPY',
        prompt: '1girl, happy',
        seed: 42,
        createdAt: '2026-12-26T12:00:00Z',
      },
    ],
    persistToIdb: false,
  });

  assert.equal(migrated.totalCount, 3);
  assert.equal(migrated.recoveredCount, 2);
  assert.equal(migrated.expressionImages.happy.dataUrl, 'data:image/png;base64,GAL_HAPPY');
  assert.equal(migrated.expressionImages.blush.dataUrl, 'data:image/png;base64,BLUSH');
  assert.equal('galleryItemId' in migrated.expressionImages.neutral, false);
  assert.equal('galleryItemId' in migrated.expressionImages.happy, false);

  // UI & Workshop/Chat integration verification
  const studioSrc = readFile(path.join(REPO_ROOT, 'src/components/AssetStudioView.tsx'));
  assert.ok(studioSrc.includes('data-testid="asset-studio-sync-now-btn"'));
  assert.ok(studioSrc.includes('현재 에셋 이 캐릭터에 즉시 동기화'));
  assert.ok(studioSrc.includes('data-testid="asset-studio-save-gallery-toggle"'));
  assert.ok(studioSrc.includes('생성 시 갤러리에도 함께 저장'));
  assert.ok(studioSrc.includes('ensureIndependentImageDataUrl'));

  const workshopSrc = readFile(path.join(REPO_ROOT, 'src/components/CharacterWorkshopView.tsx'));
  assert.ok(workshopSrc.includes('data-testid="workshop-synced-expressions"'));
  assert.ok(workshopSrc.includes('ensureIndependentImageDataUrl'));

  const modWorkshopSrc = readFile(path.join(WORKSPACE_ROOT, 'rona-mod-workshop/src/App.tsx'));
  assert.ok(modWorkshopSrc.includes('draft.expressionImages'));
});

test('3. Mini-App updates live strictly in MiniAppsLauncherView while Store handles install/remove only', () => {
  const launcherSrc = readFile(path.join(REPO_ROOT, 'src/components/MiniAppsLauncherView.tsx'));
  const storeSrc = readFile(path.join(REPO_ROOT, 'src/components/CartridgeVaultModal.tsx'));
  const launcherStoreSrc = readFile(path.join(REPO_ROOT, 'src/utils/miniAppLauncherStore.ts'));

  assert.ok(launcherSrc.includes('data-testid="miniapps-update-all-btn"'));
  assert.ok(launcherSrc.includes('data-testid="miniapps-update-sheet"'));
  assert.ok(launcherSrc.includes('data-testid="miniapps-update-all-confirm-btn"'));
  assert.ok(launcherSrc.includes('data-testid="miniapps-single-update-btn"'));
  assert.ok(launcherSrc.includes("if (active && viewMode === 'apps')"));

  // All 15 slots mapped for launcher update detection
  assert.ok(launcherStoreSrc.includes("'pack-workshop': 'workshop'"));
  assert.ok(launcherStoreSrc.includes("'pack-presets': 'presets'"));
  assert.ok(launcherStoreSrc.includes("'pack-image': 'gallery'"));

  // Store contains ZERO update buttons/flows
  assert.equal(storeSrc.includes('data-testid="store-update-all-btn"'), false);
  assert.equal(storeSrc.includes('data-testid="store-module-web-bundle"'), false);
  assert.equal(storeSrc.includes('handleUpdateAll'), false);
  assert.equal(storeSrc.includes('handleUpdateWebBundle'), false);
});

test('4 & 5. Home pinned apps space-evenly & unified 44px input heights/padding across app', () => {
  const homeSrc = readFile(path.join(REPO_ROOT, 'src/components/HomeLauncher.tsx'));
  assert.ok(homeSrc.includes('justify-evenly'));
  assert.equal(homeSrc.includes("pinnedApps.length === 1 ? 'justify-center' : 'justify-between gap-1'"), false);

  const studioSrc = readFile(path.join(REPO_ROOT, 'src/components/AssetStudioView.tsx'));
  assert.ok(
    studioSrc.includes('w-full sm:flex-1 min-h-[44px] px-3.5 py-2.5') ||
      studioSrc.includes('w-full sm:flex-1 min-h-[44px] px-3.5 py-[11px]')
  );

  const cssSrc = readFile(path.join(REPO_ROOT, 'src/index.css'));
  assert.ok(cssSrc.includes('min-height: 44px;'));

  const pcPanelSrc = readFile(path.join(REPO_ROOT, 'src/components/PcServerSettingsPanel.tsx'));
  assert.ok(pcPanelSrc.includes('min-h-[44px] px-3.5 py-2.5'));
});

test('6. Lana positive/negative prefix presets assemble in front order across all backends and preserve empty preset list', () => {
  // Default image prefix presets must be empty []
  assert.deepEqual(DEFAULT_IMAGE_PREFIX_PRESETS, []);
  assert.deepEqual(DEFAULT_ENGINE_SETTINGS.imgPromptPrefixPresets, []);

  const settingsWithPreset = {
    ...DEFAULT_ENGINE_SETTINGS,
    imageBackend: 'forge',
    imgPromptPrefix: 'masterpiece, best quality, anime style',
    imgNegativePromptPrefix: 'lowres, worst quality',
    imgPromptSuffix: 'soft lighting, detailed eyes',
    imgNegativePrompt: 'bad hands, lowres, blurry',
  };

  // Resolves active positive/negative prefix cleanly
  const resolved = resolveActiveLanaPrefixPreset(settingsWithPreset);
  assert.equal(resolved.prefix, 'masterpiece, best quality, anime style');
  assert.equal(resolved.negativePrefix, 'lowres, worst quality');
  assert.equal(resolved.suffix, 'soft lighting, detailed eyes');
  assert.equal(resolved.negative, 'bad hands, lowres, blurry');

  // Deduping prompt merge preserves order: prefix -> body -> suffix
  const mergedPrompt = composePromptWithLanaPreset('1girl, masterpiece, silver hair', resolved);
  assert.equal(
    mergedPrompt,
    'masterpiece, best quality, anime style, 1girl, silver hair, soft lighting, detailed eyes'
  );

  // applyLanaPrefixPresetToRequest prepends negativePrefix before negativePrompt with dedupe
  // and clears imgPromptPrefix & imgNegativePromptPrefix on the execution clone to prevent double-prepending
  const applied = applyLanaPrefixPresetToRequest(settingsWithPreset, {
    prompt: '1girl, happy smile',
    negativePrompt: 'bad hands, lowres, blurry',
    promptOnly: false,
  });
  assert.equal(
    applied.params.prompt,
    'masterpiece, best quality, anime style, 1girl, happy smile, soft lighting, detailed eyes'
  );
  assert.equal(applied.params.negativePrompt, 'lowres, worst quality, bad hands, blurry');
  assert.equal(applied.settings.imgPromptPrefix, '');
  assert.equal(applied.settings.imgNegativePromptPrefix, '');
  assert.equal(applied.settings.imgNegativePrompt, 'lowres, worst quality, bad hands, blurry');

  // Fallback recovery from sdPerModelSettings when top-level imgPromptPrefix / imgNegativePromptPrefix are empty
  const perModelFallbackSettings = {
    ...DEFAULT_ENGINE_SETTINGS,
    imageBackend: 'sd',
    imgPromptPrefix: '',
    imgNegativePromptPrefix: '',
    sdStudio: {
      ...DEFAULT_ENGINE_SETTINGS.sdStudio,
      selectedModelId: 'model-illustrious',
      sdPerModelSettings: {
        'model-illustrious': {
          prompt: '1girl',
          negativePrompt: 'bad anatomy',
          promptPrefixId: 'illustrious-hq',
          promptPrefixText: 'masterpiece, absurdres',
          promptNegativePrefixText: 'lowres, worst quality',
          width: 832,
          height: 1216,
          steps: 24,
          cfgScale: 6,
          sampler: 'euler_a',
          scheduler: 'karras',
          seed: -1,
          denoisingStrength: 0.6,
          activeLoras: [],
        },
      },
    },
  };
  const perModelResolved = resolveActiveLanaPrefixPreset(perModelFallbackSettings);
  assert.equal(perModelResolved.prefix, 'masterpiece, absurdres');
  assert.equal(perModelResolved.negativePrefix, 'lowres, worst quality');

  // Host bridge persists imgNegativePromptPrefix, preserves empty promptPrefixPresets [],
  // and Lana sends promptPrefixText + promptNegativePrefixText without promptSuffixText
  const bridgeSrc = readFile(path.join(REPO_ROOT, 'src/sdk/ronaHostBridge.ts'));
  assert.ok(bridgeSrc.includes('applySettingsPatch(persistablePromptPatch)'));
  assert.ok(bridgeSrc.includes('imgNegativePromptPrefix: syncedGenPatch.imgNegativePromptPrefix'));
  assert.ok(
    bridgeSrc.includes('const effectivePrefixPresets = Array.isArray(settings.imgPromptPrefixPresets)')
  );
  assert.equal(
    bridgeSrc.includes('if (normalized.length > 0) {\n        patch.imgPromptPrefixPresets = normalized;'),
    false
  );

  const lanaSrc = readFile(path.join(WORKSPACE_ROOT, 'rona-mod-lana/src/App.tsx'));
  assert.ok(lanaSrc.includes('promptPrefixText: workState.promptPrefixText'));
  assert.ok(lanaSrc.includes('promptNegativePrefixText: workState.promptNegativePrefixText'));
  assert.equal(lanaSrc.includes('promptSuffixText'), false);
});

test('7. Voice Studio auto-applies optimal settings on model install and provides core 3 PC model roles & Voice Create tab', () => {
  const voiceSrc = readFile(path.join(WORKSPACE_ROOT, 'rona-mod-voice-studio/src/App.tsx'));
  assert.ok(voiceSrc.includes('function buildOptimalVoiceRoutingPatchForModel('));
  assert.ok(voiceSrc.includes('PC 음성 모델 관리'));
  assert.equal(voiceSrc.includes('필수 실행 엔진 자동 관리됨 · 목록 숨김'), false);
  assert.ok(voiceSrc.includes('보이스 제작'));
  assert.ok(voiceSrc.includes('보이스 디자인'));
  assert.ok(voiceSrc.includes('커스텀 보이스'));
  assert.ok(voiceSrc.includes('목소리 복제'));
});

test('8. Lossless mobile battery & heat optimization (background pause, backoff, idle sleep, WifiLock, static aurora GPU)', () => {
  assert.deepEqual([...OFFLINE_BACKOFF_DELAYS_MS], [5000, 15000, 60000]);

  const syncSrc = readFile(path.join(REPO_ROOT, 'src/utils/ronaSyncClient.ts'));
  assert.ok(syncSrc.includes('pauseSyncForBackground'));
  assert.ok(syncSrc.includes('OFFLINE_BACKOFF_DELAYS_MS'));
  assert.ok(syncSrc.includes('kora:native-pause'));

  const mainActivitySrc = readFile(
    path.join(REPO_ROOT, 'android/app/src/main/java/com/korastudio/app/MainActivity.java')
  );
  assert.ok(mainActivitySrc.includes('dispatchNativePauseEvent'));
  assert.ok(mainActivitySrc.includes('kora:native-pause'));

  const keepAliveSrc = readFile(
    path.join(REPO_ROOT, 'android/app/src/main/java/com/korastudio/app/KoraKeepAliveService.java')
  );
  assert.ok(keepAliveSrc.includes('hasRunningWorkload'));
  assert.ok(keepAliveSrc.includes('taskNeedsWifiLock'));

  const pluginSrc = readFile(
    path.join(REPO_ROOT, 'android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java')
  );
  assert.ok(pluginSrc.includes('LOCAL_ENGINE_IDLE_SLEEP_MS'));
  assert.ok(pluginSrc.includes('sleepIdleLocalEnginesIfNeeded'));

  const cssSrc = readFile(path.join(REPO_ROOT, 'src/index.css'));
  assert.ok(cssSrc.includes('animation: none !important;'));
  assert.ok(cssSrc.includes('backdrop-filter: none !important;'));
  assert.equal(cssSrc.includes('animation: ronaHeroAuraPulse 4.4s ease-in-out infinite;'), false);
});

test('9. Zero forbidden internal/developer jargon across updated user-facing UI files', () => {
  const banned = ['무료', '0크레딧', '본체', '내장', '분리 모듈', 'OTA', '카트리지', '슬롯', '훅'];
  const uiFiles = [
    path.join(REPO_ROOT, 'src/components/AssetStudioView.tsx'),
    path.join(REPO_ROOT, 'src/components/HomeLauncher.tsx'),
    path.join(REPO_ROOT, 'src/components/MiniAppsLauncherView.tsx'),
    path.join(WORKSPACE_ROOT, 'rona-mod-voice-studio/src/App.tsx'),
    path.join(WORKSPACE_ROOT, 'rona-mod-lana/src/components/LanaPromptComposer.tsx'),
    path.join(WORKSPACE_ROOT, 'rona-mod-workshop/src/App.tsx'),
  ];
  for (const filePath of uiFiles) {
    const src = readFile(filePath);
    // Strip single-line & multi-line comments so code comments don't trigger false positives
    const stripped = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/.*$/gm, '');
    for (const term of banned) {
      // Check Korean visible copy strings (in JSX text or quoted Korean strings)
      const hitRegex = new RegExp(`['"\`>][^'"\`<]*${term}[^'"\`<]*['"\`<]`);
      const match = stripped.match(hitRegex);
      assert.equal(
        match,
        null,
        `Forbidden jargon "${term}" found in ${path.basename(filePath)}: ${match?.[0]}`
      );
    }
  }
});
