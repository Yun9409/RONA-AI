import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  normalizeEllipsisForTts,
  normalizeKoreanTextForLocalTts,
} from '../src/utils/koreanSpeechNormalizer.ts';
import {
  KOREAN_NATURAL_PROSE_GUIDELINE,
  KOREAN_SUMMARY_PROSE_GUIDELINE,
} from '../src/utils/koreanProseGuidelines.ts';
import { splitTextWithProsodyPauses } from '../src/utils/voiceEmotionProsody.ts';
import { runOnDeviceZonosCloneSegments } from '../src/utils/unifiedVoiceRouter.ts';
import { buildCopilotSystemPrompt } from '../src/utils/workshopCopilot.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => readFileSync(path.join(repoRoot, rel), 'utf8');

describe('Patch v1.0.378 UI Alignment, Overflow, TTS Ellipsis, AssetStudio Gallery & im-not-ai Guard', () => {
  it('1. Unifies 44px vertical centering on chat composers and global .kora-input', () => {
    const perfSrc = readSrc('src/components/ChatPerfPrimitives.tsx');
    assert.ok(
      perfSrc.includes('py-[12px] text-sm leading-[20px]') ||
        perfSrc.includes('pt-[13px] pb-[11px] text-sm leading-[20px]')
    );
    assert.ok(perfSrc.includes('kora-btn-primary h-11 w-11 rounded-full'));
    assert.equal(perfSrc.includes('h-10 w-10 rounded-full'), false);

    const chatSrc = readSrc('src/components/ChatWorkspace.tsx');
    assert.equal(
      (chatSrc.match(/className="h-11 w-11 rounded-full bg-rose-500/g) || []).length >= 2,
      true,
      'ChatWorkspace stop buttons must both be h-11 w-11'
    );

    const groupSrc = readSrc('src/components/GroupChatView.tsx');
    assert.ok(groupSrc.includes('kora-btn-glass h-11 w-11 rounded-full'));
    assert.ok(groupSrc.includes('className="h-11 w-11 rounded-full bg-rose-500'));

    const copilotSrc = readSrc('src/components/WorkshopCopilotTab.tsx');
    assert.ok(copilotSrc.includes('rows={1}'));
    assert.ok(copilotSrc.includes('min-h-[44px] max-h-32 rounded-2xl px-3.5 py-[11px] text-sm leading-[20px]'));
    assert.ok(copilotSrc.includes('kora-btn-primary h-11 w-11 rounded-full'));

    const cssSrc = readSrc('src/index.css');
    assert.ok(cssSrc.includes('min-height: 44px;'));
    assert.ok(cssSrc.includes('padding-top: 11px;'));
    assert.ok(cssSrc.includes('padding-bottom: 11px;'));
    assert.ok(cssSrc.includes('line-height: 20px;'));
  });

  it('2. Widens desktop containers and prevents button text overflow in CharacterWorkshopView & AssetStudioView', () => {
    const workshopSrc = readSrc('src/components/CharacterWorkshopView.tsx');
    assert.equal(workshopSrc.includes('shrink-0 sm:w-32'), false, 'Narrow sm:w-32 profile column must be widened');
    assert.ok(workshopSrc.includes('sm:w-52 md:w-56 min-w-0'));
    assert.ok(workshopSrc.includes('max-w-6xl xl:max-w-[1320px]'));
    assert.ok(workshopSrc.includes('<span className="truncate">RONA 갤러리에서 선택</span>'));
    assert.ok(workshopSrc.includes('<span className="truncate">기기 파일</span>'));
    assert.ok(workshopSrc.includes('<span className="truncate">제거</span>'));
    assert.ok(workshopSrc.includes('w-full min-w-0 overflow-hidden min-h-[42px]'));

    const assetSrc = readSrc('src/components/AssetStudioView.tsx');
    assert.ok(assetSrc.includes('h-[54px] max-w-6xl xl:max-w-[1320px] mx-auto'));
    assert.ok(assetSrc.includes('max-w-6xl xl:max-w-[1320px] mx-auto space-y-4'));
    assert.equal(assetSrc.includes('max-w-4xl mx-auto'), false);
  });

  it('3. Normalizes ellipsis before TTS and prevents unnecessary single-chunk splits on ellipsis', async () => {
    assert.equal(normalizeEllipsisForTts('잠깐만... 정말이야?'), '잠깐만, 정말이야?');
    assert.equal(normalizeEllipsisForTts('저기…… 있잖아.. 사실은...'), '저기, 있잖아, 사실은.');
    assert.equal(normalizeEllipsisForTts('설마…! 진짜야...?'), '설마! 진짜야?');
    assert.equal(normalizeEllipsisForTts('...그래, 미안해...'), '그래, 미안해.');
    assert.equal(normalizeEllipsisForTts('확률은 3.5퍼센트... 맞지?'), '확률은 3.5퍼센트, 맞지?');

    const normalized = normalizeKoreanTextForLocalTts('잠깐만... 3.5% 할인인데... 정말 살 거야...?');
    assert.equal(/\.\.|…/.test(normalized), false, `ellipsis leaked: ${normalized}`);
    assert.ok(normalized.includes('잠깐만, 삼 점 오 퍼센트 할인인데, 정말 살 거야?'));

    const singleSeg = splitTextWithProsodyPauses('잠깐만... 정말이야? — 아니, 믿기지가 않네...', {
      pauseScale: 1.0,
      splitOnPunctShift: false,
      splitOnEllipsis: false,
      skipSplitWithinChars: 160,
    });
    assert.equal(singleSeg.length, 1);
    assert.equal(singleSeg[0].pauseAfterMs, 0);

    const calls = [];
    await runOnDeviceZonosCloneSegments({
      speakable: '잠깐만... 오늘 날씨가 정말 좋네…… 같이 걸을까...?',
      pauseScale: 1.0,
      voiceId: 'voice-test',
      referenceWavBase64: 'UklGRg==',
      speed: 1.0,
      generation: 1,
      isCancelled: () => false,
      bridge: {
        synthesizeZonosClone: async (opts) => {
          calls.push(opts.text);
          return { ok: true, cancelled: false };
        },
      },
    });
    assert.equal(calls.length, 1, 'Short utterance with ellipses must stay in a single ZONOS chunk');
    assert.equal(/\.\.|…/.test(calls[0]), false, `ellipsis reached Android ZONOS bridge: ${calls[0]}`);
    assert.equal(calls[0], '잠깐만, 오늘 날씨가 정말 좋네, 같이 걸을까?');
  });

  it('4. Connects saveToGalleryOnGenerate toggle to AssetStudio scene generation and notices', () => {
    const assetSrc = readSrc('src/components/AssetStudioView.tsx');
    const sceneFnStart = assetSrc.indexOf('const runLanaSingleScene = useCallback(');
    const sceneFnEnd = assetSrc.indexOf('const handleGenerateSingleScene =', sceneFnStart);
    assert.ok(sceneFnStart > 0 && sceneFnEnd > sceneFnStart);
    const sceneFnBody = assetSrc.slice(sceneFnStart, sceneFnEnd);

    assert.ok(sceneFnBody.includes('if (saveToGalleryOnGenerate)'));
    assert.ok(sceneFnBody.includes('saveGalleryImageToIdb(galleryItem, { force: true })'));
    assert.ok(sceneFnBody.includes("new CustomEvent('kora:gallery-updated'"));
    assert.ok(sceneFnBody.includes('saveToGalleryOnGenerate,\n      seedLocked,'));

    assert.ok(
      assetSrc.includes('${scene.label} 장면 에셋을 생성해 캐릭터 전용 에셋과 갤러리에 함께 저장했습니다.')
    );
    assert.ok(
      assetSrc.includes('${selectedChar.name}의 장면 에셋 ${doneCount}장을 캐릭터 전용 에셋과 갤러리에 함께 저장했습니다.')
    );
    assert.ok(assetSrc.includes('표정과 장면 에셋을 생성할 때 통합 갤러리에도 함께 보관합니다.'));
  });

  it('5. Enforces im-not-ai natural Korean prose guard and preserves character voice in AI prompts', () => {
    const guardSrc = readSrc('tests/ui-design-guard.test.mjs');
    assert.ok(guardSrc.includes('AI_PROSE_RULES'));
    assert.ok(guardSrc.includes('6. AI 문체 · 번역투 · 과장 수식어'));
    assert.ok(guardSrc.includes('AI 문체=${results.aiProse.length}'));

    assert.ok(KOREAN_NATURAL_PROSE_GUIDELINE.includes('캐릭터 고유의 말투'));
    assert.ok(KOREAN_NATURAL_PROSE_GUIDELINE.includes('롤플레이 대사 개성은 절대 교정'));
    assert.ok(KOREAN_SUMMARY_PROSE_GUIDELINE.includes('원형 그대로 보존'));

    const copilotSys = buildCopilotSystemPrompt({
      mode: 'create',
      outputLanguage: '한국어',
      hasActiveProposal: false,
    });
    assert.ok(copilotSys.includes('[자연스러운 한국어 문체 지침]'));

    const desktopCardSrc = readSrc('src/components/DesktopSettingsCard.tsx');
    assert.equal(desktopCardSrc.includes('다른 프로세스에 의해 점유되어'), false);
    assert.ok(desktopCardSrc.includes('다른 프로세스가 사용 중이라'));

    const buildGradle = readSrc('android/app/build.gradle');
    const vcMatch = buildGradle.match(/versionCode\s+['"]?(\d+)['"]?|'4(\d\d)'/);
    assert.ok(vcMatch, 'versionCode must be present in android/app/build.gradle');
    const verMatch = buildGradle.match(/1\.0\.(\d+)/);
    assert.ok(verMatch && Number(verMatch[1]) >= 378, 'versionName must be >= 1.0.378');
  });
});
