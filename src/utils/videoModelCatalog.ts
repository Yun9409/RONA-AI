import type { RonaVideoRecommendedModel } from '../sdk/ronaSdkTypes';
import { getRecommendedBundleByKey } from './recommendedModelBundles';

export const VIDEO_PIPELINE_TAGS = [
  'text-to-video',
  'image-to-video',
  'video-to-video',
] as const;

export type VideoPipelineTag = (typeof VIDEO_PIPELINE_TAGS)[number];
export type VideoTaskBadge = 'T2V' | 'I2V' | 'V2V';

/**
 * 모델허브와 Lana가 단일 소스로 공유하는 추천 영상 모델 카탈로그.
 * 호스트 브릿지(videos.getCapabilities)를 통해 Lana 모듈에도 동일 목록이 전달됩니다.
 */
export const RECOMMENDED_VIDEO_MODELS: ReadonlyArray<RonaVideoRecommendedModel> = [
  {
    id: 'neodragon-litert-tflite',
    repoId: 'litert-community/Neo_Dragon',
    modelKey: 'neodragon',
    title: 'Neodragon (LiteRT 모바일)',
    searchQuery: 'litert-community/Neo_Dragon',
    taskBadge: 'T2V+I2V',
    pipelineTags: ['text-to-video', 'image-to-video'],
    envBadge: '폰 로컬 즉시 실행',
    envTier: 'mobile_local',
    isGguf: false,
    approxSizeLabel: '약 4.3GB(I2V) · T2V +8.5GB · .tflite',
    summary: '안드로이드 폰 로컬에서 512×320 영상을 바로 생성할 수 있는 공개 LiteRT(.tflite) 변환 세트입니다.',
    specCaution: 'LiteRT CPU 안전 실행으로 동작하며, 이미지→영상(I2V)은 12개 필수 파일(약 4.3GB), 텍스트→영상(T2V)은 SSD1B 4개 파일이 추가로 필요합니다.',
    directBundleDownloadable: true,
    defaultPreset: getRecommendedBundleByKey('neodragon')?.defaultPreset,
  },
  {
    id: 'neodragon-official-bf16',
    repoId: 'Qualcomm-AI-Research/Neodragon',
    modelKey: 'neodragon',
    title: 'Neodragon 공식 원본',
    searchQuery: 'Qualcomm-AI-Research/Neodragon',
    taskBadge: 'T2V+I2V',
    pipelineTags: ['text-to-video', 'image-to-video'],
    envBadge: '공식 원본 · BF16',
    envTier: 'pc_high_spec',
    isGguf: false,
    approxSizeLabel: '4.95B · BF16 원본 가중치',
    summary: 'Qualcomm AI Research가 공개한 Neodragon 공식 원본 모델(BF16)로, PC 추론이나 NPU/LiteRT 변환 기준입니다.',
    specCaution: '모바일 폰에서 바로 실행하려면 위의 litert-community/Neo_Dragon (.tflite) 세트를 내려받아 주세요.',
  },
  {
    id: 'wan22-ti2v-5b-gguf',
    repoId: 'QuantStack/Wan2.2-TI2V-5B-GGUF',
    modelKey: 'wan22_5b',
    title: 'Wan 2.2 TI2V 5B',
    searchQuery: 'Wan2.2-TI2V-5B-GGUF',
    taskBadge: 'T2V+I2V',
    pipelineTags: ['text-to-video', 'image-to-video'],
    envBadge: '폰 로컬 1순위',
    envTier: 'mobile_local',
    isGguf: true,
    approxSizeLabel: '약 3.5~6GB · GGUF',
    summary: '텍스트와 이미지 기반 영상 생성을 모두 지원하는 5B GGUF로 모바일 로컬 시작에 가장 적합합니다.',
    specCaution: 'Q4 양자화 기준 약 4GB 전후이며 VAE와 텍스트 인코더 용량이 추가로 필요합니다.',
    directBundleDownloadable: true,
    defaultPreset: getRecommendedBundleByKey('wan22_5b')?.defaultPreset,
  },
  {
    id: 'wan22-5b-sdcpp-gguf',
    repoId: 'isfs/wan-2.2-5b-ti2v-gguf-stable-diffusion-cpp',
    modelKey: 'wan22_5b',
    title: 'Wan 2.2 5B TI2V 호환판',
    searchQuery: 'wan-2.2-5b-ti2v-gguf-stable-diffusion-cpp',
    taskBadge: 'T2V+I2V',
    pipelineTags: ['text-to-video', 'image-to-video'],
    envBadge: '폰 로컬',
    envTier: 'mobile_local',
    isGguf: true,
    approxSizeLabel: '약 3.5~5.5GB · GGUF',
    summary: '로컬 확산 엔진 연동에 맞춰 정리된 Wan 2.2 5B TI2V GGUF 저장소입니다.',
    specCaution: '모바일 실행 시 여유 RAM 12GB 이상과 충분한 저장 공간을 권장합니다.',
    directBundleDownloadable: true,
    defaultPreset: getRecommendedBundleByKey('wan22_5b')?.defaultPreset,
  },
  {
    id: 'wan22-i2v-a14b-gguf',
    repoId: 'QuantStack/Wan2.2-I2V-A14B-GGUF',
    modelKey: 'wan22_14b',
    title: 'Wan 2.2 I2V A14B MoE',
    searchQuery: 'Wan2.2-I2V-A14B-GGUF',
    taskBadge: 'I2V',
    pipelineTags: ['image-to-video'],
    envBadge: 'PC 서버·고사양',
    envTier: 'pc_high_spec',
    isGguf: true,
    approxSizeLabel: '약 9~18GB+ · GGUF',
    summary: '고화질 이미지 기반 영상 생성용 14B MoE 모델입니다.',
    specCaution: '대용량 고사양 모델로 폰 단독 실행 시 메모리 부족 위험이 커 PC 서버나 스트리밍을 권장합니다.',
    directBundleDownloadable: true,
    defaultPreset: getRecommendedBundleByKey('wan22_14b')?.defaultPreset,
  },
  {
    id: 'minimax-h3',
    repoId: 'MiniMaxAI/MiniMax-H3',
    modelKey: 'minimax_h3',
    title: 'MiniMax-H3',
    searchQuery: 'MiniMax-H3',
    taskBadge: '영상+오디오',
    pipelineTags: ['text-to-video', 'image-to-video'],
    envBadge: 'PC 서버·고사양',
    envTier: 'pc_high_spec',
    isGguf: false,
    approxSizeLabel: '초대용량 · 32B 인코더 포함',
    summary: '영상과 오디오를 함께 생성하는 통합 모델입니다.',
    specCaution: 'Qwen3-VL-32B 텍스트 인코더와 Visual·Audio VAE가 포함되어 모바일 로컬은 실험적이며 PC 서버나 외부 API 병행을 권장합니다.',
    directBundleDownloadable: false,
    defaultPreset: getRecommendedBundleByKey('minimax_h3')?.defaultPreset,
  },
];

const VIDEO_PIPELINE_SET = new Set<string>(VIDEO_PIPELINE_TAGS);
const VIDEO_REPO_REGEX =
  /(wan[-_. ]?2(\.2|\.1)?|minimax[-_. ]?h3|neo[-_. ]?dragon|ltx[-_. ]?video|hunyuan[-_. ]?video|cogvideo|mochi[-_. ]?1|skyreels|framepack|allegro|ti2v|i2v|t2v|v2v|text[-_ ]?to[-_ ]?video|image[-_ ]?to[-_ ]?video|video[-_ ]?to[-_ ]?video)/i;

export function isVideoModelRepo(repo: {
  repoId: string;
  tags?: string[];
  pipelineTag?: string;
}): boolean {
  const pipe = (repo.pipelineTag || '').trim().toLowerCase();
  if (VIDEO_PIPELINE_SET.has(pipe)) return true;
  const tags = (repo.tags || []).map((t) => t.toLowerCase());
  if (tags.some((t) => VIDEO_PIPELINE_SET.has(t))) return true;
  return VIDEO_REPO_REGEX.test(`${repo.repoId} ${tags.join(' ')}`);
}

export function inferVideoTaskBadges(repo: {
  repoId: string;
  tags?: string[];
  pipelineTag?: string;
}): VideoTaskBadge[] {
  const badges = new Set<VideoTaskBadge>();
  const pipe = (repo.pipelineTag || '').trim().toLowerCase();
  const normTags = (repo.tags || []).map((t) => t.toLowerCase());
  const text = `${repo.repoId} ${pipe} ${normTags.join(' ')}`.toLowerCase();

  if (pipe === 'text-to-video' || normTags.includes('text-to-video')) badges.add('T2V');
  if (pipe === 'image-to-video' || normTags.includes('image-to-video')) badges.add('I2V');
  if (pipe === 'video-to-video' || normTags.includes('video-to-video')) badges.add('V2V');

  if (/\bti2v\b|t2v.*i2v|i2v.*t2v/i.test(text)) {
    badges.add('T2V');
    badges.add('I2V');
  } else {
    if (/(^|[^a-z0-9])t2v([^a-z0-9]|$)/i.test(text)) badges.add('T2V');
    if (/(^|[^a-z0-9])i2v([^a-z0-9]|$)/i.test(text)) badges.add('I2V');
    if (/(^|[^a-z0-9])v2v([^a-z0-9]|$)/i.test(text)) badges.add('V2V');
  }

  if (badges.size === 0 && (/minimax[-_. ]?h3/i.test(text) || /neo[-_. ]?dragon/i.test(text))) {
    badges.add('T2V');
    badges.add('I2V');
  }

  return Array.from(badges);
}

export function hasGgufHint(repo: {
  repoId: string;
  tags?: string[];
  hasGguf?: boolean;
}): boolean {
  if (typeof repo.hasGguf === 'boolean') return repo.hasGguf;
  const lowerId = (repo.repoId || '').toLowerCase();
  if (lowerId.includes('gguf')) return true;
  return (repo.tags || []).some((t) => t.toLowerCase() === 'gguf');
}

export function detectInstalledVideoModelKeys(candidates: string[]): string[] {
  const found = new Set<string>();
  for (const raw of candidates) {
    const text = (raw || '').toLowerCase();
    if (!text) continue;
    if (
      /neo[-_. ]?dragon/i.test(text) ||
      /dit_stage[0-2]_(10x16|20x32|40x64)_int4\.tflite/i.test(text) ||
      /causal_video_vae_decoder\.tflite/i.test(text)
    ) {
      found.add('neodragon');
    }
    if (/minimax[-_. ]?h3/i.test(text)) {
      found.add('minimax_h3');
    }
    if (/wan[-_. ]?2(\.2)?/i.test(text)) {
      if (/(a14b|14b)/i.test(text)) {
        found.add('wan22_14b');
      } else if (/(5b|ti2v)/i.test(text)) {
        found.add('wan22_5b');
      } else {
        found.add('wan22_5b');
      }
    }
  }
  return Array.from(found);
}
