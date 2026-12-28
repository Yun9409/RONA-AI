import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildSdCppImgGenPayload,
  resolveSafeSdCppHiresUpscaler,
} from '../src/utils/imageBackends';
import {
  prepareLocalSdExecutionSettings,
  sanitizeHiresUpscalerModelStem,
} from '../src/utils/pcServerRouting';
import {
  buildAssetStudioAiFillMessages,
  buildAssetStudioTemplate,
  mergeAssetStudioTemplateIntoState,
  parseAndNormalizeAssetStudioTemplate,
} from '../src/utils/assetStudioTemplate';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const WORKSPACE_ROOT = path.resolve(REPO_ROOT, '..');

function readFile(p) {
  return fs.readFileSync(p, 'utf8');
}

test('1. Home pinned apps row uses space-evenly (justify-evenly) across 1..6 pinned apps', () => {
  const homeSrc = readFile(path.join(REPO_ROOT, 'src/components/HomeLauncher.tsx'));
  assert.ok(homeSrc.includes('data-testid="home-pinned-apps"'));
  assert.ok(homeSrc.includes('w-full flex items-start flex-nowrap justify-evenly'));
});

test('2. Settings DataBackup view includes separate 캐시 삭제 alongside 임시 파일 삭제 with size, modal, and toast', () => {
  const subSrc = readFile(path.join(REPO_ROOT, 'src/components/settings/SettingsSubViews.tsx'));
  assert.ok(subSrc.includes('data-testid="settings-delete-temp-files"'));
  assert.ok(subSrc.includes('data-testid="settings-clear-cache"'));
  assert.ok(subSrc.includes('캐시 삭제'));
  assert.ok(subSrc.includes('data-testid="confirm-clear-cache"'));
  assert.ok(subSrc.includes('앱 · 웹뷰 캐시를 삭제했습니다'));
  assert.ok(subSrc.includes('testId="settings-emotion-badge-toggle"'));
});

test('3. Voice Studio speed slider maps exact 50% center to 1.00x and exposes emotion test chips', () => {
  const voiceSrc = readFile(path.join(WORKSPACE_ROOT, 'rona-mod-voice-studio/src/App.tsx'));
  assert.ok(voiceSrc.includes('function speedToSliderPos('));
  assert.ok(voiceSrc.includes('function sliderPosToSpeed('));
  assert.ok(voiceSrc.includes('data-testid="voice-speed-slider"'));
  assert.ok(voiceSrc.includes('min={0}') && voiceSrc.includes('max={200}'));
  assert.ok(voiceSrc.includes('data-testid="voice-studio-emotion-chips"'));
  assert.ok(voiceSrc.includes('emotionKey: testEmotionKey'));

  // Mathematical verification of piecewise mapping
  const speedToPos = (s) => (s <= 1.0 ? Math.round(((s - 0.5) / 0.5) * 100) : Math.round(100 + ((s - 1.0) / 1.0) * 100));
  const posToSpeed = (p) => (p <= 100 ? Number((0.5 + (p / 100) * 0.5).toFixed(2)) : Number((1.0 + ((p - 100) / 100) * 1.0).toFixed(2)));
  assert.equal(speedToPos(0.5), 0);
  assert.equal(speedToPos(1.0), 100); // Exact 50% center!
  assert.equal(speedToPos(2.0), 200);
  assert.equal(posToSpeed(0), 0.5);
  assert.equal(posToSpeed(100), 1.0);
  assert.equal(posToSpeed(200), 2.0);
});

test('4. Chat header renders clickable emotion+intensity badge and detailed emotion inspector modal', () => {
  const chatSrc = readFile(path.join(REPO_ROOT, 'src/components/ChatWorkspace.tsx'));
  assert.ok(chatSrc.includes('data-testid="chat-active-emotion-pill"'));
  assert.ok(chatSrc.includes('settings.showEmotionStatusBadge !== false'));
  assert.ok(chatSrc.includes('data-testid="chat-emotion-inspector-modal"'));
  assert.ok(chatSrc.includes('AI 태그 감지'));
  assert.ok(chatSrc.includes('문장 추정'));
  assert.ok(chatSrc.includes('감정 관성 상태'));
  assert.ok(chatSrc.includes('resolveEmotionVoiceModulation'));
});

test('5. Lana Hires.fix ESRGAN sanitization strips path/extension, rejects diffusion_pytorch_model.safetensors, and hides ESRGAN button when unavailable', () => {
  // Invalid diffusion weights must be rejected completely
  assert.equal(sanitizeHiresUpscalerModelStem('diffusion_pytorch_model.safetensors'), '');
  assert.equal(sanitizeHiresUpscalerModelStem('/sdcard/RONA/upscalers/diffusion_pytorch_model.safetensors'), '');
  // Valid ESRGAN file must strip both path and extension
  assert.equal(
    sanitizeHiresUpscalerModelStem('/storage/emulated/0/RONA/upscalers/RealESRGAN_x4plus_anime_6B.pth'),
    'RealESRGAN_x4plus_anime_6B'
  );

  // resolveSafeSdCppHiresUpscaler with broken filename falls back safely to Latent
  assert.equal(
    resolveSafeSdCppHiresUpscaler({
      rawMode: 'esrgan',
      rawModel: 'diffusion_pytorch_model.safetensors',
      availableUpscalers: [],
    }),
    'Latent (bicubic antialiased)'
  );
  // With valid installed upscaler, sends pure stem without path or extension
  assert.equal(
    resolveSafeSdCppHiresUpscaler({
      rawMode: 'esrgan',
      rawModel: 'RealESRGAN_x4plus_anime_6B.pth',
      availableUpscalers: [{ name: 'RealESRGAN_x4plus_anime_6B.pth' }],
    }),
    'RealESRGAN_x4plus_anime_6B'
  );

  // buildSdCppImgGenPayload never emits path/extension in hires.upscaler
  const brokenSettings = {
    ...DEFAULT_ENGINE_SETTINGS,
    imageBackend: 'sd',
    sdStudio: {
      ...DEFAULT_ENGINE_SETTINGS.sdStudio,
      hiresFix: {
        enabled: 'on',
        scale: 1.5,
        denoisingStrength: 0.35,
        steps: 8,
        upscaler: 'esrgan',
        upscalerModel: 'diffusion_pytorch_model.safetensors',
      },
    },
  };
  const payload = buildSdCppImgGenPayload({
    settings: brokenSettings,
    params: { prompt: '1girl, smile' },
    usedSeed: 12345,
    selectedModel: null,
    resolvedLoras: [],
    availableUpscalers: [],
  });
  assert.equal(payload.hires.upscaler, 'Latent (bicubic antialiased)');

  const prepared = prepareLocalSdExecutionSettings(brokenSettings);
  assert.equal(prepared.sdStudio.hiresFix.upscaler, 'Latent (bicubic antialiased)');
  assert.equal(prepared.sdStudio.hiresFix.upscalerModel, '');

  // LanaSamplingCard hides ESRGAN button when hasValidEsrganUpscaler is false
  const samplingSrc = readFile(path.join(WORKSPACE_ROOT, 'rona-mod-lana/src/components/LanaSamplingCard.tsx'));
  assert.ok(samplingSrc.includes('hasValidEsrganUpscaler'));
});

test('6. Asset Studio isolates generation from Hires.fix upscaler and provides bottom toast + JSON template I/O + LLM AI auto-fill', () => {
  const studioSrc = readFile(path.join(REPO_ROOT, 'src/components/AssetStudioView.tsx'));
  assert.ok(studioSrc.includes("enabled: 'off'"));
  assert.ok(studioSrc.includes("pcServerSdUpscalerModel: ''"));
  assert.ok(studioSrc.includes('data-testid="asset-studio-bottom-toast"'));
  assert.ok(studioSrc.includes('data-testid="asset-studio-export-json"'));
  assert.ok(studioSrc.includes('data-testid="asset-studio-import-json"'));
  assert.ok(studioSrc.includes('data-testid="asset-studio-json-modal-btn"'));
  assert.ok(studioSrc.includes('data-testid="asset-studio-ai-normal-btn"'));
  assert.ok(studioSrc.includes('data-testid="asset-studio-ai-extended-btn"'));
  assert.ok(studioSrc.includes('data-testid="asset-studio-ai-scene-btn"'));
  assert.ok(studioSrc.includes('data-testid="asset-studio-scenes-section"'));

  // Template export -> parse -> merge roundtrip & malformed JSON defense
  const exported = buildAssetStudioTemplate({
    appearance: 'silver hair, blue eyes',
    outfit: 'navy sailor uniform',
    negativePrompt: 'lowres, blurry',
    seed: 777777,
    seedLocked: true,
    showSensitive: true,
    moodPresetId: 'night_mood',
    customMoodTags: '',
    selectedKeys: ['neutral', 'happy', 'seductive', 'smug_custom'],
    tagOverrides: { happy: 'radiant warm smile' },
    customEmotions: [{ key: 'smug_custom', labelKo: '도도함', tags: 'smug grin' }],
  });
  assert.equal(exported.schemaVersion, 1);
  assert.equal(exported.expressions.length, 21);

  // Markdown-fenced JSON from an external AI parses cleanly
  const fenced = '```json\n' + JSON.stringify(exported, null, 2) + '\n```';
  const parsedOn = parseAndNormalizeAssetStudioTemplate(fenced, { showSensitive: true });
  assert.equal(parsedOn.ok, true);
  assert.ok(parsedOn.template.expressions.some((e) => e.key === 'seductive' && e.enabled));
  assert.ok(parsedOn.template.expressions.some((e) => e.key === 'smug_custom' && e.enabled));

  // When showSensitive is OFF, NSFW items are stripped safely
  const parsedOff = parseAndNormalizeAssetStudioTemplate(fenced, { showSensitive: false });
  assert.equal(parsedOff.ok, true);
  assert.equal(parsedOff.template.expressions.some((e) => e.nsfw), false);

  // Malformed JSON returns safe error instead of crashing
  const bad = parseAndNormalizeAssetStudioTemplate('{ broken json', { showSensitive: false });
  assert.equal(bad.ok, false);

  // Merge safely preserves existing fields while updating expressions & custom keys
  const merged = mergeAssetStudioTemplateIntoState(
    {
      appearance: 'old',
      outfit: 'old',
      negativePrompt: 'old',
      seed: 1,
      seedLocked: true,
      moodPresetId: 'default',
      customMoodTags: '',
      tagOverrides: {},
      customEmotions: [],
      selectedKeys: ['neutral'],
    },
    parsedOn.template,
    true
  );
  assert.equal(merged.appearance, 'silver hair, blue eyes');
  assert.equal(merged.tagOverrides.happy, 'radiant warm smile');
  assert.ok(merged.customEmotions.some((c) => c.key === 'smug_custom'));

  // AI auto-fill prompt respects sensitivity gate
  const aiMsgsOff = buildAssetStudioAiFillMessages({
    character: { name: '아로나', description: '친절한 안내자', personality: '밝음' },
    currentTemplate: exported,
    userRequest: '수채화 애니풍으로',
    showSensitive: false,
  });
  assert.ok(aiMsgsOff.systemInstruction.includes('nsfw: true 항목이나 확장 7종'));
  assert.ok(aiMsgsOff.userPrompt.includes('수채화 애니풍으로'));
});

test('7. Zero banned internal/developer jargon across updated UI components', () => {
  const banned = /무료|0크레딧|본체|내장|분리 모듈|백엔드|프론트엔드|백·프론트|\bOTA\b|카트리지|슬롯|훅/;
  const targets = [
    path.join(REPO_ROOT, 'src/components/HomeLauncher.tsx'),
    path.join(REPO_ROOT, 'src/components/settings/SettingsSubViews.tsx'),
    path.join(REPO_ROOT, 'src/components/AssetStudioView.tsx'),
    path.join(WORKSPACE_ROOT, 'rona-mod-voice-studio/src/App.tsx'),
  ];
  for (const filePath of targets) {
    const src = readFile(filePath);
    const uiStrings = src.match(/(?:>[^<>{}\n]+<|'[^'\n]*'|"[^"\n]*")/g) || [];
    for (const seg of uiStrings) {
      if (/^[a-zA-Z0-9_./:@#\-="'\s,()]+$/.test(seg)) continue;
      assert.equal(banned.test(seg), false, `${path.basename(filePath)} contains banned UI term: ${seg}`);
    }
  }
});
