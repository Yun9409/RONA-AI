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
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults';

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

test('6. Lana prefix/suffix/negative presets assemble consistently across all backends, Asset Studio, and Chat', () => {
  const settingsWithPreset = {
    ...DEFAULT_ENGINE_SETTINGS,
    imageBackend: 'forge',
    imgPromptPrefix: 'masterpiece, best quality, anime style',
    imgPromptSuffix: 'soft lighting, detailed eyes',
    imgNegativePrompt: 'lowres, bad hands, blurry',
  };

  // Resolves active prefix/suffix/negative cleanly
  const resolved = resolveActiveLanaPrefixPreset(settingsWithPreset);
  assert.equal(resolved.prefix, 'masterpiece, best quality, anime style');
  assert.equal(resolved.suffix, 'soft lighting, detailed eyes');
  assert.equal(resolved.negative, 'lowres, bad hands, blurry');

  // Deduping prompt merge preserves order: prefix -> body -> suffix
  const mergedPrompt = composePromptWithLanaPreset('1girl, masterpiece, silver hair', resolved);
  assert.equal(
    mergedPrompt,
    'masterpiece, best quality, anime style, 1girl, silver hair, soft lighting, detailed eyes'
  );

  // applyLanaPrefixPresetToRequest applies preset even for Forge / ComfyUI / NovelAI / OpenRouter / Mobile Node
  const applied = applyLanaPrefixPresetToRequest(settingsWithPreset, {
    prompt: '1girl, happy smile',
    promptOnly: false,
  });
  assert.equal(
    applied.params.prompt,
    'masterpiece, best quality, anime style, 1girl, happy smile, soft lighting, detailed eyes'
  );
  assert.equal(applied.params.negativePrompt, 'lowres, bad hands, blurry');
  assert.equal(applied.settings.imgPromptPrefix, '');

  // Fallback recovery from sdPerModelSettings when top-level imgPromptPrefix is empty
  const perModelFallbackSettings = {
    ...DEFAULT_ENGINE_SETTINGS,
    imageBackend: 'sd',
    imgPromptPrefix: '',
    sdStudio: {
      ...DEFAULT_ENGINE_SETTINGS.sdStudio,
      selectedModelId: 'model-illustrious',
      sdPerModelSettings: {
        'model-illustrious': {
          prompt: '1girl',
          negativePrompt: 'lowres',
          promptPrefixId: 'illustrious-hq',
          promptPrefixText: 'masterpiece, absurdres',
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
  assert.equal(
    resolveActiveLanaPrefixPreset(perModelFallbackSettings).prefix,
    'masterpiece, absurdres'
  );

  // Host bridge persists preset on images.generate; Lana saves promptPrefixText (not positive prompt)
  const bridgeSrc = readFile(path.join(REPO_ROOT, 'src/sdk/ronaHostBridge.ts'));
  assert.ok(bridgeSrc.includes('applySettingsPatch(persistablePromptPatch)'));

  const lanaSrc = readFile(path.join(WORKSPACE_ROOT, 'rona-mod-lana/src/App.tsx'));
  assert.ok(lanaSrc.includes('const savedPrefix = live.promptPrefixText.trim() || live.prompt.trim()'));
  assert.ok(lanaSrc.includes('promptSuffixText: promptSuffixRef.current'));
});

test('7. Voice Studio auto-applies optimal settings on model install and provides beginner guides & status summary', () => {
  const voiceSrc = readFile(path.join(WORKSPACE_ROOT, 'rona-mod-voice-studio/src/App.tsx'));
  assert.ok(voiceSrc.includes('function buildOptimalVoiceRoutingPatchForModel('));
  assert.ok(voiceSrc.includes('설치 완료 · 최적 설정이 자동 적용되었습니다'));
  assert.ok(voiceSrc.includes('data-testid="voice-studio-status-summary-card"'));
  assert.ok(voiceSrc.includes('data-testid="voice-studio-3step-guide"'));
  assert.ok(voiceSrc.includes('목소리 복제용'));
  assert.ok(voiceSrc.includes('기본 한국어 목소리 10종용'));
  assert.ok(voiceSrc.includes('내 말 받아쓰기용'));
  assert.ok(voiceSrc.includes('말끝 자동 감지용'));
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
    path.join(WORKSPACE_ROOT, 'rona-mod-lana/src/components/LanaPromptPresetsCard.tsx'),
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
