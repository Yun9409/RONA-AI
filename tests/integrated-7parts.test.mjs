import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import {
  DEFAULT_CHAT_TEXT_COLORS,
  ensureReadableHexForTheme,
  getEffectivePaletteForMode,
  isStatusCodeBlock,
  parseMarkdownBlocks,
  resolveChatColorsForTheme,
  sanitizeLightweightStatusHtml,
} from '../src/utils/chatFormatting.ts';
import {
  normalizeTogglesWithCaptions,
  parseRisuCustomToggles,
} from '../src/utils/risupCodec.ts';
import {
  applyElevenLabsEmotionAudioTags,
  buildElevenLabsTtsPayloadV4,
  ELEVENLABS_STATIC_MODELS,
  fetchElevenLabsModels,
  getElevenLabsModelCapabilities,
  mapEmotionToElevenLabsAudioTag,
  normalizeElevenLabsModelIdV4,
} from '../src/utils/elevenLabsV4.ts';
import { redactSecretsInText } from '../src/utils/tokenVault.ts';
import { mergeSecretsEntriesNonEmptyLww } from '../src/utils/ronaSyncClient.ts';
import { resolveLlmProviderKey } from '../src/components/settings/InferenceEquipView.tsx';
import {
  compileActiveModulesBundle,
  exportRisuModuleJson,
  normalizeRisuModuleObject,
  resolveActiveRisuModules,
} from '../src/utils/risuModuleStore.ts';
import {
  evaluateRisuCbs,
  processRisuDisplayContent,
  wrapQuoteMarkupInHtml,
} from '../src/utils/risuRenderer.ts';
import {
  computeBulkDeleteMemoryTargets,
  DEFAULT_HYPA_PRESETS,
  exportHypaPresetJson,
  hasPresetMemoryMacro,
  importHypaPresetJson,
  selectHypaMemoryContextAsync,
} from '../src/utils/hypaMemoryEngine.ts';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

describe('7-Part Integrated Verification Suite', () => {
  it('Part 1: Dual palette light/dark bold defaults, independent editing & contrast guard', () => {
    const light = resolveChatColorsForTheme(DEFAULT_CHAT_TEXT_COLORS, true, false);
    const dark = resolveChatColorsForTheme(DEFAULT_CHAT_TEXT_COLORS, false, false);
    assert.equal(light.boldColor, '#BE185D');
    assert.equal(dark.boldColor, '#F9A8D4');

    // Legacy flat white bold must NOT leak white text into light mode
    const legacyCfg = {
      enabled: true,
      presetId: 'custom',
      plainColor: '',
      asteriskColor: '#94A3B8',
      asteriskItalic: true,
      doubleQuoteColor: '#7DD3FC',
      singleQuoteColor: '#FCD34D',
      boldColor: '#F8FAFC',
      applyToUserMessages: true,
    };
    const migratedLight = getEffectivePaletteForMode(legacyCfg, 'light');
    assert.equal(migratedLight.boldColor, '#BE185D');

    // Low-contrast color auto-adjustment
    const adjustedOnLight = ensureReadableHexForTheme('#FFFFFF', '#F8FAFC', 4.5);
    assert.notEqual(adjustedOnLight.toUpperCase(), '#FFFFFF');

    // Editing light palette preserves dark palette cleanly
    const dualCustom = {
      ...DEFAULT_CHAT_TEXT_COLORS,
      presetId: 'custom',
      lightColors: { ...DEFAULT_CHAT_TEXT_COLORS.lightColors, boldColor: '#1E3A8A' },
      darkColors: { ...DEFAULT_CHAT_TEXT_COLORS.darkColors, boldColor: '#FDE047' },
    };
    assert.equal(resolveChatColorsForTheme(dualCustom, true).boldColor, '#1E3A8A');
    assert.equal(resolveChatColorsForTheme(dualCustom, false).boldColor, '#FDE047');
  });

  it('Part 1: Status windows (Markdown table, details/summary, status/hud/yaml code, HTML sanitizer, quote markup)', () => {
    const md = [
      '| 항목 | 값 |',
      '|---|---|',
      '| 체력 | 100 |',
      '',
      '<details><summary>상세 상태창</summary>',
      '호감도: 85',
      '</details>',
      '',
      '```status',
      '위치: 도서관',
      '시간: 21:00',
      '```',
      '',
      '```image-prompt',
      '1girl, blue hair, library',
      '```',
      '',
      '<div class="status-card" onclick="alert(1)"><script>evil()</script><style>@import "x"; .s { position: fixed; min-height: 100vh; color: skyblue; }</style><p>상태 정상</p></div>',
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    assert.ok(blocks.some((b) => b.kind === 'table' && b.headers[0] === '항목'));
    assert.ok(blocks.some((b) => b.kind === 'details' && b.summary === '상세 상태창'));
    assert.ok(blocks.some((b) => b.kind === 'code' && b.lang === 'status' && isStatusCodeBlock(b.lang, b.code)));
    assert.ok(blocks.some((b) => b.kind === 'code' && b.lang === 'image-prompt' && !isStatusCodeBlock(b.lang, b.code)));

    const sanitized = sanitizeLightweightStatusHtml(
      '<div onclick="alert(1)"><script>bad()</script><a href="javascript:alert(2)">x</a><p>OK</p></div>'
    );
    assert.equal(/<script|onclick|javascript:/i.test(sanitized.html), false);
    assert.ok(sanitized.html.includes('OK'));

    // Fenced HTML code block must NOT trigger rich Risu frame
    const codeOnlyRes = processRisuDisplayContent(
      '```html\n<div>sample</div>\n```',
      undefined,
      [],
      '사용자'
    );
    assert.equal(codeOnlyRes.hasRichUiOrAssets, false);

    // Quote markup wrapping for RisuMessageView
    const wrapped = wrapQuoteMarkupInHtml('<p>&quot;안녕하세요!&quot; &#39;반갑다&#39;</p>');
    assert.ok(wrapped.includes('class="kora-dq"'));
    assert.ok(wrapped.includes('class="kora-sq"'));
  });

  it('Part 2: Preset toggle creator caption attachment & standalone section captions', () => {
    const spec = [
      '=섹션 안내문=caption',
      'rich_desc=풍부한 묘사=boolean',
      '=감각적 묘사를 늘립니다.=caption',
      '=예: A = B 형식도 보존=caption',
      'tone=문체=select=기본,담백,화려',
      '=응답의 어조를 선택합니다.=caption',
      'note=메모=text=기본값',
      '=자유 메모 설명',
    ].join('\n');

    const { toggles } = parseRisuCustomToggles(spec, {}, 't');
    assert.equal(toggles[0].kind, 'caption');
    assert.equal(toggles[0].label, '섹션 안내문');

    const rich = toggles.find((t) => t.key === 'rich_desc');
    assert.ok(rich?.description?.includes('감각적 묘사를 늘립니다.'));
    assert.ok(rich?.description?.includes('A = B 형식도 보존'));

    const tone = toggles.find((t) => t.key === 'tone');
    assert.equal(tone?.description, '응답의 어조를 선택합니다.');

    const note = toggles.find((t) => t.key === 'note');
    assert.equal(note?.description, '자유 메모 설명');

    // Legacy detached caption normalization
    const legacy = normalizeTogglesWithCaptions([
      { id: '1', key: 'k1', label: '옵션', group: 'g', enabled: true, promptSnippet: '', kind: 'boolean' },
      { id: '2', key: '__cap', label: '기존 설명', group: 'g', enabled: true, promptSnippet: '기존 설명', kind: 'caption' },
    ]);
    assert.equal(legacy.length, 1);
    assert.equal(legacy[0].description, '기존 설명');
  });

  it('Part 3: ElevenLabs v4 / v4 Turbo lineup, API payload rules, emotion audio tags & /v1/models fetch', async () => {
    const ids = ELEVENLABS_STATIC_MODELS.map((m) => m.id);
    for (const reqId of [
      'eleven_v4',
      'eleven_v4_turbo',
      'eleven_v3',
      'eleven_v3_conversational',
      'eleven_flash_v2_5',
      'eleven_multilingual_v2',
    ]) {
      assert.ok(ids.includes(reqId), `Missing model ${reqId}`);
    }

    // Must NOT downgrade eleven_v4_turbo to eleven_turbo_v2_5
    assert.equal(normalizeElevenLabsModelIdV4('eleven_v4_turbo'), 'eleven_v4_turbo');
    assert.equal(normalizeElevenLabsModelIdV4('eleven_v4'), 'eleven_v4');
    assert.equal(getElevenLabsModelCapabilities('eleven_v4_turbo').supportsSpeed, false);
    assert.equal(getElevenLabsModelCapabilities('eleven_v4_turbo').supportsStyle, false);
    assert.equal(getElevenLabsModelCapabilities('eleven_v4_turbo').supportsAudioTags, true);

    const v4Payload = buildElevenLabsTtsPayloadV4({
      text: '[whispers] 조용히 말해 볼게.',
      modelId: 'eleven_v4_turbo',
      voiceSettings: { stability: 0.45, similarityBoost: 0.8, style: 0.9, speed: 1.2, useSpeakerBoost: true },
    });
    assert.equal(v4Payload.model_id, 'eleven_v4_turbo');
    assert.deepEqual(v4Payload.voice_settings, { stability: 0.45, similarity_boost: 0.8 });

    assert.equal(mapEmotionToElevenLabsAudioTag('shy', 0.8), '[whispers]');
    assert.equal(mapEmotionToElevenLabsAudioTag('intimate', 0.8), '[whispers]');
    assert.equal(mapEmotionToElevenLabsAudioTag('laugh', 0.8), '[laughs]');

    const taggedV4 = applyElevenLabsEmotionAudioTags('안녕!', { key: 'laugh', intensity: 0.9 }, { enabled: true, modelId: 'eleven_v4' });
    assert.equal(taggedV4, '[laughs] 안녕!');

    const strippedV2 = applyElevenLabsEmotionAudioTags('[laughs] 안녕!', { key: 'laugh', intensity: 0.9 }, { enabled: true, modelId: 'eleven_flash_v2_5' });
    assert.equal(strippedV2, '안녕!');

    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () =>
        new Response(
          JSON.stringify([
            { model_id: 'eleven_v4_custom_lab', name: 'Eleven v4 Custom', can_do_text_to_speech: true },
            { model_id: 'scribe_v1', name: 'STT Only', can_do_text_to_speech: false },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      const res = await fetchElevenLabsModels('el_test_key', { forceRefresh: true });
      assert.equal(res.ok, true);
      assert.ok(res.models.some((m) => m.id === 'eleven_v4_custom_lab'));
      assert.equal(res.models.some((m) => m.id === 'scribe_v1'), false);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('Part 4: Non-Empty LWW secret merge, provider keys & secret redaction', () => {
    const merged = mergeSecretsEntriesNonEmptyLww(
      {
        hfToken: { value: 'hf_valid_123456', updatedAt: 100 },
        elevenLabsApiKey: { value: 'el_old_key', updatedAt: 100 },
        civitaiToken: { value: 'civ_keep', updatedAt: 100 },
      },
      {
        hfToken: { value: '', updatedAt: 999 }, // empty without clearedAt MUST NOT overwrite
        elevenLabsApiKey: { value: 'el_new_key', updatedAt: 200 },
        civitaiToken: { value: '', updatedAt: 300, clearedAt: 300 }, // explicit clear wins
        'provider:anthropic': { value: 'sk-ant-9999', updatedAt: 150 },
      }
    );
    assert.equal(merged.hfToken.value, 'hf_valid_123456');
    assert.equal(merged.elevenLabsApiKey.value, 'el_new_key');
    assert.equal(merged.civitaiToken.value, '');
    assert.equal(merged['provider:anthropic'].value, 'sk-ant-9999');

    assert.equal(resolveLlmProviderKey('https://api.anthropic.com/v1'), 'anthropic');
    assert.equal(resolveLlmProviderKey('https://generativelanguage.googleapis.com/v1beta/openai'), 'gemini');

    const scrubbed = redactSecretsInText('Error with hf_secret_token_99999 failed', {
      hfToken: 'hf_secret_token_99999',
    });
    assert.equal(scrubbed.includes('hf_secret_token_99999'), false);
    assert.ok(scrubbed.includes('***'));
  });

  it('Part 5: RisuAI module import/export, activation precedence & CBS engine', () => {
    const mod = normalizeRisuModuleObject({
      type: 'risuModule',
      module: {
        name: '호감도 상태창 모듈',
        description: '상태창과 호감도 변수 테스트',
        lorebook: [{ key: '마법', comment: '마법 규칙', content: '마력은 제한적입니다.' }],
        regex: [{ comment: '태그 변환', in: 'foo', out: 'bar', type: 'editdisplay', flag: 'g' }],
        backgroundEmbedding: '<style>.hud{color:sky;}</style>',
        customModuleToggle: 'show_hud=HUD 표시=boolean\n=화면 상단에 HUD를 표시합니다.=caption',
      },
    });
    assert.equal(mod.toggles?.[0]?.description, '화면 상단에 HUD를 표시합니다.');
    const exported = JSON.parse(exportRisuModuleJson(mod));
    assert.equal(exported.type, 'risuModule');

    const activeGlobal = resolveActiveRisuModules([mod], undefined, undefined);
    assert.equal(activeGlobal.length, 1);

    const disabledByChar = resolveActiveRisuModules([mod], { disabledModuleIds: [mod.id] }, undefined);
    assert.equal(disabledByChar.length, 0);

    const reenabledBySession = resolveActiveRisuModules(
      [mod],
      { disabledModuleIds: [mod.id] },
      { enabledModuleIds: [mod.id] }
    );
    assert.equal(reenabledBySession.length, 1);

    const bundle = compileActiveModulesBundle(reenabledBySession);
    assert.equal(bundle.lorebook.length, 1);
    assert.equal(bundle.regexScripts.length, 1);
    assert.ok(bundle.backgroundHTML.includes('.hud'));

    const vars = { aff: '10' };
    const out = evaluateRisuCbs(
      '{{user}}/{{char}} {{setvar::mood::happy}}{{addvar::aff::5}}aff={{getvar::aff}} {{#if {{equal::{{getvar::mood}}::happy}}}}GOOD{{/if}} mod={{module_enabled::호감도 상태창 모듈}}',
      {
        charName: '아리아',
        userName: '윤',
        assets: [],
        vars,
        activeModuleNames: bundle.enabledModuleNames,
      }
    );
    assert.ok(out.includes('윤/아리아'));
    assert.ok(out.includes('aff=15'));
    assert.ok(out.includes('GOOD'));
    assert.ok(out.includes('mod=1'));
  });

  it('Part 6: HypaMemory hybrid selection, preset JSON I/O, {{hypamemory}} & multi-scope bulk delete', async () => {
    const sampleMemories = [
      {
        id: 'm-pin',
        scope: 'solo',
        sessionId: 's1',
        sessionName: '방1',
        primaryCharId: 'c1',
        turnRange: [1, 2],
        title: '핵심 약속',
        summary: '둘은 별빛 도서관에서 다시 만나기로 약속했다.',
        detail: '',
        keywords: ['별빛', '약속'],
        emotion: '신뢰',
        importance: 5,
        participants: [{ id: 'c1', name: '아리아', kind: 'char' }],
        interactions: [],
        sourceExcerpt: '',
        pinned: true,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'm-c1-old',
        scope: 'solo',
        sessionId: 's1',
        sessionName: '방1',
        primaryCharId: 'c1',
        turnRange: [3, 6],
        title: '홍차 취향',
        summary: '아리아는 얼그레이 홍차에 레몬을 넣는 것을 좋아한다.',
        detail: '',
        keywords: ['얼그레이', '홍차'],
        emotion: '기쁨',
        importance: 3,
        participants: [{ id: 'c1', name: '아리아', kind: 'char' }],
        interactions: [],
        sourceExcerpt: '',
        pinned: false,
        createdAt: '2026-12-02T00:00:00Z',
        updatedAt: '2026-12-02T00:00:00Z',
      },
      {
        id: 'm-g1',
        scope: 'group',
        sessionId: 'g1',
        sessionName: '그룹1',
        turnRange: [1, 4],
        title: '그룹 회의',
        summary: '모두 함께 축제 준비를 시작했다.',
        detail: '',
        keywords: ['축제'],
        emotion: '신남',
        importance: 3,
        participants: [{ id: 'c1', name: '아리아', kind: 'char' }],
        interactions: [],
        sourceExcerpt: '',
        pinned: false,
        createdAt: '2026-12-03T00:00:00Z',
        updatedAt: '2026-12-03T00:00:00Z',
      },
      {
        id: 'm-g2-pin',
        scope: 'group',
        sessionId: 'g2',
        sessionName: '그룹2',
        turnRange: [1, 4],
        title: '비밀 조약',
        summary: '그룹2의 중요한 비밀 조약이다.',
        detail: '',
        keywords: ['조약'],
        emotion: '진지',
        importance: 5,
        participants: [{ id: 'c2', name: '세라', kind: 'char' }],
        interactions: [],
        sourceExcerpt: '',
        pinned: true,
        createdAt: '2026-12-04T00:00:00Z',
        updatedAt: '2026-12-04T00:00:00Z',
      },
    ];

    const lexicalPreset = { ...DEFAULT_HYPA_PRESETS[2] }; // lexical mode
    const selected = await selectHypaMemoryContextAsync({
      memories: sampleMemories,
      queryText: '얼그레이 홍차',
      scope: 'solo',
      characterId: 'c1',
      sessionId: 's1',
      ltmSettings: {
        enabled: true,
        autoSummarize: true,
        turnInterval: 6,
        maxInjectedMemories: 6,
        includeCharToCharInSolo: false,
        hypaEnabled: true,
        activeHypaPresetId: lexicalPreset.id,
        hypaPresets: [lexicalPreset],
      },
      engineSettings: DEFAULT_ENGINE_SETTINGS,
    });
    assert.ok(selected.pinnedCount >= 1);
    assert.ok(selected.text.includes('핵심 약속'));
    assert.ok(selected.text.includes('얼그레이'));

    assert.equal(hasPresetMemoryMacro([{ content: '기억: {{hypamemory}}', enabled: true }]), true);
    const cbsMem = evaluateRisuCbs('기억=[{{memory}}]', {
      charName: '아리아',
      userName: '윤',
      assets: [],
      vars: {},
      hypaMemoryText: selected.text,
    });
    assert.ok(cbsMem.includes('핵심 약속'));

    // Hypa preset JSON export/import
    const imported = importHypaPresetJson(exportHypaPresetJson(DEFAULT_HYPA_PRESETS[1]));
    assert.equal(imported.name, DEFAULT_HYPA_PRESETS[1].name);
    assert.equal(imported.injectionFormat, 'xml');

    // Multi-scope bulk delete
    const soloKeepPin = computeBulkDeleteMemoryTargets(
      sampleMemories,
      { c1: [{ id: 's1' }] },
      [{ id: 'g1' }, { id: 'g2' }],
      { scope: 'character', characterId: 'c1', preservePinned: true }
    );
    assert.deepEqual(soloKeepPin.deleteIds, ['m-c1-old']);
    assert.deepEqual(soloKeepPin.preservedPinnedIds, ['m-pin']);

    const groupSingle = computeBulkDeleteMemoryTargets(
      sampleMemories,
      {},
      [{ id: 'g1' }, { id: 'g2' }],
      { scope: 'group_single', groupId: 'g1', preservePinned: true }
    );
    assert.deepEqual(groupSingle.deleteIds, ['m-g1']);

    const groupAllDropPin = computeBulkDeleteMemoryTargets(
      sampleMemories,
      {},
      [{ id: 'g1' }, { id: 'g2' }],
      { scope: 'group_all', preservePinned: false }
    );
    assert.deepEqual(groupAllDropPin.deleteIds.sort(), ['m-g1', 'm-g2-pin']);

    const allKeepPin = computeBulkDeleteMemoryTargets(
      sampleMemories,
      { c1: [{ id: 's1' }] },
      [{ id: 'g1' }, { id: 'g2' }],
      { scope: 'all', preservePinned: true }
    );
    assert.deepEqual(allKeepPin.deleteIds.sort(), ['m-c1-old', 'm-g1']);
    assert.deepEqual(allKeepPin.preservedPinnedIds.sort(), ['m-g2-pin', 'm-pin']);
  });

  it('Part 7: Zero forbidden internal terms in newly added UI sections', () => {
    const forbidden = /무료|0크레딧|본체|내장|분리 모듈|\bOTA\b|카트리지|슬롯|훅/;
    const filesToCheck = [
      'src/components/PresetToggleControlList.tsx',
      'src/components/DataSyncSettingsCard.tsx',
      'src/components/ChatFormattedText.tsx',
      'src/components/settings/SettingsSubViews.tsx',
      'src/components/PresetManagerView.tsx',
      'src/components/CharacterConfigModal.tsx',
      'src/components/LtmConstellationView.tsx',
    ];
    for (const rel of filesToCheck) {
      const src = readFileSync(path.join(repoRoot, rel), 'utf8');
      const nonCommentLines = src
        .split(/\r?\n/)
        .filter((l) => !/^\s*(?:\/\/|\/\*|\*)/.test(l))
        .join('\n');
      assert.equal(
        forbidden.test(nonCommentLines),
        false,
        `Forbidden internal term detected in ${rel}`
      );
    }
    const voiceModPath = path.resolve(repoRoot, '..', 'rona-mod-voice-studio', 'src', 'App.tsx');
    const voiceModSrc = readFileSync(voiceModPath, 'utf8')
      .split(/\r?\n/)
      .filter((l) => !/^\s*(?:\/\/|\/\*|\*)/.test(l))
      .join('\n');
    assert.equal(
      forbidden.test(voiceModSrc),
      false,
      'Forbidden internal term detected in rona-mod-voice-studio/src/App.tsx'
    );
  });
});
