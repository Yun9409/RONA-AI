import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  RECOMMENDED_VIDEO_MODELS,
  VIDEO_PIPELINE_TAGS,
  classifyNeodragonFile,
  detectInstalledVideoModelKeys,
  fetchHuggingFaceRepoFiles,
  inferVideoTaskBadges,
  parseModelHubLaunchParams,
  searchHuggingFaceVideoModelsPage,
} from '../src/utils/modelHubAndComfy.ts';

describe('모델허브 영상 모델 검색 · 파이프라인 태그 · 딥링크 전달', () => {
  it('단일 추천 카탈로그에 Neodragon(.tflite/BF16)과 Wan 2.2 · MiniMax-H3 공개 저장소가 포함된다', () => {
    const repoIds = RECOMMENDED_VIDEO_MODELS.map((m) => m.repoId);
    assert.deepEqual(repoIds, [
      'litert-community/Neo_Dragon',
      'Qualcomm-AI-Research/Neodragon',
      'QuantStack/Wan2.2-TI2V-5B-GGUF',
      'isfs/wan-2.2-5b-ti2v-gguf-stable-diffusion-cpp',
      'QuantStack/Wan2.2-I2V-A14B-GGUF',
      'MiniMaxAI/MiniMax-H3',
    ]);
    assert.deepEqual([...VIDEO_PIPELINE_TAGS], [
      'text-to-video',
      'image-to-video',
      'video-to-video',
    ]);
  });

  it('검색어 없이 영상 필터를 실행하면 text-to-video·image-to-video·video-to-video와 기본 Wan2.2 GGUF를 병합하고 배지·크기 메타데이터를 추출한다', async () => {
    const requestedUrls = [];
    const mockFetch = async (url) => {
      const s = String(url);
      requestedUrls.push(s);
      if (s.includes('pipeline_tag=text-to-video')) {
        return new Response(
          JSON.stringify([
            {
              id: 'QuantStack/Wan2.2-TI2V-5B-GGUF',
              downloads: 12000,
              likes: 450,
              pipeline_tag: 'text-to-video',
              tags: ['text-to-video', 'image-to-video', 'gguf'],
              lastModified: '2026-11-02T01:02:03Z',
              siblings: [
                { rfilename: 'Wan2.2-TI2V-5B-Q4_K_M.gguf', size: 3_900_000_000 },
                { rfilename: 'README.md', size: 2048 },
              ],
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (s.includes('pipeline_tag=image-to-video')) {
        return new Response(
          JSON.stringify([
            {
              id: 'QuantStack/Wan2.2-I2V-A14B-GGUF',
              downloads: 9500,
              likes: 310,
              pipeline_tag: 'image-to-video',
              tags: ['image-to-video', 'gguf'],
              lastModified: '2026-11-05T00:00:00Z',
              siblings: [
                { rfilename: 'Wan2.2-I2V-A14B-Q4_K_M.gguf', lfs: { size: 9_800_000_000 } },
              ],
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (s.includes('pipeline_tag=video-to-video')) {
        return new Response(
          JSON.stringify([
            {
              id: 'Lightricks/LTX-Video-V2V',
              downloads: 5400,
              likes: 180,
              pipeline_tag: 'video-to-video',
              tags: ['video-to-video'],
              lastModified: '2026-10-12T00:00:00Z',
              siblings: [{ rfilename: 'ltx-v2v.safetensors', size: 4_200_000_000 }],
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify([
          {
            id: 'QuantStack/Wan2.2-TI2V-5B-GGUF',
            downloads: 12000,
            likes: 450,
            pipeline_tag: 'text-to-video',
            tags: ['gguf'],
            lastModified: '2026-11-02T01:02:03Z',
          },
          {
            id: 'isfs/wan-2.2-5b-ti2v-gguf-stable-diffusion-cpp',
            downloads: 6100,
            likes: 210,
            tags: ['gguf'],
            lastModified: '2026-11-10T00:00:00Z',
            siblings: [{ rfilename: 'wan2.2-5b-ti2v-q4_0.gguf', size: 3_700_000_000 }],
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    const page = await searchHuggingFaceVideoModelsPage({
      query: '',
      limit: 20,
      sort: 'downloads',
      fetcher: mockFetch,
    });

    assert.ok(requestedUrls.some((u) => u.includes('pipeline_tag=text-to-video')));
    assert.ok(requestedUrls.some((u) => u.includes('pipeline_tag=image-to-video')));
    assert.ok(requestedUrls.some((u) => u.includes('pipeline_tag=video-to-video')));
    assert.equal(page.items.length, 4);
    assert.equal(page.items[0].repoId, 'QuantStack/Wan2.2-TI2V-5B-GGUF');
    assert.deepEqual(page.items[0].videoTaskBadges, ['T2V', 'I2V']);
    assert.equal(page.items[0].hasGguf, true);
    assert.equal(page.items[0].fileCount, 1);
    assert.equal(page.items[0].approxSizeBytes, 3_900_000_000);

    const v2v = page.items.find((x) => x.repoId === 'Lightricks/LTX-Video-V2V');
    assert.ok(v2v);
    assert.deepEqual(v2v.videoTaskBadges, ['V2V']);
    assert.equal(v2v.hasGguf, false);
  });

  it('특정 검색어로 영상 필터를 조회할 때 pipeline_tag 없는 정확 매치 저장소를 유지하고 무관한 LLM은 제외한다', async () => {
    const mockFetch = async () =>
      new Response(
        JSON.stringify([
          {
            id: 'MiniMaxAI/MiniMax-H3',
            downloads: 4000,
            likes: 900,
            tags: ['video'],
            lastModified: '2026-12-01T00:00:00Z',
          },
          {
            id: 'someone/unrelated-chat-llm',
            downloads: 99999,
            likes: 10,
            pipeline_tag: 'text-generation',
            tags: ['gguf'],
            lastModified: '2026-12-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );

    const page = await searchHuggingFaceVideoModelsPage({
      query: 'MiniMax-H3',
      limit: 10,
      sort: 'downloads',
      fetcher: mockFetch,
    });

    assert.equal(page.items.length, 1);
    assert.equal(page.items[0].repoId, 'MiniMaxAI/MiniMax-H3');
    assert.deepEqual(page.items[0].videoTaskBadges, ['T2V', 'I2V']);
  });

  it('Lana의 모델허브에서 찾기 딥링크 파라미터(hfFilter, query, mode)가 누락 없이 전달된다', () => {
    const ctx = parseModelHubLaunchParams({
      tab: 'huggingface',
      mode: 'video',
      hfFilter: 'video',
      query: '  Wan2.2-TI2V-5B-GGUF  ',
    });
    assert.deepEqual(ctx, {
      tab: 'huggingface',
      mode: 'video',
      hfFilter: 'video',
      query: 'Wan2.2-TI2V-5B-GGUF',
    });

    const implicitVideoCtx = parseModelHubLaunchParams({
      tab: 'huggingface',
      mode: 'video',
      query: 'MiniMax-H3',
    });
    assert.equal(implicitVideoCtx.hfFilter, 'video');
    assert.equal(implicitVideoCtx.query, 'MiniMax-H3');
  });

  it('로컬·서버 설치 영상 모델 키 감지가 Wan 2.2 5B/14B·MiniMax-H3·Neodragon(.tflite)을 구분한다', async () => {
    assert.deepEqual(
      detectInstalledVideoModelKeys([
        'flux1-dev-Q4_K_S.gguf',
        'Wan2.2-TI2V-5B-Q4_K_M.gguf',
        'Wan2.2-I2V-A14B-Q4_K_M.gguf',
        'MiniMax-H3.safetensors',
        'dit_stage0_10x16_int4.tflite',
      ]).sort(),
      ['minimax_h3', 'neodragon', 'wan22_14b', 'wan22_5b']
    );
    assert.deepEqual(
      inferVideoTaskBadges({ repoId: 'QuantStack/Wan2.2-I2V-A14B-GGUF', tags: ['gguf'] }),
      ['I2V']
    );
    assert.deepEqual(
      inferVideoTaskBadges({ repoId: 'litert-community/Neo_Dragon', tags: ['litert', 'tflite'] }),
      ['T2V', 'I2V']
    );
    assert.equal(classifyNeodragonFile('dit_stage0_10x16_int4.tflite')?.sdCategory, 'checkpoints');
    assert.equal(classifyNeodragonFile('causal_video_vae_decoder.tflite')?.sdCategory, 'vae');
    assert.equal(classifyNeodragonFile('t5_spiece.model')?.sdCategory, 'encoders');
    assert.equal(classifyNeodragonFile('ssd_1b_unet_640x1024.tflite')?.isSsd1bFirstFrame, true);

    const mockTreeFetch = async () =>
      new Response(
        JSON.stringify([
          { type: 'file', path: 'dit_stage0_10x16_int4.tflite', size: 855_641_104 },
          { type: 'file', path: 'causal_video_vae_decoder.tflite', size: 39_720_268 },
          { type: 'file', path: 't5_spiece.model', size: 791_656 },
          { type: 'file', path: 'ssd_1b_unet_640x1024.tflite', size: 5_314_769_280 },
          { type: 'file', path: 'README.md', size: 5034 },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    const files = await fetchHuggingFaceRepoFiles('litert-community/Neo_Dragon', '', 'video', [], mockTreeFetch);
    assert.equal(files.length, 4);
    assert.equal(files[0].targetVault, 'sd_vault');
    assert.equal(files[3].path, 'ssd_1b_unet_640x1024.tflite');
  });
});
