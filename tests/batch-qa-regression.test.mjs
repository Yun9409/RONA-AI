import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  hasCharAssetsChanged,
  hasExpressionMapChanged,
  mergeCharAssetsWithTombstones,
  mergeDeletionTombstones,
  mergeExpressionImageMaps,
  normalizeSceneAssetKey,
  resolveCharacterHydratedMedia,
} from '../src/utils/assetStore.ts';
import {
  buildAssetStudioAiFillMessages,
  buildAssetStudioTemplate,
  mergeAssetStudioTemplateIntoState,
  parseAndNormalizeAssetStudioTemplate,
} from '../src/utils/assetStudioTemplate.ts';
import {
  applyPulledRecordsToLocal,
  buildLocalChangesFromSnapshot,
  isUnmodifiedDefaultCharacter,
} from '../src/utils/ronaSyncClient.ts';
import { DEFAULT_SEOYEON_CHARACTER } from '../src/data/defaultSeoyeonPack.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspaceRoot = path.resolve(repoRoot, '..');

function make10Expressions(prefix, isoTs) {
  const keys = [
    'neutral',
    'happy',
    'shy',
    'sad',
    'angry',
    'surprised',
    'blush',
    'worried',
    'smirk',
    'crying',
  ];
  const map = {};
  for (const key of keys) {
    map[key] = {
      emotionKey: key,
      dataUrl: `${prefix}/${key}.png`,
      updatedAt: isoTs,
    };
  }
  return map;
}

describe('Batch QA Regression Suite — Asset Hydration, Tombstones, Sync, Asset Studio Split & Voice Unification', () => {
  it('1. Restores 10 realistic user expression cuts over 10 bundled default illustrations even when counts match', () => {
    const baseChar = {
      ...DEFAULT_SEOYEON_CHARACTER,
      id: 'char-seoyeon-01',
      expressionImages: make10Expressions('/characters/seoyeon', '2026-01-01T00:00:00.000Z'),
      assets: [
        {
          name: 'cafe_rain',
          type: 'image',
          dataUrl: '/characters/seoyeon/cafe_rain.png',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    };

    const userRealistic10 = make10Expressions('data:image/png;base64,REALISTIC', '2026-12-28T05:00:00.000Z');
    const userScene = [
      {
        name: 'cafe_rain',
        type: 'image',
        dataUrl: 'data:image/png;base64,REALISTIC_SCENE',
        prompt: 'rainy night cafe window',
        updatedAt: '2026-12-28T05:00:00.000Z',
      },
    ];

    assert.equal(Object.keys(baseChar.expressionImages).length, 10);
    assert.equal(Object.keys(userRealistic10).length, 10);
    assert.equal(hasExpressionMapChanged(baseChar.expressionImages, userRealistic10), true);
    assert.equal(hasCharAssetsChanged(baseChar.assets, userScene), true);

    const hydrated = resolveCharacterHydratedMedia(
      baseChar,
      {
        avatar: 'data:image/png;base64,REALISTIC_AVATAR',
        assets: userScene,
        expressionImages: userRealistic10,
      },
      DEFAULT_SEOYEON_CHARACTER
    );

    assert.equal(hydrated.changed, true);
    assert.equal(hydrated.avatar, 'data:image/png;base64,REALISTIC_AVATAR');
    assert.equal(hydrated.expressionImages.neutral.dataUrl, 'data:image/png;base64,REALISTIC/neutral.png');
    assert.equal(hydrated.expressionImages.happy.dataUrl, 'data:image/png;base64,REALISTIC/happy.png');
    const restoredScene = hydrated.assets.find((a) => a.name === 'cafe_rain');
    assert.ok(restoredScene, 'user scene asset must be restored');
    assert.equal(restoredScene.dataUrl, 'data:image/png;base64,REALISTIC_SCENE');

    // Re-running hydration with already-hydrated state reports changed=false (no render loop)
    const hydratedChar = {
      ...baseChar,
      avatar: hydrated.avatar,
      assets: hydrated.assets,
      expressionImages: hydrated.expressionImages,
    };
    const secondPass = resolveCharacterHydratedMedia(
      hydratedChar,
      {
        avatar: 'data:image/png;base64,REALISTIC_AVATAR',
        assets: userScene,
        expressionImages: userRealistic10,
      },
      DEFAULT_SEOYEON_CHARACTER
    );
    assert.equal(secondPass.changed, false);
  });

  it('2. Suppresses deleted expression cuts and scene assets via per-item tombstones across sync merges', () => {
    const tOld = Date.parse('2026-12-28T01:00:00.000Z');
    const tDelete = Date.parse('2026-12-28T02:00:00.000Z');
    const tRecreate = Date.parse('2026-12-28T03:00:00.000Z');

    const localExpr = {
      neutral: { emotionKey: 'neutral', dataUrl: 'data:image/png;base64,N1', updatedAt: new Date(tOld).toISOString() },
    };
    const remoteExpr = {
      neutral: { emotionKey: 'neutral', dataUrl: 'data:image/png;base64,N1', updatedAt: new Date(tOld).toISOString() },
      angry: { emotionKey: 'angry', dataUrl: 'data:image/png;base64,OLD_ANGRY', updatedAt: new Date(tOld).toISOString() },
      happy: { emotionKey: 'happy', dataUrl: 'data:image/png;base64,NEW_HAPPY', updatedAt: new Date(tRecreate).toISOString() },
    };

    const tombstones = mergeDeletionTombstones({ angry: tDelete }, { happy: tDelete });
    const mergedExpr = mergeExpressionImageMaps(localExpr, remoteExpr, tombstones);
    assert.ok(mergedExpr.neutral, 'untombstoned expression remains');
    assert.equal(mergedExpr.angry, undefined, 'older deleted expression must NOT resurrect');
    assert.equal(mergedExpr.happy?.dataUrl, 'data:image/png;base64,NEW_HAPPY', 'newer recreated expression overrides older tombstone');

    const localAssets = [
      { name: 'beach_sunset', type: 'image', dataUrl: 'data:image/png;base64,B1', updatedAt: new Date(tOld).toISOString() },
    ];
    const remoteAssets = [
      { name: 'beach_sunset', type: 'image', dataUrl: 'data:image/png;base64,B1', updatedAt: new Date(tOld).toISOString() },
      { name: 'old_room', type: 'image', dataUrl: 'data:image/png;base64,R1', updatedAt: new Date(tOld).toISOString() },
      { name: 'new_cafe', type: 'image', dataUrl: 'data:image/png;base64,C2', updatedAt: new Date(tRecreate).toISOString() },
    ];
    const assetTombs = {
      [normalizeSceneAssetKey({ name: 'old_room' })]: tDelete,
      [normalizeSceneAssetKey({ name: 'new_cafe' })]: tDelete,
    };
    const mergedAssets = mergeCharAssetsWithTombstones(localAssets, remoteAssets, assetTombs);
    assert.equal(mergedAssets.some((a) => a.name === 'beach_sunset'), true);
    assert.equal(mergedAssets.some((a) => a.name === 'old_room'), false, 'deleted scene asset must NOT resurrect');
    assert.equal(mergedAssets.some((a) => a.name === 'new_cafe'), true, 'recreated scene asset after tombstone stays');
  });

  it('3. Marks Seoyeon with replaced expression/scene assets as modified, pushes real assets, and syncs showSensitiveContent', async () => {
    const defaultSeoyeon = DEFAULT_SEOYEON_CHARACTER;
    assert.ok(defaultSeoyeon, 'default Seoyeon character must exist');
    assert.equal(isUnmodifiedDefaultCharacter(defaultSeoyeon), true);

    const customSeoyeon = {
      ...defaultSeoyeon,
      updatedAt: '2026-12-28T06:00:00.000Z',
      expressionImages: {
        ...(defaultSeoyeon.expressionImages || {}),
        neutral: {
          emotionKey: 'neutral',
          dataUrl: 'data:image/png;base64,CUSTOM_REALISTIC_SEOYEON',
          updatedAt: '2026-12-28T06:00:00.000Z',
        },
      },
      assets: [
        {
          name: 'sunset_rooftop',
          type: 'image',
          dataUrl: 'data:image/png;base64,ROOFTOP_SCENE',
          prompt: 'rooftop golden hour',
          updatedAt: '2026-12-28T06:00:00.000Z',
        },
      ],
      deletedExpressionTombstones: { angry: Date.parse('2026-12-28T05:30:00.000Z') },
    };

    assert.equal(
      isUnmodifiedDefaultCharacter(customSeoyeon),
      false,
      'Seoyeon with custom expressions/scenes must NOT be skipped as unmodified default'
    );

    const makeSnap = (chars, showSensitive, displayTs) => ({
      characters: chars,
      personas: [],
      activePersonaId: '',
      userPersonaName: '',
      groupWorldviews: [],
      sessionsByChar: {},
      groupSessions: [],
      ltmMemories: [],
      presets: [],
      risuModules: [],
      hypaPresets: [],
      sdPerModelSettings: {},
      customAgents: [],
      customSkills: [],
      apiSecrets: {},
      showSensitiveContent: showSensitive,
      displayPrefsUpdatedAt: displayTs,
    });
    const prefs = {
      enabled: true,
      autoSync: true,
      namespaces: ['characters', 'presets'],
      syncGalleryBlobs: false,
      lastSeq: 0,
      lastSyncAt: 0,
    };

    const built = buildLocalChangesFromSnapshot(
      makeSnap([customSeoyeon], true, Date.parse('2026-12-28T06:01:00.000Z')),
      prefs,
      Date.parse('2026-12-28T06:02:00.000Z'),
      {},
      {}
    );

    const charPush = built.find(
      (b) => b.change.namespace === 'characters' && b.change.id === 'char:char-seoyeon-01'
    );
    assert.ok(charPush, 'modified Seoyeon must be included in sync push changes');
    assert.equal(charPush.change.payload.kind, 'character');
    assert.ok(
      Array.isArray(charPush.change.payload.data.assets) && charPush.change.payload.data.assets.length === 1,
      'scene assets must NOT be wiped to [] on push'
    );
    assert.equal(charPush.change.payload.data.assets[0].name, 'sunset_rooftop');
    assert.equal(
      charPush.change.payload.data.deletedExpressionTombstones.angry,
      Date.parse('2026-12-28T05:30:00.000Z')
    );

    const displayPrefsPush = built.find(
      (b) => b.change.namespace === 'presets' && b.change.id === 'display-prefs:active'
    );
    assert.ok(displayPrefsPush, 'display preferences (showSensitiveContent) must be pushed');
    assert.equal(displayPrefsPush.change.payload.kind, 'displayPrefs');
    assert.equal(displayPrefsPush.change.payload.showSensitiveContent, true);

    // Pulling display-prefs and tombstoned character applies cleanly without resurrecting deleted cut
    const applied = await applyPulledRecordsToLocal(
      { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: '', pcServerEnabled: true },
      [
        {
          namespace: 'characters',
          id: 'char:char-seoyeon-01',
          seq: 1,
          updatedAt: Date.parse('2026-12-28T06:00:00.000Z'),
          deleted: false,
          payload: { kind: 'character', data: customSeoyeon },
        },
        {
          namespace: 'presets',
          id: 'display-prefs:active',
          seq: 2,
          updatedAt: Date.parse('2026-12-28T06:01:00.000Z'),
          deleted: false,
          payload: { kind: 'displayPrefs', showSensitiveContent: true },
        },
      ],
      makeSnap([defaultSeoyeon], false, 0),
      prefs,
      {},
      {}
    );
    assert.equal(applied.patch.showSensitiveContent, true);
    const pulledSeoyeon = (applied.patch.characters || []).find((c) => c.id === 'char-seoyeon-01');
    assert.ok(pulledSeoyeon);
    const pulledRooftop = pulledSeoyeon.assets.find((a) => a.name === 'sunset_rooftop');
    assert.ok(pulledRooftop, 'pushed scene asset must be preserved after pull');
    assert.equal(pulledRooftop.dataUrl, 'data:image/png;base64,ROOFTOP_SCENE');
    assert.equal(
      pulledSeoyeon.expressionImages?.angry,
      undefined,
      'tombstoned default expression must stay deleted after pull'
    );
  });

  it('4. Supports Normal/Extended/Scene JSON export-import roundtrip, selective scopes, and 3-way isolated AI generation', () => {
    const exported = buildAssetStudioTemplate({
      appearance: 'long black hair, brown eyes',
      outfit: 'cream knit sweater',
      negativePrompt: 'lowres, bad hands',
      seed: 424242,
      seedLocked: true,
      showSensitive: true,
      moodPresetId: 'night_mood',
      customMoodTags: 'warm dim bedroom light',
      selectedKeys: ['neutral', 'happy', 'seductive', 'bliss'],
      tagOverrides: {
        happy: 'gentle radiant smile, eyes curved',
        seductive: 'half-lidded gaze, flushed cheeks',
      },
      customEmotions: [{ key: 'pout_custom', labelKo: '뾰루퉁', tags: 'pouting cheeks' }],
      scenes: [
        {
          key: 'rainy_cafe',
          name: 'rainy_cafe',
          label: '비 오는 카페',
          prompt: 'cozy cafe interior, raindrops on glass window, warm coffee',
          enabled: true,
        },
      ],
    });

    assert.equal(exported.schemaVersion, 1);
    assert.ok(Array.isArray(exported.scenes) && exported.scenes.length === 1);
    assert.equal(exported.scenes[0].key, 'rainy_cafe');

    const parsed = parseAndNormalizeAssetStudioTemplate(JSON.stringify(exported), { showSensitive: true });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.template.scenes?.length, 1);

    const baseState = {
      appearance: 'orig appearance',
      outfit: 'orig outfit',
      negativePrompt: 'orig neg',
      seed: 100,
      seedLocked: true,
      moodPresetId: 'default',
      customMoodTags: 'orig mood',
      tagOverrides: {
        happy: 'orig happy',
        seductive: 'orig seductive',
      },
      customEmotions: [{ key: 'keep_me', labelKo: '유지', tags: 'keep tag' }],
      selectedKeys: ['neutral', 'seductive'],
      scenes: [
        {
          key: 'orig_scene',
          name: 'orig_scene',
          label: '기존 장면',
          prompt: 'original rooftop scene',
          enabled: true,
        },
      ],
    };

    // Scope = 'normal' must NOT touch extended expressions, moodVariation, or scenes
    const normalOnly = mergeAssetStudioTemplateIntoState(baseState, parsed.template, true, 'normal');
    assert.equal(normalOnly.tagOverrides.happy, 'gentle radiant smile, eyes curved');
    assert.equal(normalOnly.tagOverrides.seductive, 'orig seductive', 'normal scope must NOT overwrite extended expression');
    assert.equal(normalOnly.moodPresetId, 'default', 'normal scope must NOT overwrite moodPresetId');
    assert.deepEqual(normalOnly.scenes, baseState.scenes, 'normal scope must NOT overwrite scenes');

    // Scope = 'extended' must NOT touch normal expressions or scenes
    const extOnly = mergeAssetStudioTemplateIntoState(baseState, parsed.template, true, 'extended');
    assert.equal(extOnly.tagOverrides.seductive, 'half-lidded gaze, flushed cheeks');
    assert.equal(extOnly.moodPresetId, 'night_mood');
    assert.equal(extOnly.tagOverrides.happy, 'orig happy', 'extended scope must NOT overwrite normal expression');
    assert.deepEqual(extOnly.scenes, baseState.scenes, 'extended scope must NOT overwrite scenes');

    // Scope = 'scenes' must NOT touch normal or extended expressions
    const scenesOnly = mergeAssetStudioTemplateIntoState(baseState, parsed.template, true, 'scenes');
    assert.equal(scenesOnly.tagOverrides.happy, 'orig happy', 'scenes scope must NOT overwrite normal expression');
    assert.equal(scenesOnly.tagOverrides.seductive, 'orig seductive', 'scenes scope must NOT overwrite extended expression');
    assert.equal(scenesOnly.moodPresetId, 'default', 'scenes scope must NOT overwrite moodPresetId');
    assert.ok(scenesOnly.scenes?.some((s) => s.key === 'rainy_cafe'));

    // 3-way AI prompts strictly isolate scope instructions
    const normalPrompt = buildAssetStudioAiFillMessages({
      character: { name: '윤서연', description: '다정한 친구', personality: '따뜻함' },
      currentTemplate: exported,
      userRequest: '자연광 실사 톤으로',
      showSensitive: true,
      scope: 'normal',
    });
    assert.ok(normalPrompt.systemInstruction.includes('일반 표정'));
    assert.ok(normalPrompt.userPrompt.includes('자연광 실사 톤으로'));

    const extendedPrompt = buildAssetStudioAiFillMessages({
      character: { name: '윤서연', description: '다정한 친구', personality: '따뜻함' },
      currentTemplate: exported,
      userRequest: '로맨틱한 밤 분위기',
      showSensitive: true,
      scope: 'extended',
    });
    assert.ok(extendedPrompt.systemInstruction.includes('확장'));
    assert.ok(extendedPrompt.userPrompt.includes('로맨틱한 밤 분위기'));

    const scenePrompt = buildAssetStudioAiFillMessages({
      character: { name: '윤서연', description: '다정한 친구', personality: '따뜻함' },
      currentTemplate: exported,
      userRequest: '카페와 한강 야경 장면 추가',
      showSensitive: true,
      scope: 'scenes',
    });
    assert.ok(scenePrompt.systemInstruction.includes('장면 에셋'));
    assert.ok(scenePrompt.userPrompt.includes('카페와 한강 야경 장면 추가'));
  });

  it('5. Enforces Voice Settings unification and Model Hub voice model category + 2-step delete modals', () => {
    const voiceSimpleSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'settings', 'VoiceSimpleSettingsView.tsx'),
      'utf8'
    );
    assert.ok(voiceSimpleSrc.includes('보이스 스튜디오 열기'));
    assert.ok(!voiceSimpleSrc.includes('autoPlayAssistantReplies'), 'VoiceSimpleSettingsView must not overwrite voice settings');

    const voiceStudioSrc = readFileSync(
      path.join(workspaceRoot, 'rona-mod-voice-studio', 'src', 'App.tsx'),
      'utf8'
    );
    assert.ok(voiceStudioSrc.includes('minStreamCharsBeforeTts'), 'Voice Studio must manage minStreamCharsBeforeTts');
    assert.ok(voiceStudioSrc.includes('deleteVoiceModelTarget'), 'Voice Studio must have 2-step delete confirmation for voice models');
    assert.ok(
      !/autoPlayAssistantReplies:\s*true/.test(
        voiceStudioSrc.slice(
          Math.max(0, voiceStudioSrc.indexOf('handleAssignVoice')),
          Math.max(0, voiceStudioSrc.indexOf('handleAssignVoice')) + 1600
        )
      ),
      'Assigning a character voice must NOT force global autoPlayAssistantReplies ON'
    );

    const modelHubManageSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'ModelHubManageTab.tsx'),
      'utf8'
    );
    assert.ok(modelHubManageSrc.includes("id: 'voice'"));
    assert.ok(modelHubManageSrc.includes('음성 모델'));
    assert.ok(modelHubManageSrc.includes('target.voiceModel'));
    assert.ok(modelHubManageSrc.includes('deleteTarget'));

    const modModelHubSrc = readFileSync(
      path.join(workspaceRoot, 'rona-mod-model-hub', 'src', 'App.tsx'),
      'utf8'
    );
    assert.ok(modModelHubSrc.includes("'voice'"));
    assert.ok(modModelHubSrc.includes('음성 모델'));
    assert.ok(modModelHubSrc.includes('deleteModalTarget'));
    assert.ok(modModelHubSrc.includes('deleteVoiceModel'));
  });
});
