import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_HAEBIT_WORLDVIEW,
  DEFAULT_SEOYEON_CHARACTER,
  HAEBIT_WORLDVIEW_ID,
  INITIAL_CHARACTERS,
  SEOYEON_CHAR_ID,
  ensureDefaultWorldviewsPresent,
  getBundledDefaultCharMedia,
} from '../src/data/defaults.ts';
import { resolveExpressionImageForEmotion } from '../src/utils/emotionEngine.ts';
import {
  DEFAULT_CUSTOM_SKILLS,
  loadCustomSkills,
} from '../src/utils/agentHubStore.ts';
import {
  isUnmodifiedDefaultCharacter,
  isUnmodifiedDefaultSkill,
} from '../src/utils/ronaSyncClient.ts';
import {
  CHAT_COLOR_PRESETS,
  computeContrastRatio,
  resolveChatColorsForTheme,
} from '../src/utils/chatFormatting.ts';
import { buildOnDeviceDirectTtsSegments } from '../src/utils/voiceEmotionProsody.ts';
import { testPcServerConnection } from '../src/utils/pcServerClient.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(repoRoot, '..');

function installMockLocalStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      store.set(k, String(v));
    },
    removeItem: (k) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: (i) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  return store;
}

describe('Integrated Patch v1.0.369 Verification Suite', () => {
  it('1. Android 파일 선택창 accept 속성(application/octet-stream,*/*) 및 JS 확장자 차단 확인', () => {
    const presetView = fs.readFileSync(
      path.join(repoRoot, 'src/components/PresetManagerView.tsx'),
      'utf8'
    );
    assert.ok(
      presetView.includes('accept=".risup,.risupreset,.json,application/json,application/octet-stream,*/*"')
    );
    assert.ok(
      presetView.includes('accept=".risum,.json,application/json,application/octet-stream,*/*"')
    );
    assert.ok(presetView.includes('!/\\.(risup|risupreset|json)$/i.test(file.name)'));
    assert.ok(presetView.includes('!/\\.(risum|json)$/i.test(file.name)'));

    const ltmView = fs.readFileSync(
      path.join(repoRoot, 'src/components/LtmConstellationView.tsx'),
      'utf8'
    );
    const ltmMatches = ltmView.match(/application\/octet-stream,\*\/\*/g) || [];
    assert.ok(ltmMatches.length >= 2, 'LtmConstellationView의 두 파일 입력창 모두 octet-stream,*/*를 허용해야 함');
    assert.ok(ltmView.includes('!/\\.json$/i.test(file.name)'));

    const modPresetsPath = path.join(workspaceRoot, 'rona-mod-presets/src/App.tsx');
    if (fs.existsSync(modPresetsPath)) {
      const modPresets = fs.readFileSync(modPresetsPath, 'utf8');
      assert.ok(
        modPresets.includes('accept=".risup,.risupreset,.json,application/json,application/octet-stream,*/*"')
      );
      assert.ok(modPresets.includes('!/\\.(risup|risupreset|json)$/i.test(lower)'));
    }
  });

  it('2. RisuFullMiniApp.tsx에서 OTA 메타(hasOta && otaSha)가 번들 kora-risu-meta.json보다 우선 적용된다', () => {
    const risuSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/RisuFullMiniApp.tsx'),
      'utf8'
    );
    const otaReturnIdx = risuSrc.indexOf('if (hasOta && otaSha)');
    const bundleFetchIdx = risuSrc.indexOf('/risu/kora-risu-meta.json');
    assert.ok(otaReturnIdx > 0 && bundleFetchIdx > 0);
    assert.ok(
      otaReturnIdx < bundleFetchIdx,
      'hasOta && otaSha 분기가 /risu/kora-risu-meta.json fetch보다 먼저 실행되어야 함'
    );
  });

  it('3. pcServerClient 연결 확인이 네트워크 단절과 서버 응답 지연을 구분한다', async () => {
    const origFetch = globalThis.fetch;
    try {
      // Case A: /api/status timeout, but /api/ping succeeds => server connected & busy/delayed
      globalThis.fetch = async (url, init) => {
        const s = String(url);
        if (s.includes('/api/status')) {
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          });
        }
        if (s.includes('/api/ping')) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        throw new Error('unexpected');
      };
      const busyRes = await testPcServerConnection(
        {
          pcServerEnabled: true,
          pcServerBaseUrl: 'http://192.168.0.10:8787',
          pcServerAccessToken: '',
        },
        { statusTimeoutMs: 40, pingTimeoutMs: 200 }
      );
      assert.equal(busyRes.ok, false);
      assert.ok(
        busyRes.message.includes('상태 응답이 지연'),
        `서버 지연 안내가 필요함: ${busyRes.message}`
      );

      // Case B: /api/status timeout AND /api/ping timeout => timeout/firewall guidance
      globalThis.fetch = async (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      const timeoutRes = await testPcServerConnection(
        {
          pcServerEnabled: true,
          pcServerBaseUrl: 'http://192.168.0.10:8787',
          pcServerAccessToken: '',
        },
        { statusTimeoutMs: 40, pingTimeoutMs: 40 }
      );
      assert.equal(timeoutRes.ok, false);
      assert.ok(
        timeoutRes.message.includes('응답 시간이 초과'),
        `응답 시간 초과 안내가 필요함: ${timeoutRes.message}`
      );

      // Case C: immediate network failure => network disconnect message
      globalThis.fetch = async () => {
        throw new TypeError('Failed to fetch');
      };
      const offlineRes = await testPcServerConnection({
        pcServerEnabled: true,
        pcServerBaseUrl: 'http://192.168.0.10:8787',
        pcServerAccessToken: '',
      });
      assert.equal(offlineRes.ok, false);
      assert.ok(
        offlineRes.message.includes('네트워크 단절') || offlineRes.message.includes('연결할 수 없습니다'),
        `네트워크 단절 안내가 필요함: ${offlineRes.message}`
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('4. rona-mod-lana loadStudioAll은 Promise.allSettled와 생성 중 상태 보존 문구를 사용한다', () => {
    const lanaPath = path.join(workspaceRoot, 'rona-mod-lana/src/App.tsx');
    if (!fs.existsSync(lanaPath)) return;
    const lanaSrc = fs.readFileSync(lanaPath, 'utf8');
    assert.ok(lanaSrc.includes('Promise.allSettled'));
    assert.ok(lanaSrc.includes("progress?.phase?.trim() || '이미지 생성 준비 중'"));
    assert.ok(lanaSrc.includes('generate-server-busy-status'));
  });

  it('6. 모바일 온디바이스 TTS는 한도 내 말줄임표에서 강제 분할하지 않고 긴 문장은 최소 청크로 묶는다', () => {
    const shortWithEllipsis = '잠깐만... 정말이야? 그럼... 같이 걸어갈래?';
    const zonosSegs = buildOnDeviceDirectTtsSegments(shortWithEllipsis, { maxChunkChars: 160 });
    assert.equal(zonosSegs.length, 1);
    assert.equal(zonosSegs[0].text, shortWithEllipsis);
    assert.equal(zonosSegs[0].pauseAfterMs, 0);

    const sherpaSegs = buildOnDeviceDirectTtsSegments(shortWithEllipsis, { maxChunkChars: 200 });
    assert.equal(sherpaSegs.length, 1);
    assert.equal(sherpaSegs[0].text, shortWithEllipsis);

    const longText = `${'오늘 바닷바람이 꽤 선선하네... 물결 다방에서 복숭아 아이스티 한 잔 마시면서 이야기할까? '.repeat(4)}`;
    const packed = buildOnDeviceDirectTtsSegments(longText, { maxChunkChars: 160 });
    assert.ok(packed.length >= 2);
    for (const seg of packed) {
      assert.ok(seg.text.length <= 160, `청크 길이 초과: ${seg.text.length}`);
    }
  });

  it('7. index.css 볼드 시스템 폰트 선언 및 모든 채팅 프리셋의 boldColor 시인성·대비 검증', () => {
    const css = fs.readFileSync(path.join(repoRoot, 'src/index.css'), 'utf8');
    assert.ok(css.includes('/_kora_system_font_bold'));
    assert.ok(css.includes('font-weight: 600 900'));
    assert.ok(css.includes('font-synthesis: weight style'));

    for (const preset of CHAT_COLOR_PRESETS) {
      for (const isLight of [false, true]) {
        const pal = isLight ? preset.lightColors : preset.darkColors;
        assert.notEqual(pal.boldColor.toUpperCase(), (pal.plainColor || '').toUpperCase());
        assert.notEqual(pal.boldColor.toUpperCase(), pal.doubleQuoteColor.toUpperCase());
        assert.notEqual(pal.boldColor.toUpperCase(), pal.singleQuoteColor.toUpperCase());
        assert.notEqual(pal.boldColor.toUpperCase(), pal.asteriskColor.toUpperCase());
        // Must not be plain white/near-black default
        assert.notEqual(pal.boldColor.toUpperCase(), '#F8FAFC');
        assert.notEqual(pal.boldColor.toUpperCase(), '#FFFFFF');
        assert.notEqual(pal.boldColor.toUpperCase(), '#0F172A');
        assert.notEqual(pal.boldColor.toUpperCase(), '#020617');
        for (const isUser of [false, true]) {
          for (const isNovel of [false, true]) {
            const resolved = resolveChatColorsForTheme(
              { enabled: true, presetId: preset.id, ...preset.darkColors, applyToUserMessages: true },
              isLight,
              isUser,
              isNovel
            );
            const cr = computeContrastRatio(resolved.boldColor, resolved.bgHex);
            assert.ok(
              cr >= 4.5,
              `${preset.id} (light=${isLight}, user=${isUser}, novel=${isNovel}) bold ${resolved.boldColor} on ${resolved.bgHex} CR=${cr.toFixed(2)}`
            );
          }
        }
      }
    }
  });

  it('8. 신규 소꿉친구 기본 캐릭터(윤서연) · 해빛동 세계관 · 로어북 · 감정/상황 에셋 정합성 검증', () => {
    assert.equal(INITIAL_CHARACTERS[0].id, 'char-aria-01');
    const seoyeon = INITIAL_CHARACTERS.find((c) => c.id === SEOYEON_CHAR_ID);
    assert.ok(seoyeon, 'INITIAL_CHARACTERS에 윤서연(char-seoyeon-01)이 포함되어야 함');
    assert.equal(seoyeon.worldviewId, HAEBIT_WORLDVIEW_ID);
    assert.ok(seoyeon.alternateGreetings.length >= 2);
    assert.ok(seoyeon.lorebook.length >= 8);
    assert.ok(DEFAULT_HAEBIT_WORLDVIEW.lorebook.length >= 8);

    // Ensure non-cliché character (no AI assistant phrases)
    assert.ok(!/AI\s*비서|시스템\s*안내자/.test(seoyeon.description));
    assert.ok(!/AI\s*비서|시스템\s*안내자/.test(seoyeon.firstMessage));

    // Emotion expressions (>= 8) and Situation assets (>= 6), all files physically present
    const exprEntries = Object.entries(seoyeon.expressionImages || {});
    assert.ok(exprEntries.length >= 8, `감정 에셋은 최소 8종 이상이어야 함 (현재 ${exprEntries.length})`);
    assert.ok(seoyeon.assets.length >= 6, `상황 에셋은 최소 6종 이상이어야 함 (현재 ${seoyeon.assets.length})`);

    const checkPublicFile = (relUrl) => {
      assert.ok(relUrl.startsWith('/assets/defaults/char-seoyeon/'));
      const abs = path.join(repoRoot, 'public', relUrl.replace(/^\//, ''));
      assert.ok(fs.existsSync(abs), `에셋 파일 누락: ${abs}`);
      assert.ok(fs.statSync(abs).size > 4096, `에셋 파일 비정상 크기: ${abs}`);
    };

    checkPublicFile(seoyeon.avatar);
    for (const [emoKey, entry] of exprEntries) {
      checkPublicFile(entry.dataUrl);
      const resolved = resolveExpressionImageForEmotion(seoyeon, emoKey);
      assert.equal(resolved.isExpressionAsset, true);
      assert.equal(resolved.matchedKey, emoKey);
      assert.equal(resolved.src, entry.dataUrl);
    }
    for (const asset of seoyeon.assets) {
      checkPublicFile(asset.dataUrl);
    }

    // Bundled media fallback & worldview seeding
    const bundled = getBundledDefaultCharMedia(SEOYEON_CHAR_ID);
    assert.ok(bundled && bundled.assets.length >= 6 && Object.keys(bundled.expressionImages).length >= 8);
    const mergedWorldviews = ensureDefaultWorldviewsPresent([]);
    assert.ok(mergedWorldviews.some((w) => w.id === HAEBIT_WORLDVIEW_ID));
    const tombstonedWorldviews = ensureDefaultWorldviewsPresent([], (id) => id === HAEBIT_WORLDVIEW_ID);
    assert.equal(tombstonedWorldviews.length, 0);

    // Sync default isolation
    assert.equal(isUnmodifiedDefaultCharacter(DEFAULT_SEOYEON_CHARACTER), true);
    assert.equal(
      isUnmodifiedDefaultCharacter({
        ...DEFAULT_SEOYEON_CHARACTER,
        name: '서연 (수정됨)',
        updatedAt: new Date().toISOString(),
      }),
      false
    );
  });

  it('9. 기본 스킬 카드 14종 이상, 1970 기준시각 유지, 미수정 동기화 제외 및 기존 저장소 자동 병합 검증', () => {
    assert.ok(DEFAULT_CUSTOM_SKILLS.length >= 14, `기본 스킬은 14종 이상이어야 함 (현재 ${DEFAULT_CUSTOM_SKILLS.length})`);
    const ids = new Set();
    for (const sk of DEFAULT_CUSTOM_SKILLS) {
      assert.ok(!ids.has(sk.id), `중복 스킬 ID: ${sk.id}`);
      ids.add(sk.id);
      assert.equal(sk.updatedAt, '1970-01-01T00:00:00.000Z');
      assert.ok(sk.name.trim().length > 0);
      assert.ok((sk.category || '').trim().length > 0);
      assert.ok(sk.description.trim().length > 0);
      assert.ok(sk.instructions.trim().length > 0);
      assert.equal(isUnmodifiedDefaultSkill(sk), true);
    }

    const store = installMockLocalStorage();
    // Simulate legacy user who only had 2 default skills saved
    store.set('kora_custom_skills_v1', JSON.stringify(DEFAULT_CUSTOM_SKILLS.slice(0, 2)));
    const loaded = loadCustomSkills();
    assert.equal(loaded.length, DEFAULT_CUSTOM_SKILLS.length);

    // Respect tombstone if user deleted one default skill
    store.set(
      'rona_sync_tombstones_v1',
      JSON.stringify({ 'presets:skill:skill-tts-speech-polish': { deleted: true, deletedAt: Date.now() } })
    );
    const loadedAfterDelete = loadCustomSkills();
    assert.equal(loadedAfterDelete.some((s) => s.id === 'skill-tts-speech-polish'), false);
    assert.equal(loadedAfterDelete.length, DEFAULT_CUSTOM_SKILLS.length - 1);
  });
});
