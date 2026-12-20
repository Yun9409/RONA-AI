import type { HubDownloadItem } from '@rona/core-image-hub';
import type { SdModelConfig } from '../types/studio';
import type { SdVaultFileEntry } from './nativeBridge';

export type RecommendedBundleDomain = 'video' | 'image';
export type BundleInstallState = 'installed' | 'partial' | 'not_installed';
export type BundleOptionalGroup = 't2v_first_frame' | 'high_noise';

export interface BundleAssetSpec {
  id: string;
  label: string;
  fileName: string;
  repoId: string;
  repoPath: string;
  downloadUrl: string;
  sizeBytes: number;
  sizeLabel: string;
  sdCategory: 'checkpoints' | 'vae' | 'encoders';
  targetRole: 'sd_dit' | 'sd_checkpoint' | 'sd_vae' | 'sd_encoder';
  required: boolean;
  optionalGroup?: BundleOptionalGroup;
  sharedGroup?: string;
  matchPatterns: ReadonlyArray<RegExp>;
  excludePatterns?: ReadonlyArray<RegExp>;
  preferredCategories?: ReadonlyArray<SdVaultFileEntry['category']>;
}

export interface RecommendedModelDefaultPreset {
  width: number;
  height: number;
  serverWidth?: number;
  serverHeight?: number;
  durationSec?: number;
  fps?: number;
  videoFrames?: number;
  steps: number;
  cfgScale: number;
  distilledCfg?: number;
  flowShift?: number;
  clipSkip?: number;
  sampler: string;
  scheduler: string;
  vaeTiling: boolean;
  vaeTileSize?: number;
  fixedResolution?: boolean;
  fixedSteps?: boolean;
  fixedCfg?: boolean;
  fixedFps?: boolean;
  recommendedInputMode?: 'i2v' | 't2v';
  summaryLabel: string;
}

export interface RecommendedModelBundleSpec {
  id: string;
  domain: RecommendedBundleDomain;
  modelKey: string;
  title: string;
  repoId: string;
  altRepoIds?: ReadonlyArray<string>;
  searchQuery: string;
  envTier: 'mobile_local' | 'pc_high_spec';
  approxSizeLabel: string;
  summary: string;
  baseArch: HubDownloadItem['baseArch'];
  assets: ReadonlyArray<BundleAssetSpec>;
  defaultPreset: RecommendedModelDefaultPreset;
  /** When true, missing required assets can be directly fetched via HuggingFace resolve URLs. */
  directBundleDownloadable: boolean;
}

export interface ResolvedBundleAssetMatch {
  asset: BundleAssetSpec;
  matchedPath: string;
  matchedName: string;
  reusedShared: boolean;
}

export interface EvaluatedBundleStatus {
  bundle: RecommendedModelBundleSpec;
  installState: BundleInstallState;
  ready: boolean;
  installedRequiredCount: number;
  totalRequiredCount: number;
  installedAssets: ResolvedBundleAssetMatch[];
  missingRequiredAssets: BundleAssetSpec[];
  missingOptionalAssets: BundleAssetSpec[];
  missingLabels: string[];
  i2vReady?: boolean;
  t2vReady?: boolean;
}

const NEO_BASE = 'https://huggingface.co/litert-community/Neo_Dragon/resolve/main';
const WAN5B_BASE = 'https://huggingface.co/QuantStack/Wan2.2-TI2V-5B-GGUF/resolve/main';
const WAN14B_BASE = 'https://huggingface.co/QuantStack/Wan2.2-I2V-A14B-GGUF/resolve/main';
const UMT5_BASE = 'https://huggingface.co/city96/umt5-xxl-encoder-gguf/resolve/main';
const ZIMG_BASE = 'https://huggingface.co/leejet/Z-Image-Turbo-GGUF/resolve/main';
const LUMINA_VAE_BASE = 'https://huggingface.co/Comfy-Org/Lumina_Image_2.0_Repackaged/resolve/main/split_files/vae';
const QWEN3_4B_BASE = 'https://huggingface.co/unsloth/Qwen3-4B-GGUF/resolve/main';
const FLUX_SCHNELL_BASE = 'https://huggingface.co/city96/FLUX.1-schnell-gguf/resolve/main';
const FLUX_TE_BASE = 'https://huggingface.co/comfyanonymous/flux_text_encoders/resolve/main';
const FLUX_T5_BASE = 'https://huggingface.co/city96/t5-v1_1-xxl-encoder-gguf/resolve/main';

const SHARED_UMT5_ASSET: BundleAssetSpec = {
  id: 'shared-umt5-xxl-q4km',
  label: 'UMT5-XXL 텍스트 인코더',
  fileName: 'umt5-xxl-encoder-Q4_K_M.gguf',
  repoId: 'city96/umt5-xxl-encoder-gguf',
  repoPath: 'umt5-xxl-encoder-Q4_K_M.gguf',
  downloadUrl: `${UMT5_BASE}/umt5-xxl-encoder-Q4_K_M.gguf`,
  sizeBytes: 3_655_145_312,
  sizeLabel: '3.40 GB',
  sdCategory: 'encoders',
  targetRole: 'sd_encoder',
  required: true,
  sharedGroup: 'umt5_xxl',
  matchPatterns: [/umt5/i],
  excludePatterns: [/^(?!.*umt5).*t5[-_. ]?(v1_1[-_. ]?)?xxl/i],
  preferredCategories: ['encoders'],
};

const SHARED_FLUX_AE_ASSET: BundleAssetSpec = {
  id: 'shared-flux-ae-vae',
  label: '공용 AE VAE',
  fileName: 'ae.safetensors',
  repoId: 'Comfy-Org/Lumina_Image_2.0_Repackaged',
  repoPath: 'split_files/vae/ae.safetensors',
  downloadUrl: `${LUMINA_VAE_BASE}/ae.safetensors`,
  sizeBytes: 335_304_388,
  sizeLabel: '320 MB',
  sdCategory: 'vae',
  targetRole: 'sd_vae',
  required: true,
  sharedGroup: 'flux_ae',
  matchPatterns: [/^ae\.(safetensors|sft)$/i, /flux.*ae\.(safetensors|sft)$/i],
  preferredCategories: ['vae', 'encoders'],
};

const SHARED_FLUX_CLIP_L_ASSET: BundleAssetSpec = {
  id: 'shared-flux-clip-l',
  label: 'CLIP-L 텍스트 인코더',
  fileName: 'clip_l.safetensors',
  repoId: 'comfyanonymous/flux_text_encoders',
  repoPath: 'clip_l.safetensors',
  downloadUrl: `${FLUX_TE_BASE}/clip_l.safetensors`,
  sizeBytes: 246_144_152,
  sizeLabel: '235 MB',
  sdCategory: 'encoders',
  targetRole: 'sd_encoder',
  required: true,
  sharedGroup: 'flux_clip_l',
  matchPatterns: [/^clip[-_.]?l.*\.(safetensors|gguf|sft)$/i],
  excludePatterns: [/\.tflite$/i, /ssd_1b/i],
  preferredCategories: ['encoders'],
};

const SHARED_FLUX_T5XXL_ASSET: BundleAssetSpec = {
  id: 'shared-flux-t5xxl-q4km',
  label: 'FLUX T5-XXL 인코더',
  fileName: 't5-v1_1-xxl-encoder-Q4_K_M.gguf',
  repoId: 'city96/t5-v1_1-xxl-encoder-gguf',
  repoPath: 't5-v1_1-xxl-encoder-Q4_K_M.gguf',
  downloadUrl: `${FLUX_T5_BASE}/t5-v1_1-xxl-encoder-Q4_K_M.gguf`,
  sizeBytes: 2_899_000_000,
  sizeLabel: '2.70 GB',
  sdCategory: 'encoders',
  targetRole: 'sd_encoder',
  required: true,
  sharedGroup: 'flux_t5xxl',
  matchPatterns: [/t5[-_. ]?(v1_1[-_. ]?)?xxl/i],
  excludePatterns: [/umt5/i],
  preferredCategories: ['encoders'],
};

const SHARED_QWEN3_4B_ASSET: BundleAssetSpec = {
  id: 'shared-qwen3-4b-encoder',
  label: 'Qwen3-4B 텍스트 인코더',
  fileName: 'Qwen3-4B-Q4_K_M.gguf',
  repoId: 'unsloth/Qwen3-4B-GGUF',
  repoPath: 'Qwen3-4B-Q4_K_M.gguf',
  downloadUrl: `${QWEN3_4B_BASE}/Qwen3-4B-Q4_K_M.gguf`,
  sizeBytes: 2_497_281_120,
  sizeLabel: '2.33 GB',
  sdCategory: 'encoders',
  targetRole: 'sd_encoder',
  required: true,
  sharedGroup: 'qwen3_4b_encoder',
  matchPatterns: [/qwen[-_.]?3[-_.]?4b.*\.(gguf|safetensors)$/i],
  preferredCategories: ['encoders', 'checkpoints'],
};

export const RECOMMENDED_VIDEO_BUNDLES: ReadonlyArray<RecommendedModelBundleSpec> = [
  {
    id: 'neodragon',
    domain: 'video',
    modelKey: 'neodragon',
    title: 'Neodragon (LiteRT 모바일)',
    repoId: 'litert-community/Neo_Dragon',
    altRepoIds: ['Qualcomm-AI-Research/Neodragon'],
    searchQuery: 'litert-community/Neo_Dragon',
    envTier: 'mobile_local',
    approxSizeLabel: '약 4.3GB (I2V 12개) · T2V +8.5GB',
    summary: '폰 로컬에서 512×320 영상을 바로 생성하는 공개 LiteRT 묶음입니다.',
    baseArch: 'SDXL',
    directBundleDownloadable: true,
    defaultPreset: {
      width: 512,
      height: 320,
      durationSec: 1,
      fps: 8,
      videoFrames: 9,
      steps: 3,
      cfgScale: 1.0,
      flowShift: 1.0,
      sampler: 'pyramid_flow',
      scheduler: 'discrete',
      vaeTiling: false,
      fixedResolution: true,
      fixedSteps: true,
      fixedCfg: true,
      recommendedInputMode: 'i2v',
      summaryLabel: '512×320 · 9프레임 · 8fps · 고정 3단계',
    },
    assets: [
      {
        id: 'neodragon-dit-stage0',
        label: 'DiT 1단계 (10×16)',
        fileName: 'dit_stage0_10x16_int4.tflite',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'dit_stage0_10x16_int4.tflite',
        downloadUrl: `${NEO_BASE}/dit_stage0_10x16_int4.tflite`,
        sizeBytes: 855_641_104,
        sizeLabel: '816 MB',
        sdCategory: 'checkpoints',
        targetRole: 'sd_dit',
        required: true,
        matchPatterns: [/^dit_stage0_10x16_int4\.tflite$/i, /dit_stage0.*\.tflite$/i],
        preferredCategories: ['checkpoints'],
      },
      {
        id: 'neodragon-dit-stage1',
        label: 'DiT 2단계 (20×32)',
        fileName: 'dit_stage1_20x32_int4.tflite',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'dit_stage1_20x32_int4.tflite',
        downloadUrl: `${NEO_BASE}/dit_stage1_20x32_int4.tflite`,
        sizeBytes: 856_659_680,
        sizeLabel: '817 MB',
        sdCategory: 'checkpoints',
        targetRole: 'sd_dit',
        required: true,
        matchPatterns: [/^dit_stage1_20x32_int4\.tflite$/i, /dit_stage1.*\.tflite$/i],
        preferredCategories: ['checkpoints'],
      },
      {
        id: 'neodragon-dit-stage2',
        label: 'DiT 3단계 (40×64)',
        fileName: 'dit_stage2_40x64_int4.tflite',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'dit_stage2_40x64_int4.tflite',
        downloadUrl: `${NEO_BASE}/dit_stage2_40x64_int4.tflite`,
        sizeBytes: 861_885_920,
        sizeLabel: '822 MB',
        sdCategory: 'checkpoints',
        targetRole: 'sd_dit',
        required: true,
        matchPatterns: [/^dit_stage2_40x64_int4\.tflite$/i, /dit_stage2.*\.tflite$/i],
        preferredCategories: ['checkpoints'],
      },
      {
        id: 'neodragon-dt5-encoder',
        label: 'DT5 텍스트 인코더',
        fileName: 'dt5_text_encoder.tflite',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'dt5_text_encoder.tflite',
        downloadUrl: `${NEO_BASE}/dt5_text_encoder.tflite`,
        sizeBytes: 518_898_176,
        sizeLabel: '495 MB',
        sdCategory: 'encoders',
        targetRole: 'sd_encoder',
        required: true,
        matchPatterns: [/^dt5_text_encoder\.tflite$/i, /dt5_text_encoder.*\.tflite$/i],
        preferredCategories: ['encoders', 'checkpoints'],
      },
      {
        id: 'neodragon-context-adapter',
        label: '컨텍스트 어댑터',
        fileName: 'context_adapter_dynamic_int8.tflite',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'context_adapter_dynamic_int8.tflite',
        downloadUrl: `${NEO_BASE}/context_adapter_dynamic_int8.tflite`,
        sizeBytes: 130_314_976,
        sizeLabel: '124 MB',
        sdCategory: 'encoders',
        targetRole: 'sd_encoder',
        required: true,
        matchPatterns: [/^context_adapter_dynamic_int8\.tflite$/i, /context_adapter.*\.tflite$/i],
        preferredCategories: ['encoders', 'checkpoints'],
      },
      {
        id: 'neodragon-clip-l',
        label: 'CLIP-L 인코더',
        fileName: 'clip_l_text_encoder.tflite',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'clip_l_text_encoder.tflite',
        downloadUrl: `${NEO_BASE}/clip_l_text_encoder.tflite`,
        sizeBytes: 494_994_068,
        sizeLabel: '472 MB',
        sdCategory: 'encoders',
        targetRole: 'sd_encoder',
        required: true,
        matchPatterns: [/^clip_l_text_encoder\.tflite$/i, /clip_l_text_encoder.*\.tflite$/i],
        excludePatterns: [/ssd_1b/i],
        preferredCategories: ['encoders', 'checkpoints'],
      },
      {
        id: 'neodragon-clip-g',
        label: 'CLIP-G 인코더',
        fileName: 'clip_g_text_encoder_int8.tflite',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'clip_g_text_encoder_int8.tflite',
        downloadUrl: `${NEO_BASE}/clip_g_text_encoder_int8.tflite`,
        sizeBytes: 702_166_032,
        sizeLabel: '670 MB',
        sdCategory: 'encoders',
        targetRole: 'sd_encoder',
        required: true,
        matchPatterns: [/^clip_g_text_encoder_int8\.tflite$/i, /clip_g_text_encoder.*\.tflite$/i],
        excludePatterns: [/ssd_1b/i],
        preferredCategories: ['encoders', 'checkpoints'],
      },
      {
        id: 'neodragon-vae-encoder',
        label: '비디오 VAE 인코더',
        fileName: 'causal_video_vae_encoder_320x512_conv2d.tflite',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'causal_video_vae_encoder_320x512_conv2d.tflite',
        downloadUrl: `${NEO_BASE}/causal_video_vae_encoder_320x512_conv2d.tflite`,
        sizeBytes: 149_878_588,
        sizeLabel: '143 MB',
        sdCategory: 'vae',
        targetRole: 'sd_vae',
        required: true,
        matchPatterns: [
          /^causal_video_vae_encoder_320x512_conv2d\.tflite$/i,
          /^causal_video_vae_encoder_320x512\.tflite$/i,
          /causal_video_vae_encoder.*\.tflite$/i,
        ],
        preferredCategories: ['vae', 'checkpoints'],
      },
      {
        id: 'neodragon-vae-decoder',
        label: '비디오 VAE 디코더',
        fileName: 'causal_video_vae_decoder.tflite',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'causal_video_vae_decoder.tflite',
        downloadUrl: `${NEO_BASE}/causal_video_vae_decoder.tflite`,
        sizeBytes: 39_720_268,
        sizeLabel: '38 MB',
        sdCategory: 'vae',
        targetRole: 'sd_vae',
        required: true,
        matchPatterns: [/^causal_video_vae_decoder\.tflite$/i, /causal_video_vae_decoder.*\.tflite$/i],
        preferredCategories: ['vae', 'checkpoints'],
      },
      {
        id: 'neodragon-clip-vocab',
        label: 'CLIP 어휘 파일',
        fileName: 'clip_vocab.json',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'clip_vocab.json',
        downloadUrl: `${NEO_BASE}/clip_vocab.json`,
        sizeBytes: 1_059_962,
        sizeLabel: '1.0 MB',
        sdCategory: 'encoders',
        targetRole: 'sd_encoder',
        required: true,
        sharedGroup: 'neodragon_clip_vocab',
        matchPatterns: [/^clip_vocab\.json$/i],
        preferredCategories: ['encoders', 'checkpoints'],
      },
      {
        id: 'neodragon-clip-merges',
        label: 'CLIP 병합 규칙',
        fileName: 'clip_merges.txt',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'clip_merges.txt',
        downloadUrl: `${NEO_BASE}/clip_merges.txt`,
        sizeBytes: 524_619,
        sizeLabel: '0.5 MB',
        sdCategory: 'encoders',
        targetRole: 'sd_encoder',
        required: true,
        sharedGroup: 'neodragon_clip_merges',
        matchPatterns: [/^clip_merges\.txt$/i],
        preferredCategories: ['encoders', 'checkpoints'],
      },
      {
        id: 'neodragon-t5-spiece',
        label: 'T5 토크나이저 모델',
        fileName: 't5_spiece.model',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 't5_spiece.model',
        downloadUrl: `${NEO_BASE}/t5_spiece.model`,
        sizeBytes: 791_656,
        sizeLabel: '0.8 MB',
        sdCategory: 'encoders',
        targetRole: 'sd_encoder',
        required: true,
        sharedGroup: 'neodragon_t5_spiece',
        matchPatterns: [/^t5_spiece\.model$/i],
        preferredCategories: ['encoders', 'checkpoints'],
      },
      // Optional T2V first-frame SSD1B bundle
      {
        id: 'neodragon-ssd1b-clip-l',
        label: 'T2V 첫 프레임 CLIP-L',
        fileName: 'ssd_1b_clip_l.tflite',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'ssd_1b_clip_l.tflite',
        downloadUrl: `${NEO_BASE}/ssd_1b_clip_l.tflite`,
        sizeBytes: 464_132_792,
        sizeLabel: '443 MB',
        sdCategory: 'encoders',
        targetRole: 'sd_encoder',
        required: false,
        optionalGroup: 't2v_first_frame',
        matchPatterns: [/^ssd_1b_clip_l\.tflite$/i],
        preferredCategories: ['encoders', 'checkpoints'],
      },
      {
        id: 'neodragon-ssd1b-clip-g',
        label: 'T2V 첫 프레임 CLIP-G',
        fileName: 'ssd_1b_clip_g.tflite',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'ssd_1b_clip_g.tflite',
        downloadUrl: `${NEO_BASE}/ssd_1b_clip_g.tflite`,
        sizeBytes: 2_779_194_992,
        sizeLabel: '2.59 GB',
        sdCategory: 'encoders',
        targetRole: 'sd_encoder',
        required: false,
        optionalGroup: 't2v_first_frame',
        matchPatterns: [/^ssd_1b_clip_g\.tflite$/i],
        preferredCategories: ['encoders', 'checkpoints'],
      },
      {
        id: 'neodragon-ssd1b-unet',
        label: 'T2V 첫 프레임 UNet',
        fileName: 'ssd_1b_unet_640x1024.tflite',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'ssd_1b_unet_640x1024.tflite',
        downloadUrl: `${NEO_BASE}/ssd_1b_unet_640x1024.tflite`,
        sizeBytes: 5_314_769_280,
        sizeLabel: '4.95 GB',
        sdCategory: 'checkpoints',
        targetRole: 'sd_dit',
        required: false,
        optionalGroup: 't2v_first_frame',
        matchPatterns: [/^ssd_1b_unet_640x1024\.tflite$/i],
        preferredCategories: ['checkpoints'],
      },
      {
        id: 'neodragon-ssd1b-vae',
        label: 'T2V 첫 프레임 VAE',
        fileName: 'ssd_1b_vae_decoder_640x1024.tflite',
        repoId: 'litert-community/Neo_Dragon',
        repoPath: 'ssd_1b_vae_decoder_640x1024.tflite',
        downloadUrl: `${NEO_BASE}/ssd_1b_vae_decoder_640x1024.tflite`,
        sizeBytes: 198_303_220,
        sizeLabel: '189 MB',
        sdCategory: 'vae',
        targetRole: 'sd_vae',
        required: false,
        optionalGroup: 't2v_first_frame',
        matchPatterns: [/^ssd_1b_vae_decoder_640x1024\.tflite$/i],
        preferredCategories: ['vae', 'checkpoints'],
      },
    ],
  },
  {
    id: 'wan22_5b',
    domain: 'video',
    modelKey: 'wan22_5b',
    title: 'Wan 2.2 TI2V 5B',
    repoId: 'QuantStack/Wan2.2-TI2V-5B-GGUF',
    altRepoIds: [
      'unsloth/Wan2.2-TI2V-5B-GGUF',
      'isfs/wan-2.2-5b-ti2v-gguf-stable-diffusion-cpp',
    ],
    searchQuery: 'Wan2.2-TI2V-5B-GGUF',
    envTier: 'mobile_local',
    approxSizeLabel: '약 8.0GB (본체+VAE+UMT5)',
    summary: '텍스트와 이미지 기반 영상 생성을 지원하는 5B GGUF 묶음입니다.',
    baseArch: 'SDXL',
    directBundleDownloadable: true,
    defaultPreset: {
      width: 512,
      height: 320,
      serverWidth: 832,
      serverHeight: 480,
      durationSec: 2,
      fps: 16,
      videoFrames: 17,
      steps: 16,
      cfgScale: 5.0,
      flowShift: 3.0,
      sampler: 'euler',
      scheduler: 'discrete',
      vaeTiling: true,
      vaeTileSize: 384,
      summaryLabel: '512×320 · 16fps · 16스텝 · CFG 5.0',
    },
    assets: [
      {
        id: 'wan22-5b-main',
        label: 'Wan 2.2 5B 본체 (Q4_K_M)',
        fileName: 'Wan2.2-TI2V-5B-Q4_K_M.gguf',
        repoId: 'QuantStack/Wan2.2-TI2V-5B-GGUF',
        repoPath: 'Wan2.2-TI2V-5B-Q4_K_M.gguf',
        downloadUrl: `${WAN5B_BASE}/Wan2.2-TI2V-5B-Q4_K_M.gguf`,
        sizeBytes: 3_433_116_000,
        sizeLabel: '3.20 GB',
        sdCategory: 'checkpoints',
        targetRole: 'sd_dit',
        required: true,
        matchPatterns: [/wan[-_. ]?2\.?2.*(5b|ti2v)/i, /(5b|ti2v).*wan[-_. ]?2\.?2/i],
        excludePatterns: [/vae|umt5|t5xxl|clip|audio/i],
        preferredCategories: ['checkpoints'],
      },
      {
        id: 'wan22-5b-vae',
        label: 'Wan 2.2 VAE',
        fileName: 'Wan2.2_VAE.safetensors',
        repoId: 'QuantStack/Wan2.2-TI2V-5B-GGUF',
        repoPath: 'VAE/Wan2.2_VAE.safetensors',
        downloadUrl: `${WAN5B_BASE}/VAE/Wan2.2_VAE.safetensors`,
        sizeBytes: 1_409_400_960,
        sizeLabel: '1.31 GB',
        sdCategory: 'vae',
        targetRole: 'sd_vae',
        required: true,
        sharedGroup: 'wan22_vae',
        matchPatterns: [/wan[-_. ]?2\.?2.*vae|vae.*wan[-_. ]?2\.?2/i, /taew|taehv/i],
        preferredCategories: ['vae'],
      },
      SHARED_UMT5_ASSET,
    ],
  },
  {
    id: 'wan22_14b',
    domain: 'video',
    modelKey: 'wan22_14b',
    title: 'Wan 2.2 I2V A14B MoE',
    repoId: 'QuantStack/Wan2.2-I2V-A14B-GGUF',
    searchQuery: 'Wan2.2-I2V-A14B-GGUF',
    envTier: 'pc_high_spec',
    approxSizeLabel: '약 12.6GB+ (LowNoise+VAE+UMT5)',
    summary: '고화질 이미지 기반 영상 생성용 14B MoE 묶음입니다. UMT5 인코더는 5B와 공유됩니다.',
    baseArch: 'SDXL',
    directBundleDownloadable: true,
    defaultPreset: {
      width: 640,
      height: 384,
      serverWidth: 832,
      serverHeight: 480,
      durationSec: 2,
      fps: 16,
      videoFrames: 17,
      steps: 20,
      cfgScale: 5.0,
      flowShift: 5.0,
      sampler: 'euler',
      scheduler: 'discrete',
      vaeTiling: true,
      vaeTileSize: 512,
      summaryLabel: '640×384 · 16fps · 20스텝 · CFG 5.0',
    },
    assets: [
      {
        id: 'wan22-14b-lownoise',
        label: 'Wan 2.2 14B LowNoise (Q4_K_M)',
        fileName: 'Wan2.2-I2V-A14B-LowNoise-Q4_K_M.gguf',
        repoId: 'QuantStack/Wan2.2-I2V-A14B-GGUF',
        repoPath: 'LowNoise/Wan2.2-I2V-A14B-LowNoise-Q4_K_M.gguf',
        downloadUrl: `${WAN14B_BASE}/LowNoise/Wan2.2-I2V-A14B-LowNoise-Q4_K_M.gguf`,
        sizeBytes: 9_651_728_896,
        sizeLabel: '8.99 GB',
        sdCategory: 'checkpoints',
        targetRole: 'sd_dit',
        required: true,
        matchPatterns: [/wan[-_. ]?2\.?2.*(a14b|14b)/i],
        excludePatterns: [/vae|umt5|t5xxl|clip|audio|high[-_. ]?noise/i],
        preferredCategories: ['checkpoints'],
      },
      {
        id: 'wan21-vae',
        label: 'Wan 2.1 VAE',
        fileName: 'Wan2.1_VAE.safetensors',
        repoId: 'QuantStack/Wan2.2-I2V-A14B-GGUF',
        repoPath: 'VAE/Wan2.1_VAE.safetensors',
        downloadUrl: `${WAN14B_BASE}/VAE/Wan2.1_VAE.safetensors`,
        sizeBytes: 253_815_318,
        sizeLabel: '242 MB',
        sdCategory: 'vae',
        targetRole: 'sd_vae',
        required: true,
        sharedGroup: 'wan21_vae',
        matchPatterns: [/wan[-_. ]?2\.?1.*vae|vae.*wan[-_. ]?2\.?1/i, /wan.*vae|vae.*wan/i, /taew|taehv/i],
        preferredCategories: ['vae'],
      },
      SHARED_UMT5_ASSET,
      {
        id: 'wan22-14b-highnoise',
        label: 'Wan 2.2 14B HighNoise (선택)',
        fileName: 'Wan2.2-I2V-A14B-HighNoise-Q4_K_M.gguf',
        repoId: 'QuantStack/Wan2.2-I2V-A14B-GGUF',
        repoPath: 'HighNoise/Wan2.2-I2V-A14B-HighNoise-Q4_K_M.gguf',
        downloadUrl: `${WAN14B_BASE}/HighNoise/Wan2.2-I2V-A14B-HighNoise-Q4_K_M.gguf`,
        sizeBytes: 9_651_728_896,
        sizeLabel: '8.99 GB',
        sdCategory: 'checkpoints',
        targetRole: 'sd_dit',
        required: false,
        optionalGroup: 'high_noise',
        matchPatterns: [/wan[-_. ]?2\.?2.*(a14b|14b).*high[-_. ]?noise/i],
        excludePatterns: [/vae|umt5|t5xxl|clip|audio/i],
        preferredCategories: ['checkpoints'],
      },
    ],
  },
  {
    id: 'minimax_h3',
    domain: 'video',
    modelKey: 'minimax_h3',
    title: 'MiniMax-H3',
    repoId: 'MiniMaxAI/MiniMax-H3',
    searchQuery: 'MiniMax-H3',
    envTier: 'pc_high_spec',
    approxSizeLabel: '초대용량 · PC 서버 권장',
    summary: '영상과 오디오를 함께 생성하는 통합 모델 묶음입니다.',
    baseArch: 'SDXL',
    directBundleDownloadable: false,
    defaultPreset: {
      width: 640,
      height: 384,
      serverWidth: 832,
      serverHeight: 480,
      durationSec: 2,
      fps: 24,
      videoFrames: 56,
      steps: 20,
      cfgScale: 1.0,
      flowShift: 12.0,
      sampler: 'euler',
      scheduler: 'discrete',
      vaeTiling: true,
      vaeTileSize: 512,
      fixedFps: true,
      fixedCfg: true,
      summaryLabel: '640×384 · 24fps · 56프레임 · 20스텝 · CFG 1.0',
    },
    assets: [
      {
        id: 'minimax-h3-dit',
        label: 'MiniMax-H3 본체 가중치',
        fileName: 'minimax_h3_fl2va-Q4_K_M.gguf',
        repoId: 'Comfy-Org/MiniMax-H3',
        repoPath: 'diffusion_models/minimax_h3_fl2va_pruned_fp8_scaled.safetensors',
        downloadUrl: 'https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/diffusion_models/minimax_h3_fl2va_pruned_fp8_scaled.safetensors',
        sizeBytes: 20_958_205_608,
        sizeLabel: '대용량(GGUF/FP8)',
        sdCategory: 'checkpoints',
        targetRole: 'sd_dit',
        required: true,
        matchPatterns: [/minimax[-_. ]?h3/i],
        excludePatterns: [/vae|qwen|audio|clipproj|connector|upscaler|lora/i],
        preferredCategories: ['checkpoints'],
      },
      {
        id: 'minimax-h3-vae',
        label: 'MiniMax-H3 Visual VAE',
        fileName: 'minimax_h3_video_vae_fp16.safetensors',
        repoId: 'Comfy-Org/MiniMax-H3',
        repoPath: 'vae/minimax_h3_video_vae_fp16.safetensors',
        downloadUrl: 'https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/vae/minimax_h3_video_vae_fp16.safetensors',
        sizeBytes: 1_500_000_000,
        sizeLabel: 'Visual VAE',
        sdCategory: 'vae',
        targetRole: 'sd_vae',
        required: true,
        matchPatterns: [/minimax.*(video|visual)[-_. ]?vae|minimax[-_. ]?h3.*vae|sol[-_. ]?h3[-_. ]?vae/i],
        excludePatterns: [/audio/i],
        preferredCategories: ['vae'],
      },
      {
        id: 'minimax-h3-qwen3-vl',
        label: 'Qwen3-VL 텍스트 인코더',
        fileName: 'qwen3vl_32b_minimax_h3-Q4_K_M.gguf',
        repoId: 'Comfy-Org/MiniMax-H3',
        repoPath: 'text_encoders/qwen3vl_32b_minimax_h3.safetensors',
        downloadUrl: 'https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/text_encoders/qwen3vl_32b_minimax_h3.safetensors',
        sizeBytes: 19_000_000_000,
        sizeLabel: 'Qwen3-VL / P-H3',
        sdCategory: 'encoders',
        targetRole: 'sd_encoder',
        required: true,
        matchPatterns: [/qwen3[-_. ]?vl|p[-_. ]?h3[-_. ]?image.*text[-_. ]?encoder|minimax.*(llm|text[-_. ]?encoder)/i],
        excludePatterns: [/connector|clipproj/i],
        preferredCategories: ['encoders', 'checkpoints'],
      },
      {
        id: 'minimax-h3-audio-vae',
        label: 'MiniMax-H3 Audio VAE (선택·사운드)',
        fileName: 'minimax_h3_audio_vae_fp32.safetensors',
        repoId: 'Comfy-Org/MiniMax-H3',
        repoPath: 'vae/minimax_h3_audio_vae_fp32.safetensors',
        downloadUrl: 'https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/vae/minimax_h3_audio_vae_fp32.safetensors',
        sizeBytes: 420_000_000,
        sizeLabel: 'Audio VAE',
        sdCategory: 'vae',
        targetRole: 'sd_vae',
        required: false,
        matchPatterns: [/minimax.*audio[-_. ]?vae|h3.*audio[-_. ]?vae/i],
        preferredCategories: ['vae'],
      },
    ],
  },
];

export const RECOMMENDED_IMAGE_BUNDLES: ReadonlyArray<RecommendedModelBundleSpec> = [
  {
    id: 'z_image_turbo',
    domain: 'image',
    modelKey: 'z_image_turbo',
    title: 'Z-Image Turbo (GGUF)',
    repoId: 'leejet/Z-Image-Turbo-GGUF',
    altRepoIds: ['jayn7/Z-Image-Turbo-GGUF'],
    searchQuery: 'Z-Image-Turbo-GGUF',
    envTier: 'mobile_local',
    approxSizeLabel: '약 6.2GB (본체+AE VAE+Qwen3-4B)',
    summary: '8스텝으로 빠르게 고화질 이미지를 생성하는 로컬 DiT 추천 묶음입니다.',
    baseArch: 'Flux',
    directBundleDownloadable: true,
    defaultPreset: {
      width: 768,
      height: 1024,
      steps: 8,
      cfgScale: 1.0,
      distilledCfg: 1.0,
      flowShift: 3.0,
      sampler: 'euler',
      scheduler: 'simple',
      vaeTiling: true,
      vaeTileSize: 512,
      summaryLabel: '768×1024 · 8스텝 · CFG 1.0 · Euler/Simple',
    },
    assets: [
      {
        id: 'z-image-turbo-main',
        label: 'Z-Image Turbo 본체 (Q4_K)',
        fileName: 'z_image_turbo-Q4_K.gguf',
        repoId: 'leejet/Z-Image-Turbo-GGUF',
        repoPath: 'z_image_turbo-Q4_K.gguf',
        downloadUrl: `${ZIMG_BASE}/z_image_turbo-Q4_K.gguf`,
        sizeBytes: 3_864_250_304,
        sizeLabel: '3.60 GB',
        sdCategory: 'checkpoints',
        targetRole: 'sd_dit',
        required: true,
        matchPatterns: [/z[-_.]?image[-_.]?turbo.*\.(gguf|safetensors)$/i],
        preferredCategories: ['checkpoints'],
      },
      SHARED_FLUX_AE_ASSET,
      SHARED_QWEN3_4B_ASSET,
    ],
  },
  {
    id: 'flux_schnell',
    domain: 'image',
    modelKey: 'flux_schnell',
    title: 'FLUX.1 Schnell (GGUF)',
    repoId: 'city96/FLUX.1-schnell-gguf',
    searchQuery: 'FLUX.1-schnell-gguf',
    envTier: 'mobile_local',
    approxSizeLabel: '약 9.5GB (본체+AE VAE+CLIP-L+T5-XXL)',
    summary: '4스텝으로 빠르게 동작하며 AE VAE는 Z-Image Turbo와 자동 공유됩니다.',
    baseArch: 'Flux',
    directBundleDownloadable: true,
    defaultPreset: {
      width: 1024,
      height: 1024,
      steps: 4,
      cfgScale: 1.0,
      distilledCfg: 3.5,
      flowShift: 3.0,
      sampler: 'euler',
      scheduler: 'simple',
      vaeTiling: true,
      vaeTileSize: 512,
      summaryLabel: '1024×1024 · 4스텝 · CFG 1.0 · Euler/Simple',
    },
    assets: [
      {
        id: 'flux-schnell-main',
        label: 'FLUX.1 Schnell 본체 (Q4_K_S)',
        fileName: 'flux1-schnell-Q4_K_S.gguf',
        repoId: 'city96/FLUX.1-schnell-gguf',
        repoPath: 'flux1-schnell-Q4_K_S.gguf',
        downloadUrl: `${FLUX_SCHNELL_BASE}/flux1-schnell-Q4_K_S.gguf`,
        sizeBytes: 6_810_000_000,
        sizeLabel: '6.34 GB',
        sdCategory: 'checkpoints',
        targetRole: 'sd_dit',
        required: true,
        matchPatterns: [/flux1?[-_.]?schnell.*\.(gguf|safetensors)$/i],
        preferredCategories: ['checkpoints'],
      },
      SHARED_FLUX_AE_ASSET,
      SHARED_FLUX_CLIP_L_ASSET,
      SHARED_FLUX_T5XXL_ASSET,
    ],
  },
];

export const ALL_RECOMMENDED_MODEL_BUNDLES: ReadonlyArray<RecommendedModelBundleSpec> = [
  ...RECOMMENDED_VIDEO_BUNDLES,
  ...RECOMMENDED_IMAGE_BUNDLES,
];

export function getRecommendedBundleByKey(
  modelKey: string
): RecommendedModelBundleSpec | undefined {
  const key = (modelKey || '').trim().toLowerCase();
  if (!key) return undefined;
  return ALL_RECOMMENDED_MODEL_BUNDLES.find(
    (b) => b.modelKey.toLowerCase() === key || b.id.toLowerCase() === key
  );
}

export function getRecommendedBundleByRepoId(
  repoId: string
): RecommendedModelBundleSpec | undefined {
  const low = (repoId || '').trim().toLowerCase();
  if (!low) return undefined;
  return ALL_RECOMMENDED_MODEL_BUNDLES.find(
    (b) =>
      b.repoId.toLowerCase() === low ||
      (b.altRepoIds || []).some((alt) => alt.toLowerCase() === low)
  );
}

interface CandidateFileEntry {
  path: string;
  name: string;
  category: string;
}

function collectCandidateFiles(
  vaultFiles: ReadonlyArray<SdVaultFileEntry>,
  configuredModels: ReadonlyArray<Partial<SdModelConfig>> = []
): CandidateFileEntry[] {
  const seen = new Set<string>();
  const out: CandidateFileEntry[] = [];
  const push = (path?: string, name?: string, category = 'checkpoints') => {
    const cleanPath = (path || '').trim();
    if (!cleanPath) return;
    const base = (name || cleanPath.split(/[/\\]/).pop() || cleanPath).trim();
    const dedupeKey = `${category}:${cleanPath.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    out.push({ path: cleanPath, name: base, category });
  };

  for (const vf of vaultFiles || []) {
    push(vf.path, vf.name, vf.category || 'checkpoints');
  }
  for (const m of configuredModels || []) {
    push(m.checkpointPath, undefined, 'checkpoints');
    push(m.diffusionModelPath, undefined, 'checkpoints');
    push(m.highNoiseDiffusionModelPath, undefined, 'checkpoints');
    push(m.vaePath, undefined, 'vae');
    push(m.taePath, undefined, 'vae');
    push(m.clipLPath, undefined, 'encoders');
    push(m.clipGPath, undefined, 'encoders');
    push(m.t5xxlPath, undefined, 'encoders');
    push(m.llmPath, undefined, 'encoders');
    push(m.clipVisionPath, undefined, 'encoders');
    push(m.tokenizerPath, undefined, 'encoders');
  }
  return out;
}

function matchesAsset(asset: BundleAssetSpec, candidate: CandidateFileEntry): boolean {
  const name = candidate.name;
  const path = candidate.path;
  if (asset.excludePatterns && asset.excludePatterns.length > 0) {
    for (const ex of asset.excludePatterns) {
      if (ex.test(name) || ex.test(path)) return false;
    }
  }
  for (const re of asset.matchPatterns) {
    if (re.test(name) || re.test(path)) return true;
  }
  return false;
}

function findMatchingCandidateForAsset(
  asset: BundleAssetSpec,
  candidates: ReadonlyArray<CandidateFileEntry>
): CandidateFileEntry | undefined {
  if (asset.preferredCategories && asset.preferredCategories.length > 0) {
    const preferred = candidates.find(
      (c) =>
        asset.preferredCategories!.includes(c.category as SdVaultFileEntry['category']) &&
        matchesAsset(asset, c)
    );
    if (preferred) return preferred;
  }
  return candidates.find((c) => matchesAsset(asset, c));
}

export function evaluateRecommendedBundleStatus(
  bundleOrKey: RecommendedModelBundleSpec | string,
  vaultFiles: ReadonlyArray<SdVaultFileEntry>,
  configuredModels: ReadonlyArray<Partial<SdModelConfig>> = []
): EvaluatedBundleStatus | null {
  const bundle =
    typeof bundleOrKey === 'string' ? getRecommendedBundleByKey(bundleOrKey) : bundleOrKey;
  if (!bundle) return null;

  const candidates = collectCandidateFiles(vaultFiles, configuredModels);
  const installedAssets: ResolvedBundleAssetMatch[] = [];
  const missingRequiredAssets: BundleAssetSpec[] = [];
  const missingOptionalAssets: BundleAssetSpec[] = [];

  for (const asset of bundle.assets) {
    const hit = findMatchingCandidateForAsset(asset, candidates);
    if (hit) {
      installedAssets.push({
        asset,
        matchedPath: hit.path,
        matchedName: hit.name,
        reusedShared: Boolean(asset.sharedGroup),
      });
    } else if (asset.required) {
      missingRequiredAssets.push(asset);
    } else {
      missingOptionalAssets.push(asset);
    }
  }

  const requiredAssets = bundle.assets.filter((a) => a.required);
  const totalRequiredCount = requiredAssets.length;
  const installedRequiredCount = totalRequiredCount - missingRequiredAssets.length;

  let installState: BundleInstallState;
  if (totalRequiredCount > 0 && missingRequiredAssets.length === 0) {
    installState = 'installed';
  } else if (installedRequiredCount > 0) {
    installState = 'partial';
  } else {
    installState = 'not_installed';
  }

  const ready = installState === 'installed';
  const missingLabels = missingRequiredAssets.map((a) => a.label);

  const extra: Pick<EvaluatedBundleStatus, 'i2vReady' | 't2vReady'> = {};
  if (bundle.modelKey === 'neodragon') {
    const missingT2v = missingOptionalAssets.filter((a) => a.optionalGroup === 't2v_first_frame');
    extra.i2vReady = ready;
    extra.t2vReady = ready && missingT2v.length === 0;
  }

  return {
    bundle,
    installState,
    ready,
    installedRequiredCount,
    totalRequiredCount,
    installedAssets,
    missingRequiredAssets,
    missingOptionalAssets,
    missingLabels,
    ...extra,
  };
}

export function bundleAssetToHubDownloadItem(
  bundle: RecommendedModelBundleSpec,
  asset: BundleAssetSpec
): HubDownloadItem {
  const category: HubDownloadItem['category'] =
    asset.targetRole === 'sd_vae'
      ? 'vae'
      : asset.targetRole === 'sd_encoder'
        ? 'encoder'
        : 'image';
  const sizeMB = Math.max(1, Math.round(asset.sizeBytes / (1024 * 1024)));
  return {
    id: `bundle-${bundle.modelKey}-${asset.id}`,
    name: `${bundle.title} · ${asset.label}`,
    subtitle: asset.repoId,
    source: 'huggingface',
    category,
    subdir: asset.sdCategory,
    fileName: asset.fileName,
    downloadUrl: asset.downloadUrl,
    sizeLabel: asset.sizeLabel,
    sizeMB,
    baseArch: bundle.baseArch,
    autoSlot: 'llm',
    repoId: asset.repoId,
    targetRole: asset.targetRole,
    targetVault: 'sd_vault',
    sdCategory: asset.sdCategory,
    sourceUrl: `https://huggingface.co/${asset.repoId}`,
  };
}

/**
 * Returns ONLY the missing download items for a recommended bundle,
 * automatically skipping components that are already installed or shared with another model.
 */
export function buildMissingBundleDownloadItems(
  bundleOrKey: RecommendedModelBundleSpec | string,
  vaultFiles: ReadonlyArray<SdVaultFileEntry>,
  configuredModels: ReadonlyArray<Partial<SdModelConfig>> = [],
  options?: { optionalGroup?: BundleOptionalGroup; excludeAssetIds?: ReadonlyArray<string> }
): {
  status: EvaluatedBundleStatus | null;
  items: HubDownloadItem[];
  reusedSharedLabels: string[];
} {
  const status = evaluateRecommendedBundleStatus(bundleOrKey, vaultFiles, configuredModels);
  if (!status) return { status: null, items: [], reusedSharedLabels: [] };

  const excludeIds = new Set(options?.excludeAssetIds || []);
  const targets = options?.optionalGroup
    ? status.missingOptionalAssets.filter((a) => a.optionalGroup === options.optionalGroup)
    : status.missingRequiredAssets;

  const items = targets
    .filter((a) => !excludeIds.has(a.id))
    .map((a) => bundleAssetToHubDownloadItem(status.bundle, a));

  const reusedSharedLabels = status.installedAssets
    .filter((m) => m.reusedShared)
    .map((m) => m.asset.label);

  return { status, items, reusedSharedLabels };
}

/**
 * When a user downloads a primary model file inside a known HuggingFace repo
 * (e.g. a different GGUF quant like Wan2.2-TI2V-5B-Q5_K_M.gguf or z_image_turbo-Q6_K.gguf),
 * returns ONLY the missing required companion items (VAE / text encoder / tokenizer)
 * so the model works immediately after download.
 */
export function buildMissingCompanionItemsForRepoFile(
  repoId: string,
  filePath: string,
  vaultFiles: ReadonlyArray<SdVaultFileEntry>,
  configuredModels: ReadonlyArray<Partial<SdModelConfig>> = []
): {
  bundle: RecommendedModelBundleSpec | null;
  companionItems: HubDownloadItem[];
  reusedSharedLabels: string[];
} {
  const bundle = getRecommendedBundleByRepoId(repoId);
  if (!bundle || !bundle.directBundleDownloadable) {
    return { bundle: null, companionItems: [], reusedSharedLabels: [] };
  }
  const baseName = (filePath.split('/').pop() || filePath).trim();
  const fakeCandidate: CandidateFileEntry = {
    path: filePath,
    name: baseName,
    category: 'checkpoints',
  };
  const matchedPrimaryAsset = bundle.assets.find(
    (a) =>
      a.required &&
      (a.targetRole === 'sd_dit' || a.targetRole === 'sd_checkpoint') &&
      matchesAsset(a, fakeCandidate)
  );
  if (!matchedPrimaryAsset) {
    return { bundle, companionItems: [], reusedSharedLabels: [] };
  }
  const { items, reusedSharedLabels } = buildMissingBundleDownloadItems(
    bundle,
    vaultFiles,
    configuredModels,
    { excludeAssetIds: [matchedPrimaryAsset.id] }
  );
  return {
    bundle,
    companionItems: items,
    reusedSharedLabels,
  };
}
