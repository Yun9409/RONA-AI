import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  aggregateGalleryFacets,
  classifyAspectRatio,
  distributeItemsRowMajor,
  extractLoraNamesFromPrompt,
  matchesGalleryAttributeFilters,
  resolveGalleryColumnCount,
  resolveGalleryItemMeta,
  sortGalleryItems,
} from '../src/utils/galleryFilterSort.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(repoRoot, '..');

function makeItem(overrides) {
  return {
    id: overrides.id,
    dataUrl: '',
    mediaType: 'image',
    prompt: overrides.prompt ?? 'masterpiece, 1girl',
    negativePrompt: '',
    width: overrides.width ?? 832,
    height: overrides.height ?? 1216,
    steps: 24,
    cfgScale: 5.5,
    sampler: 'euler_a',
    seed: 12345,
    model: overrides.model ?? 'illustriousXL_v20.safetensors',
    loras: overrides.loras,
    backend: 'sd',
    source: 'webui',
    createdAt: overrides.createdAt ?? '2026-12-27T01:00:00Z',
  };
}

describe('갤러리 좌→우 행 우선 정렬 · 다중 필터 · 정렬 및 PC 보이스 스튜디오 검증', () => {
  it('1) distributeItemsRowMajor는 CSS 다단(1|5, 2|6)이 아닌 좌→우 행 우선(1|2, 3|4, 5|6)으로 분배한다', () => {
    const seq = [1, 2, 3, 4, 5, 6, 7, 8];

    // 2열: 첫 행 [1, 2], 둘째 행 [3, 4], 셋째 행 [5, 6], 넷째 행 [7, 8]
    const cols2 = distributeItemsRowMajor(seq, 2);
    assert.deepEqual(cols2, [
      [1, 3, 5, 7],
      [2, 4, 6, 8],
    ]);
    // 첫 번째 행이 좌→우로 [1, 2]임을 검증
    assert.deepEqual(
      cols2.map((c) => c[0]),
      [1, 2]
    );
    // 두 번째 행이 좌→우로 [3, 4]임을 검증
    assert.deepEqual(
      cols2.map((c) => c[1]),
      [3, 4]
    );

    // 4열: 첫 행 [1, 2, 3, 4], 둘째 행 [5, 6, 7, 8]
    const cols4 = distributeItemsRowMajor(seq, 4);
    assert.deepEqual(cols4, [
      [1, 5],
      [2, 6],
      [3, 7],
      [4, 8],
    ]);
    assert.deepEqual(
      cols4.map((c) => c[0]),
      [1, 2, 3, 4]
    );

    assert.equal(resolveGalleryColumnCount(390), 2);
    assert.equal(resolveGalleryColumnCount(680), 3);
    assert.equal(resolveGalleryColumnCount(820), 4);
    assert.equal(resolveGalleryColumnCount(1280), 5);
  });

  it('2) UnifiedGalleryView에서 CSS 다단(columns-*)이 완전히 제거되고 행 우선 그리드가 적용되었다', () => {
    const src = readFileSync(
      path.join(repoRoot, 'src', 'components', 'UnifiedGalleryView.tsx'),
      'utf8'
    );
    assert.equal(/\bcolumns-[2-6]\b/.test(src), false, 'CSS columns-* 다단 레이아웃이 남아 있으면 안 됩니다.');
    assert.ok(src.includes('distributeItemsRowMajor'));
    assert.ok(src.includes('data-testid="gallery-row-major-grid"'));
    assert.ok(src.includes('data-testid="gallery-checkpoint-select"'));
    assert.ok(src.includes('data-testid="gallery-sort-select"'));
    assert.ok(src.includes('data-testid="gallery-filter-reset-btn"'));
    assert.ok(src.includes('data-testid="gallery-active-filter-chips"'));
  });

  it('3) 체크포인트·LoRA(프롬프트 태그 + 저장 메타)·화면 비율 다중 필터와 집계가 정확히 동작한다', () => {
    const items = [
      makeItem({
        id: 'img-1',
        model: 'models/illustriousXL_v20.safetensors',
        prompt: '1girl, <lora:arona_style:0.8>, <lora:water_glow:0.6>',
        width: 832,
        height: 1216, // 2:3 세로
        createdAt: '2026-12-27T03:00:00Z',
      }),
      makeItem({
        id: 'img-2',
        model: 'flux1-dev-fp8.safetensors',
        loras: ['plana_style.safetensors'],
        width: 1024,
        height: 1024, // 1:1 정사각
        createdAt: '2026-12-27T01:00:00Z',
      }),
      makeItem({
        id: 'img-3',
        model: 'illustriousXL_v20.safetensors',
        loras: ['arona_style'],
        width: 1920,
        height: 1080, // 16:9 가로
        createdAt: '2026-12-27T02:00:00Z',
      }),
      makeItem({
        id: 'img-4',
        model: 'noobaiXL.ckpt',
        width: 768,
        height: 1344, // 9:16 세로
        createdAt: '2026-12-27T04:00:00Z',
      }),
    ];

    assert.deepEqual(extractLoraNamesFromPrompt(items[0].prompt), ['arona_style', 'water_glow']);
    assert.deepEqual(classifyAspectRatio(832, 1216), { orientation: 'portrait', standardRatio: '2:3' });
    assert.deepEqual(classifyAspectRatio(1024, 1024), { orientation: 'square', standardRatio: '1:1' });
    assert.deepEqual(classifyAspectRatio(1920, 1080), { orientation: 'landscape', standardRatio: '16:9' });
    assert.deepEqual(classifyAspectRatio(768, 1344), { orientation: 'portrait', standardRatio: '9:16' });

    const metaMap = new Map(items.map((it) => [it.id, resolveGalleryItemMeta(it)]));
    const facets = aggregateGalleryFacets(items, metaMap);

    assert.equal(facets.checkpoints[0].label, 'illustriousXL_v20');
    assert.equal(facets.checkpoints[0].count, 2);
    assert.equal(facets.loras.find((l) => l.value === 'arona_style')?.count, 2);
    assert.equal(facets.aspectCounts.portrait, 2);
    assert.equal(facets.aspectCounts.square, 1);
    assert.equal(facets.aspectCounts.landscape, 1);
    assert.equal(facets.aspectCounts['2:3'], 1);
    assert.equal(facets.aspectCounts['16:9'], 1);

    // 다중 조합: 체크포인트=illustriousXL_v20 + LoRA=arona_style + 비율=세로
    const matched = items.filter((it) =>
      matchesGalleryAttributeFilters(metaMap.get(it.id), {
        checkpoint: 'illustriousxl_v20',
        loras: ['arona_style'],
        loraMatchMode: 'any',
        aspect: 'portrait',
      })
    );
    assert.deepEqual(
      matched.map((m) => m.id),
      ['img-1']
    );

    // LoRA 모두 일치 (arona_style + water_glow) -> img-1만 일치
    const matchedAllLoras = items.filter((it) =>
      matchesGalleryAttributeFilters(metaMap.get(it.id), {
        checkpoint: '',
        loras: ['arona_style', 'water_glow'],
        loraMatchMode: 'all',
        aspect: 'all',
      })
    );
    assert.deepEqual(
      matchedAllLoras.map((m) => m.id),
      ['img-1']
    );

    // LoRA 하나 이상 (arona_style | plana_style) -> img-1, img-2, img-3
    const matchedAnyLoras = items.filter((it) =>
      matchesGalleryAttributeFilters(metaMap.get(it.id), {
        checkpoint: '',
        loras: ['arona_style', 'plana_style'],
        loraMatchMode: 'any',
        aspect: 'all',
      })
    );
    assert.deepEqual(
      matchedAnyLoras.map((m) => m.id),
      ['img-1', 'img-2', 'img-3']
    );
  });

  it('4) 정렬 5종(최신순·오래된순·모델명순·해상도 큰 순·즐겨찾기 우선)이 정확히 정렬된다', () => {
    const items = [
      makeItem({ id: 'a', model: 'z_model', width: 512, height: 512, createdAt: '2026-12-27T01:00:00Z' }),
      makeItem({ id: 'b', model: 'a_model', width: 1920, height: 1080, createdAt: '2026-12-27T03:00:00Z' }),
      makeItem({ id: 'c', model: 'm_model', width: 1024, height: 1024, createdAt: '2026-12-27T02:00:00Z' }),
    ];
    const metaMap = new Map(items.map((it) => [it.id, resolveGalleryItemMeta(it)]));
    const favorites = new Set(['a']);

    assert.deepEqual(
      sortGalleryItems(items, 'newest', metaMap, favorites).map((x) => x.id),
      ['b', 'c', 'a']
    );
    assert.deepEqual(
      sortGalleryItems(items, 'oldest', metaMap, favorites).map((x) => x.id),
      ['a', 'c', 'b']
    );
    assert.deepEqual(
      sortGalleryItems(items, 'model', metaMap, favorites).map((x) => x.id),
      ['b', 'c', 'a']
    );
    assert.deepEqual(
      sortGalleryItems(items, 'resolution', metaMap, favorites).map((x) => x.id),
      ['b', 'c', 'a']
    );
    assert.deepEqual(
      sortGalleryItems(items, 'favorite', metaMap, favorites).map((x) => x.id),
      ['a', 'b', 'c']
    );
  });

  it('5) PC 보이스 스튜디오 2컬럼 데스크톱 레이아웃·PC 음성 모델 관리 카드·세부 조정 및 금지 문구 미노출 검증', () => {
    const voiceAppPath = path.join(workspaceRoot, 'rona-mod-voice-studio', 'src', 'App.tsx');
    const voiceManifestPath = path.join(workspaceRoot, 'rona-mod-voice-studio', 'manifest.json');
    const galleryViewPath = path.join(repoRoot, 'src', 'components', 'UnifiedGalleryView.tsx');

    const voiceSrc = readFileSync(voiceAppPath, 'utf8');
    assert.ok(voiceSrc.includes('max-w-6xl'), '데스크톱 와이드 컨테이너가 적용되어야 합니다.');
    assert.ok(voiceSrc.includes('data-testid="voice-studio-desktop-grid"'));
    assert.ok(voiceSrc.includes('items-stretch'));
    assert.ok(voiceSrc.includes('data-testid="voice-studio-character-panel"'));
    assert.ok(voiceSrc.includes('data-testid="voice-studio-bank-panel"'));
    assert.ok(voiceSrc.includes('data-testid="voice-studio-pc-env-card"'));
    assert.ok(voiceSrc.includes('PC 음성 모델 관리'));
    assert.equal(voiceSrc.includes('필수 실행 엔진 자동 관리됨 · 목록 숨김'), false);
    assert.ok(voiceSrc.includes('data-testid="voice-studio-preview-panel"'));
    assert.ok(voiceSrc.includes('data-testid="voice-studio-waveform"'));
    assert.ok(voiceSrc.includes('data-testid="voice-studio-tuning-panel"'));
    assert.ok(voiceSrc.includes('data-testid="voice-studio-elevenlabs-panel"'));

    const forbiddenRe = /무료|0크레딧|본체|내장|분리 모듈|백·프론트|\bOTA\b|카트리지|슬롯|훅/;
    for (const filePath of [galleryViewPath, voiceAppPath, voiceManifestPath]) {
      const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
      for (const [idx, line] of lines.entries()) {
        const trimmed = line.trim();
        if (
          trimmed.startsWith('//') ||
          trimmed.startsWith('*') ||
          trimmed.startsWith('{/*') ||
          trimmed.startsWith('import ') ||
          trimmed.startsWith('"slot"')
        ) {
          continue;
        }
        assert.equal(
          forbiddenRe.test(trimmed),
          false,
          `${path.basename(filePath)}:${idx + 1} 에 금지 문구가 남아 있습니다: ${trimmed}`
        );
      }
    }
  });
});
