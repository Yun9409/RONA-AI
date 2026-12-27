import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BASE_13_EMOTION_KEYS,
  BASE_EMOTION_DEFINITIONS,
  buildCharacterBasePromptDraft,
  buildEmotionContinuityLine,
  buildEmotionSystemInstruction,
  coerceEmotionForSensitivity,
  extractExplicitEmotionTag,
  getAvailableEmotionDefinitions,
  inferEmotionFromTextFallback,
  parseEmotionAndCleanText,
  resolveEmotionVoiceSample,
  resolveExpressionImageForEmotion,
  SENSITIVE_7_EMOTION_KEYS,
  SENSITIVE_EMOTION_DEFINITIONS,
  shouldTriggerEmotionHaptic,
  stripEmotionTags,
  stripEmotionTagsForStreaming,
} from '../src/utils/emotionEngine';
import {
  resolveEmotionVoiceModulation,
  splitTextWithProsodyPauses,
} from '../src/utils/voiceEmotionProsody';
import {
  BUILTIN_CARTRIDGES,
  BUILTIN_CORE_MINIAPP_IDS,
  filterVisibleOtaSlotCartridges,
  isBuiltinMiniAppInstalled,
} from '../src/utils/cartridgeStore';
import {
  filterUserMiniAppPacks,
  getShortLauncherAppName,
} from '../src/utils/miniAppLauncherStore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_ROOT = path.resolve(__dirname, '../src');

function readSrc(relPath) {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), 'utf8');
}

test('1. Emotion palette has exact 13 base + 7 sensitive emotions and strict showSensitiveContent gate', () => {
  assert.equal(BASE_EMOTION_DEFINITIONS.length, 13);
  assert.equal(SENSITIVE_EMOTION_DEFINITIONS.length, 7);
  assert.deepEqual(BASE_13_EMOTION_KEYS, [
    'neutral',
    'happy',
    'laugh',
    'shy',
    'love',
    'teasing',
    'sad',
    'angry',
    'contempt',
    'surprised',
    'serious',
    'fear',
    'sleepy',
  ]);
  assert.deepEqual(SENSITIVE_7_EMOTION_KEYS, [
    'seductive',
    'flirty',
    'flustered',
    'mesmerized',
    'pleading',
    'intimate',
    'afterglow',
  ]);

  const offList = getAvailableEmotionDefinitions({ showSensitiveContent: false });
  assert.equal(offList.length, 13);
  assert.equal(offList.some((e) => e.sensitive), false);

  const onList = getAvailableEmotionDefinitions({
    showSensitiveContent: true,
    customEmotionKeys: [{ key: 'smug_wink', labelKo: '도도한 윙크' }],
  });
  assert.equal(onList.length, 21);
  assert.ok(onList.some((e) => e.key === 'seductive'));
  assert.ok(onList.some((e) => e.key === 'smug_wink'));

  assert.equal(coerceEmotionForSensitivity('seductive', false), 'love');
  assert.equal(coerceEmotionForSensitivity('flustered', false), 'shy');
  assert.equal(coerceEmotionForSensitivity('seductive', true), 'seductive');
});

test('2. Hidden [[EMO:...]] tags are completely stripped for final text, streaming partial fragments, and fallback inference', () => {
  const raw = '[[EMO:contempt:0.85]] 흥, 겨우 그 정도 실력으로 날 이기겠다고?';
  const parsed = parseEmotionAndCleanText(raw, {
    showSensitiveContent: false,
    emotionEngineEnabled: true,
  });
  assert.equal(parsed.hadExplicitTag, true);
  assert.equal(parsed.emotion.key, 'contempt');
  assert.equal(parsed.emotion.intensity, 0.85);
  assert.equal(parsed.cleanText, '흥, 겨우 그 정도 실력으로 날 이기겠다고?');
  assert.ok(!parsed.cleanText.includes('[[EMO'));

  // Streaming-safe strip suppresses incomplete trailing tag fragments
  assert.equal(stripEmotionTagsForStreaming('[[EMO:seduct'), '');
  assert.equal(stripEmotionTagsForStreaming('[[EMO:happy:0.8]] 반가워! [[EMO:la'), '반가워! ');
  assert.equal(stripEmotionTags('안녕 [[EMO:love:0.9]] 잘 지냈어?'), '안녕  잘 지냈어?');

  // Sensitive tag gated when OFF, preserved when ON
  const sensitiveOff = extractExplicitEmotionTag('[[EMO:seductive:0.9]] 이리 와...', false);
  assert.equal(sensitiveOff?.key, 'love');
  const sensitiveOn = extractExplicitEmotionTag('[[EMO:seductive:0.9]] 이리 와...', true);
  assert.equal(sensitiveOn?.key, 'seductive');

  // Fallback parser when LLM omits tag
  const fallbackContempt = inferEmotionFromTextFallback('한심하군. 차가운 시선으로 코웃음 쳤다.', false);
  assert.equal(fallbackContempt.key, 'contempt');
  assert.equal(fallbackContempt.source, 'fallback');

  const fallbackSensitive = inferEmotionFromTextFallback('귓가에 속삭이듯 바짝 다가왔다.', true);
  assert.equal(fallbackSensitive.key, 'intimate');
});

test('3. System prompt instruction & emotional continuity line respect settings and sensitivity gate', () => {
  const offInstr = buildEmotionSystemInstruction({
    settings: { emotionEngineEnabled: false, showSensitiveContent: true },
  });
  assert.equal(offInstr, '');

  const baseInstr = buildEmotionSystemInstruction({
    settings: { emotionEngineEnabled: true, showSensitiveContent: false },
  });
  assert.ok(baseInstr.includes('[[EMO:'));
  assert.ok(baseInstr.includes('contempt'));
  assert.ok(!baseInstr.includes('seductive'));

  const sensitiveInstr = buildEmotionSystemInstruction({
    settings: { emotionEngineEnabled: true, showSensitiveContent: true },
    character: {
      expressionImages: {
        smug_custom: { emotionKey: 'smug_custom', dataUrl: 'data:image/png;base64,AAA', updatedAt: '2026-01-01' },
      },
    },
  });
  assert.ok(sensitiveInstr.includes('seductive'));
  assert.ok(sensitiveInstr.includes('smug_custom'));

  const contLine = buildEmotionContinuityLine(
    { key: 'contempt', intensity: 0.8, source: 'tag', updatedAt: Date.now() },
    false
  );
  assert.ok(contLine.includes('감정 관성'));
  assert.ok(contLine.includes('contempt'));
});

test('4. Expression image fallback chain resolves closest parent emotion -> neutral -> avatar', () => {
  const charWithSubset = {
    avatar: 'data:image/png;base64,AVATAR',
    expressionImages: {
      serious: { emotionKey: 'serious', dataUrl: 'data:image/png;base64,SERIOUS', updatedAt: '2026-01-01' },
      happy: { emotionKey: 'happy', dataUrl: 'data:image/png;base64,HAPPY', updatedAt: '2026-01-01' },
      shy: { emotionKey: 'shy', dataUrl: 'data:image/png;base64,SHY', updatedAt: '2026-01-01' },
      neutral: { emotionKey: 'neutral', dataUrl: 'data:image/png;base64,NEUTRAL', updatedAt: '2026-01-01' },
      seductive: { emotionKey: 'seductive', dataUrl: 'data:image/png;base64,SEDUCTIVE', updatedAt: '2026-01-01' },
    },
  };

  // contempt -> serious
  const contemptRes = resolveExpressionImageForEmotion(charWithSubset, 'contempt', {
    showSensitiveContent: false,
  });
  assert.equal(contemptRes.matchedKey, 'serious');
  assert.equal(contemptRes.src, 'data:image/png;base64,SERIOUS');

  // laugh -> happy
  const laughRes = resolveExpressionImageForEmotion(charWithSubset, 'laugh', {
    showSensitiveContent: false,
  });
  assert.equal(laughRes.matchedKey, 'happy');

  // flustered -> shy
  const flusteredRes = resolveExpressionImageForEmotion(charWithSubset, 'flustered', {
    showSensitiveContent: true,
  });
  assert.equal(flusteredRes.matchedKey, 'shy');

  // seductive hidden when showSensitiveContent OFF (maps to love -> happy)
  const sedOff = resolveExpressionImageForEmotion(charWithSubset, 'seductive', {
    showSensitiveContent: false,
  });
  assert.equal(sedOff.matchedKey, 'happy');

  // seductive used directly when showSensitiveContent ON
  const sedOn = resolveExpressionImageForEmotion(charWithSubset, 'seductive', {
    showSensitiveContent: true,
  });
  assert.equal(sedOn.matchedKey, 'seductive');

  // Character with no expressionImages falls back cleanly to single avatar
  const singleAvatarChar = { avatar: 'data:image/png;base64,ONLY_AVATAR' };
  const singleRes = resolveExpressionImageForEmotion(singleAvatarChar, 'angry', {
    showSensitiveContent: false,
  });
  assert.equal(singleRes.src, 'data:image/png;base64,ONLY_AVATAR');
  assert.equal(singleRes.isExpressionAsset, false);
});

test('5. Voice prosody pauses (200~450ms), safe ±5~10% speed/pitch modulation, ElevenLabs stability/style & optional emotion samples', () => {
  const segs = splitTextWithProsodyPauses('잠깐만... 정말이야? — 아니, 믿기지가 않네!', 1.0);
  assert.ok(segs.length >= 3, `expected >= 3 segments, got ${segs.length}`);
  for (let i = 0; i < segs.length - 1; i += 1) {
    assert.ok(
      segs[i].pauseAfterMs >= 200 && segs[i].pauseAfterMs <= 450,
      `pause ${segs[i].pauseAfterMs}ms must stay within 200~450ms`
    );
  }
  assert.equal(segs[segs.length - 1].pauseAfterMs, 0);

  const happyMod = resolveEmotionVoiceModulation({
    emotionKey: 'laugh',
    intensity: 1.0,
    baseSpeed: 1.0,
    basePitch: 1.0,
  });
  assert.ok(happyMod.speed > 1.0 && happyMod.speed <= 1.1);
  assert.ok(happyMod.pitch > 1.0 && happyMod.pitch <= 1.1);
  assert.ok(happyMod.elevenLabs.style > 0.25);
  assert.ok(happyMod.elevenLabs.stability < 0.56);

  const intimateMod = resolveEmotionVoiceModulation({
    emotionKey: 'intimate',
    intensity: 1.0,
    baseSpeed: 1.0,
    basePitch: 1.0,
  });
  assert.ok(intimateMod.speed < 1.0 && intimateMod.speed >= 0.9);
  assert.ok(intimateMod.pitch < 1.0 && intimateMod.pitch >= 0.9);
  assert.ok(intimateMod.elevenLabs.stability >= 0.5);

  // Optional emotion sample prioritization vs single default voice fallback
  const charWithSamples = {
    emotionVoiceSamples: {
      shy: { emotionKey: 'shy', localVoiceBlobId: 'blob-shy', label: '수줍음.wav' },
      seductive: { emotionKey: 'seductive', voiceBankId: 'pc-sed', label: '매혹.wav' },
    },
  };
  assert.equal(
    resolveEmotionVoiceSample(charWithSamples, 'flustered', { showSensitiveContent: true })?.localVoiceBlobId,
    'blob-shy'
  );
  // When showSensitiveContent is OFF, sensitive 'seductive' sample ('pc-sed') is strictly blocked
  // and falls back safely to non-sensitive parent chain ('love' -> 'shy')
  const sedVoiceOff = resolveEmotionVoiceSample(charWithSamples, 'seductive', {
    showSensitiveContent: false,
  });
  assert.notEqual(sedVoiceOff?.voiceBankId, 'pc-sed');
  assert.equal(sedVoiceOff?.localVoiceBlobId, 'blob-shy');
  assert.equal(
    resolveEmotionVoiceSample(charWithSamples, 'seductive', { showSensitiveContent: true })?.voiceBankId,
    'pc-sed'
  );
  assert.equal(
    resolveEmotionVoiceSample(charWithSamples, 'angry', { showSensitiveContent: false }),
    null
  );

  // Haptic helper & prompt draft helper
  assert.ok(
    shouldTriggerEmotionHaptic(
      { key: 'neutral', intensity: 0.5, source: 'fallback', updatedAt: 1 },
      { key: 'surprised', intensity: 0.9, source: 'tag', updatedAt: 2 },
      true
    ) !== null
  );
  assert.equal(
    shouldTriggerEmotionHaptic(
      null,
      { key: 'surprised', intensity: 0.9, source: 'tag', updatedAt: 2 },
      false
    ),
    null
  );

  const draft = buildCharacterBasePromptDraft({
    name: '아로나',
    visualAppearance: 'blue hair, halo, bright eyes',
    visualOutfits: [{ id: 'o1', name: '교복', prompt: 'white sailor uniform' }],
    activeOutfitId: 'o1',
    description: 'desc',
  });
  assert.equal(draft.appearancePrompt, 'blue hair, halo, bright eyes');
  assert.equal(draft.outfitPrompt, 'white sailor uniform');
});

test('6. Asset Studio independent mini-app complies with Store/Launcher/Workshop rules and squircle icon spec', () => {
  const assetPack = BUILTIN_CARTRIDGES.find((c) => c.id === 'pack-asset-studio');
  assert.ok(assetPack, 'pack-asset-studio must exist in BUILTIN_CARTRIDGES');
  assert.equal(assetPack.mounted, false, 'pack-asset-studio must be uninstalled by default');
  assert.equal(assetPack.icon, 'palette');
  assert.equal(assetPack.kind, 'builtin_asset_studio');
  assert.ok(BUILTIN_CORE_MINIAPP_IDS.has('pack-asset-studio'));
  assert.equal(getShortLauncherAppName(assetPack), '에셋 스튜디오');

  // Uninstalled -> hidden from visible launcher packs
  const visibleDefault = filterVisibleOtaSlotCartridges(BUILTIN_CARTRIDGES, {});
  assert.equal(visibleDefault.some((c) => c.id === 'pack-asset-studio'), false);
  assert.equal(isBuiltinMiniAppInstalled(BUILTIN_CARTRIDGES, 'pack-asset-studio'), false);

  // Installed -> visible in launcher packs
  const withInstalled = BUILTIN_CARTRIDGES.map((c) =>
    c.id === 'pack-asset-studio' ? { ...c, mounted: true } : c
  );
  const visibleInstalled = filterUserMiniAppPacks(
    filterVisibleOtaSlotCartridges(withInstalled, {})
  );
  assert.equal(visibleInstalled.some((c) => c.id === 'pack-asset-studio'), true);

  // Workshop shortcut only renders when onOpenAssetStudio is provided (i.e. installed)
  const workshopSrc = readSrc('components/CharacterWorkshopView.tsx');
  assert.ok(workshopSrc.includes('{onOpenAssetStudio && ('));
  assert.ok(workshopSrc.includes('에셋 스튜디오에서 표정 번들 만들기'));

  // App.tsx passes onOpenAssetStudio ONLY when assetStudioInstalled is true
  const appSrc = readSrc('App.tsx');
  assert.ok(appSrc.includes('assetStudioInstalled ? () => navigateToTab(\'asset_studio\') : undefined'));

  // AssetStudioView calls existing Lana pipeline & shows install guide when Lana is missing
  const studioSrc = readSrc('components/AssetStudioView.tsx');
  assert.ok(studioSrc.includes('generateStudioImage('));
  assert.ok(studioSrc.includes('runWithImageBackendLifecycle('));
  assert.ok(studioSrc.includes('saveGalleryImageToIdb('));
  assert.ok(studioSrc.includes('asset-studio-lana-missing'));
  assert.ok(studioSrc.includes('스토어에서 Lana 설치하기'));
  assert.ok(studioSrc.includes('selectedChar && showSensitive'));
  assert.ok(studioSrc.includes('개별 재생성'));

  // CartridgeIcon supports 'palette' linear vector symbol inside transparent squircle outline
  const iconSrc = readSrc('components/CartridgeIcon.tsx');
  assert.ok(iconSrc.includes("case 'palette':"));
});

test('7. Zero banned internal/developer jargon in all new and updated user-facing UI components', () => {
  const banned = /무료|0크레딧|본체|내장|분리 모듈|백엔드|프론트엔드|백·프론트|\bOTA\b|카트리지|슬롯|훅/;
  const uiFiles = [
    'components/AssetStudioView.tsx',
    'components/CharacterVoiceBankPanel.tsx',
  ];
  for (const rel of uiFiles) {
    const src = readSrc(rel);
    const uiStrings = src.match(/(?:>[^<>{}\n]+<|'[^'\n]*'|"[^"\n]*")/g) || [];
    for (const seg of uiStrings) {
      if (/^[a-zA-Z0-9_./:@#\-="'\s,()]+$/.test(seg)) continue;
      assert.equal(
        banned.test(seg),
        false,
        `${rel} contains banned UI jargon: ${seg}`
      );
    }
  }
});
