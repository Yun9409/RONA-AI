import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CHAT_COLOR_PRESETS,
  DEFAULT_CHAT_TEXT_COLORS,
  computeContrastRatio,
  ensureReadableHexForTheme,
  inferChatColorPresetId,
  resolveChatColorsForTheme,
  tokenizeChatText,
} from '../src/utils/chatFormatting.ts';
import { hasOpenTypeFvarTable } from '../src/utils/fontUtils.ts';
import { ensureMarkdownBoldInHtml } from '../src/utils/risuRenderer.ts';
import { resolveOfflineFallbackLlmSettings } from '../src/utils/pcServerClient.ts';
import {
  inferLegacyMessageIdTimestampMs,
  isSampleOrDefaultCharacter,
  readMessageEffectiveTs,
} from '../src/utils/ronaSyncClient.ts';
import {
  detectAndRecordRisuLocalChanges,
  RISU_LOCAL_MTIME_KEY,
} from '../src/utils/risuSyncStorage.ts';
import { DEFAULT_ENGINE_SETTINGS, GENERATED_ASSETS, INITIAL_CHARACTERS } from '../src/data/defaults.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

function makeSyntheticSfnt(tableTags) {
  const numTables = tableTags.length;
  const buf = new Uint8Array(12 + numTables * 16);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 0x00010000, false);
  view.setUint16(4, numTables, false);
  tableTags.forEach((tag, idx) => {
    const off = 12 + idx * 16;
    for (let k = 0; k < 4; k += 1) {
      buf[off + k] = tag.charCodeAt(k);
    }
  });
  return buf;
}

function makeSyntheticVariableSfnt(axes) {
  const tableTags = ['cmap', 'fvar', 'glyf', 'head'];
  const headerSize = 12 + tableTags.length * 16;
  const fvarLength = 16 + axes.length * 20;
  const buf = new Uint8Array(headerSize + fvarLength);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 0x00010000, false);
  view.setUint16(4, tableTags.length, false);
  tableTags.forEach((tag, idx) => {
    const off = 12 + idx * 16;
    for (let k = 0; k < 4; k += 1) {
      buf[off + k] = tag.charCodeAt(k);
    }
    if (tag === 'fvar') {
      view.setUint32(off + 8, headerSize, false);
      view.setUint32(off + 12, fvarLength, false);
    }
  });
  // fvar header
  view.setUint16(headerSize, 1, false);
  view.setUint16(headerSize + 2, 0, false);
  view.setUint16(headerSize + 4, 16, false);
  view.setUint16(headerSize + 6, 2, false);
  view.setUint16(headerSize + 8, axes.length, false);
  view.setUint16(headerSize + 10, 20, false);
  view.setUint16(headerSize + 12, 0, false);
  view.setUint16(headerSize + 14, 0, false);
  axes.forEach((ax, i) => {
    const rec = headerSize + 16 + i * 20;
    for (let k = 0; k < 4; k += 1) buf[rec + k] = ax.tag.charCodeAt(k);
    view.setInt32(rec + 4, Math.round(ax.min * 65536), false);
    view.setInt32(rec + 8, Math.round(ax.def * 65536), false);
    view.setInt32(rec + 12, Math.round(ax.max * 65536), false);
  });
  return buf;
}

function makeSyntheticWoff2(includeFvar) {
  const entries = includeFvar ? [0, 44] : [0, 10]; // tagIdx 44 = 'fvar'
  const buf = new Uint8Array(64);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 0x774f4632, false); // 'wOF2'
  view.setUint16(12, entries.length, false);
  let pos = 48;
  for (const tagIdx of entries) {
    buf[pos++] = tagIdx; // transformVer = 0
    buf[pos++] = tagIdx === 44 ? 36 : 16; // origLen < 128 in UIntBase128
  }
  return buf;
}

describe('채팅 색상 듀얼 테마 프리셋 및 WCAG AA 자동 보정', () => {
  it('4종 프리셋 모두 라이트·다크 및 어시스턴트·유저 말풍선에서 4.5:1 이상 대비를 만족한다', () => {
    assert.equal(CHAT_COLOR_PRESETS.length, 4);
    for (const preset of CHAT_COLOR_PRESETS) {
      for (const isLight of [false, true]) {
        for (const isUser of [false, true]) {
          const resolved = resolveChatColorsForTheme(
            {
              enabled: true,
              presetId: preset.id,
              ...preset.darkColors,
              applyToUserMessages: true,
            },
            isLight,
            isUser
          );
          const colorKeys = [
            resolved.plainColor,
            resolved.asteriskColor,
            resolved.doubleQuoteColor,
            resolved.singleQuoteColor,
            resolved.boldColor,
          ].filter(Boolean);
          for (const hex of colorKeys) {
            const cr = computeContrastRatio(hex, resolved.bgHex);
            assert.ok(
              cr >= 4.49,
              `${preset.id} (light=${isLight}, user=${isUser}) ${hex} on ${resolved.bgHex} CR=${cr.toFixed(2)}`
            );
          }
        }
      }
    }
  });

  it('커스텀 극단 색상(흰 배경 위 흰 글씨, 다크 배경 위 검은 글씨)을 4.5:1 이상으로 보정한다', () => {
    const fixedLight = ensureReadableHexForTheme('#F8FAFC', '#F8FAFC', 4.5);
    assert.ok(computeContrastRatio(fixedLight, '#F8FAFC') >= 4.5);

    const fixedDark = ensureReadableHexForTheme('#0F172A', '#161B26', 4.5);
    assert.ok(computeContrastRatio(fixedDark, '#161B26') >= 4.5);

    const legacyClassic = {
      enabled: true,
      plainColor: '',
      asteriskColor: '#8B95A7',
      asteriskItalic: true,
      doubleQuoteColor: '#7DD3FC',
      singleQuoteColor: '#FCD34D',
      boldColor: '#F8FAFC',
      applyToUserMessages: true,
    };
    assert.equal(inferChatColorPresetId(legacyClassic), 'risu_classic');
    const resolvedLight = resolveChatColorsForTheme(legacyClassic, true, false);
    assert.equal(resolvedLight.boldColor, '#BE185D');
    assert.ok(computeContrastRatio(resolvedLight.boldColor, '#F8FAFC') >= 4.5);
    assert.equal(DEFAULT_CHAT_TEXT_COLORS.presetId, 'risu_classic');
  });
});

describe('OpenType fvar 판별 및 채팅 마크다운 토큰화', () => {
  it('정적 폰트와 가변(fvar wght 축) 및 WOFF2 폰트를 정확히 구별한다', () => {
    const staticFont = makeSyntheticSfnt(['cmap', 'glyf', 'head', 'name']);
    const varWghtFont = makeSyntheticVariableSfnt([{ tag: 'wght', min: 100, def: 400, max: 900 }]);
    const wdthOnlyFont = makeSyntheticVariableSfnt([{ tag: 'wdth', min: 75, def: 100, max: 125 }]);
    const fixedWghtFont = makeSyntheticVariableSfnt([{ tag: 'wght', min: 400, def: 400, max: 400 }]);
    assert.equal(hasOpenTypeFvarTable(staticFont), false);
    assert.equal(hasOpenTypeFvarTable(varWghtFont), true);
    assert.equal(hasOpenTypeFvarTable(wdthOnlyFont), false);
    assert.equal(hasOpenTypeFvarTable(fixedWghtFont), false);
    assert.equal(hasOpenTypeFvarTable(makeSyntheticWoff2(true)), true);
    assert.equal(hasOpenTypeFvarTable(makeSyntheticWoff2(false)), false);
  });

  it('ensureMarkdownBoldInHtml 및 ChatFormattedText가 볼드·따옴표 중첩을 보존하고 code/pre를 보호한다', () => {
    assert.equal(
      ensureMarkdownBoldInHtml('**중요한 약속**과 **"대사"**'),
      '<strong>중요한 약속</strong>과 <strong>"대사"</strong>'
    );
    assert.equal(
      ensureMarkdownBoldInHtml('**<span class="x">"대사"</span>**'),
      '<strong><span class="x">"대사"</span></strong>'
    );
    assert.equal(
      ensureMarkdownBoldInHtml('**강조 *기울임***'),
      '<strong>강조 *기울임*</strong>'
    );
    assert.equal(
      ensureMarkdownBoldInHtml('<code>**literal**</code> <pre>**literal**</pre>'),
      '<code>**literal**</code> <pre>**literal**</pre>'
    );

    const chatFmtSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'ChatFormattedText.tsx'),
      'utf8'
    );
    assert.match(chatFmtSrc, /case 'doubleQuote':[\s\S]*insideBold[\s\S]*font-bold[\s\S]*fontWeight:\s*700/);
    assert.match(chatFmtSrc, /case 'singleQuote':[\s\S]*insideBold[\s\S]*font-bold/);
  });

  it('굵은 글씨, 기울임 중첩, 조사 인접, 따옴표 인접, 줄바꿈, 수식을 정확히 토큰화한다', () => {
    const tParticle = tokenizeChatText('*고개를 끄덕인다*며');
    assert.equal(tParticle[0].kind, 'asterisk');
    assert.equal(tParticle[0].text, '고개를 끄덕인다');
    assert.equal(tParticle[1].text, '며');

    const tNested1 = tokenizeChatText('**강조 속 *기울임***');
    assert.equal(tNested1.length, 1);
    assert.equal(tNested1[0].kind, 'bold');
    assert.equal(tNested1[0].children?.[1]?.kind, 'asterisk');
    assert.equal(tNested1[0].children?.[1]?.text, '기울임');

    const tNested2 = tokenizeChatText('*지문 속 **강조***');
    assert.equal(tNested2.length, 1);
    assert.equal(tNested2[0].kind, 'asterisk');
    assert.equal(tNested2[0].children?.[1]?.kind, 'bold');
    assert.equal(tNested2[0].children?.[1]?.text, '강조');

    const tMultiline = tokenizeChatText('*첫 줄 지문\n둘째 줄 지문*');
    assert.equal(tMultiline.length, 1);
    assert.equal(tMultiline[0].kind, 'asterisk');
    assert.equal(tMultiline[0].text, '첫 줄 지문\n둘째 줄 지문');

    const tMath = tokenizeChatText('3 * 4 = 12');
    assert.equal(tMath.length, 1);
    assert.equal(tMath[0].kind, 'plain');
    assert.equal(tMath[0].text, '3 * 4 = 12');
  });
});

describe('오프라인 LLM 폴백 · 레거시 타임스탬프 · 아바타 및 OPFS O(1) 스킵', () => {
  it('pcServerEnabled=false 전환 시 litert -> llama -> aicore 순으로 폴백하고 외부 API는 유지한다', () => {
    const base = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: false,
      pcServerLlmActive: true,
      pcServerBaseUrl: 'http://192.168.0.10:8787',
      activeLlmRuntime: 'api',
    };
    const liteModel = {
      id: 'm-litert',
      category: 'llm',
      format: 'LITERT',
      fileName: 'gemma.litertlm',
      filePath: '/vault/gemma.litertlm',
    };
    const ggufModel = {
      id: 'm-gguf',
      category: 'llm',
      format: 'GGUF',
      fileName: 'qwen.gguf',
      filePath: '/vault/qwen.gguf',
    };

    assert.deepEqual(resolveOfflineFallbackLlmSettings(base, [ggufModel, liteModel]), {
      pcServerLlmActive: false,
      activeLlmRuntime: 'litert_native',
      activeLocalModelId: 'm-litert',
    });
    assert.deepEqual(resolveOfflineFallbackLlmSettings(base, [ggufModel]), {
      pcServerLlmActive: false,
      activeLlmRuntime: 'llama_native',
      activeLocalModelId: 'm-gguf',
    });
    assert.deepEqual(resolveOfflineFallbackLlmSettings(base, []), {
      pcServerLlmActive: false,
      activeLlmRuntime: 'aicore',
    });

    const openRouterSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: false,
      pcServerLlmActive: false,
      pcServerBaseUrl: 'http://192.168.0.10:8787',
      llmBaseUrl: 'https://openrouter.ai/api/v1',
      activeLlmRuntime: 'api',
    };
    assert.deepEqual(resolveOfflineFallbackLlmSettings(openRouterSettings, [liteModel]), {});
  });

  it('msg-<13자리> ID 타임스탬프 폴백과 샘플 아바타 WebP 에셋이 정상 동작한다', () => {
    assert.equal(inferLegacyMessageIdTimestampMs('msg-1735000000123-ab12'), 1735000000123);
    assert.equal(readMessageEffectiveTs({ id: 'msg-1735000000456' }), 1735000000456);
    assert.equal(isSampleOrDefaultCharacter('char-aria-01', '아리아'), true);
    assert.equal(isSampleOrDefaultCharacter('other', '아리아 (샘플 캐릭터)'), true);
    assert.equal(INITIAL_CHARACTERS[0].name, '아리아');
    assert.equal(GENERATED_ASSETS.charAria, '/icons/char-aria-avatar.webp');

    const avatarPath = path.join(repoRoot, 'public', 'icons', 'char-aria-avatar.webp');
    const st = statSync(avatarPath);
    assert.ok(st.size > 1000 && st.size <= 50000, `avatar size ${st.size} should be <= 50KB`);
    const magic = readFileSync(avatarPath).subarray(0, 12).toString('ascii');
    assert.ok(magic.startsWith('RIFF') && magic.includes('WEBP'));
  });

  it('risuSyncStorage는 OPFS statEntry (size, lastModified) 일치 시 readEntry를 건너뛴다', async () => {
    const store = new Map();
    const origLs = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(String(k), String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    };
    try {
      let readCalls = 0;
      const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
      const adapter = {
        async listKeys(s) {
          return s === 'main' ? ['database/database.bin'] : [];
        },
        async statEntry() {
          return { sizeBytes: bytes.byteLength, lastModified: 1735000123456 };
        },
        async readEntry() {
          readCalls += 1;
          return {
            bytes,
            valueType: 'binary',
            mimeType: 'application/octet-stream',
            lastModified: 1735000123456,
          };
        },
        async writeEntry() {},
        async deleteEntry() {},
      };

      const first = await detectAndRecordRisuLocalChanges({ adapter, now: 1735000123456 });
      assert.equal(first.changed, true);
      assert.equal(readCalls, 1);
      assert.ok(store.has(RISU_LOCAL_MTIME_KEY));

      const second = await detectAndRecordRisuLocalChanges({ adapter, now: 1735000199999 });
      assert.equal(second.changed, false);
      assert.equal(readCalls, 1, 'statEntry 일치 시 readEntry가 호출되지 않아야 함');
    } finally {
      globalThis.localStorage = origLs;
    }
  });
});
