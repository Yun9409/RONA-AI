import { Capacitor } from '@capacitor/core';
import { getNativeWebViewFetch } from '@rona/core-ai';
import type {
  RonaVideoGenerateRequest,
  RonaVideoGenerateResponse,
  RonaVideoProgress,
} from '../sdk/ronaSdkTypes';
import type { EngineSettings } from '../types/studio';
import { saveGalleryImageToIdb } from './imageGalleryIdb';
import {
  getLocalSdAuthToken,
  isNativeAndroidApp,
  KoraOnDevice,
  setLocalSdAuthToken,
  type SdVaultFileEntry,
} from './nativeBridge';
import { resolveSdStudioSettings } from './sdStudioHelpers';
import {
  getRecommendedBundleByKey,
  type BundleInstallState,
} from './recommendedModelBundles';

export interface NeodragonResolvedPaths {
  dt5Encoder?: string;
  contextAdapter?: string;
  clipLEncoder?: string;
  clipGEncoder?: string;
  ditStage0?: string;
  ditStage1?: string;
  ditStage2?: string;
  vaeEncoder?: string;
  vaeDecoder?: string;
  clipVocab?: string;
  clipMerges?: string;
  t5SpieceModel?: string;
  ssd1bClipL?: string;
  ssd1bClipG?: string;
  ssd1bUnet?: string;
  ssd1bVaeDecoder?: string;
  qairtContextDir?: string;
}

export interface LocalVideoModelBundle {
  modelKey: 'wan22_5b' | 'wan22_14b' | 'minimax_h3' | 'neodragon';
  displayName: string;
  ready: boolean;
  installState: BundleInstallState;
  installedRequiredCount: number;
  totalRequiredCount: number;
  i2vReady?: boolean;
  t2vReady?: boolean;
  diffusionModelPath?: string;
  highNoiseDiffusionModelPath?: string;
  vaePath?: string;
  audioVaePath?: string;
  taePath?: string;
  t5xxlPath?: string;
  llmPath?: string;
  llmVisionPath?: string;
  embeddingsConnectorsPath?: string;
  clipVisionPath?: string;
  neodragonPaths?: NeodragonResolvedPaths;
  missingSsd1bComponents?: string[];
  backend?: string;
  hexagonDevices?: string;
  missingComponents: string[];
}

export interface MobileSafeVideoParams {
  width: number;
  height: number;
  videoFrames: number;
  fps: number;
  steps: number;
  cfgScale: number;
  flowShift: number;
  seed: number;
  vaeTileSize: number;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function normLower(s?: string): string {
  return (s || '').trim().toLowerCase();
}

function isWan22_5bName(s: string): boolean {
  const low = s.toLowerCase();
  return /wan[-_. ]?2\.?2/i.test(low) && /(5b|ti2v)/i.test(low) && !/vae|umt5|t5xxl|clip|audio/i.test(low);
}

function isWan22_14bName(s: string): boolean {
  const low = s.toLowerCase();
  return /wan[-_. ]?2\.?2/i.test(low) && /(a14b|14b)/i.test(low) && !/vae|umt5|t5xxl|clip|audio/i.test(low);
}

function isMiniMaxH3Name(s: string): boolean {
  const low = s.toLowerCase();
  return /minimax[-_. ]?h3/i.test(low) && !/vae|qwen|audio|clipproj|connector|upscaler|lora/i.test(low);
}

function isWan22VaeName(s: string): boolean {
  const low = s.toLowerCase();
  return /wan[-_. ]?2\.?2.*vae|vae.*wan[-_. ]?2\.?2/i.test(low);
}

function isWan21VaeName(s: string): boolean {
  const low = s.toLowerCase();
  return /wan[-_. ]?2\.?1.*vae|vae.*wan[-_. ]?2\.?1/i.test(low);
}

function isAnyWanVaeName(s: string): boolean {
  const low = s.toLowerCase();
  return /wan.*vae|vae.*wan/i.test(low);
}

function isUmt5EncoderName(s: string): boolean {
  const low = s.toLowerCase();
  return /umt5/i.test(low);
}

function isTaeVideoName(s: string): boolean {
  const low = s.toLowerCase();
  return /taew|taehv/i.test(low);
}

function isClipVisionName(s: string): boolean {
  const low = s.toLowerCase();
  return /clip[-_. ]?vision/i.test(low);
}

function isMiniMaxLlmName(s: string): boolean {
  const low = s.toLowerCase();
  return (
    /qwen3[-_. ]?vl|p[-_. ]?h3[-_. ]?image.*text[-_. ]?encoder|minimax.*(llm|text[-_. ]?encoder)/i.test(low) &&
    !/connector|clipproj|mmproj|vision/i.test(low)
  );
}

function isMiniMaxLlmVisionName(s: string): boolean {
  const low = s.toLowerCase();
  return /qwen3[-_. ]?vl.*(mmproj|vision)|minimax.*vision/i.test(low);
}

function isMiniMaxConnectorName(s: string): boolean {
  const low = s.toLowerCase();
  return /mmh3[-_. ]?(4b|8b).*clipproj|clipproj.*minimax|p[-_. ]?h3[-_. ]?image.*text[-_. ]?connector/i.test(low);
}

function isMiniMaxVaeName(s: string): boolean {
  const low = s.toLowerCase();
  return /minimax.*(video|visual)[-_. ]?vae|minimax[-_. ]?h3.*vae|sol[-_. ]?h3[-_. ]?vae|visual[-_. ]?vae/i.test(low) && !/audio/i.test(low);
}

function isMiniMaxAudioVaeName(s: string): boolean {
  const low = s.toLowerCase();
  return /minimax.*audio[-_. ]?vae|h3.*audio[-_. ]?vae/i.test(low);
}

export const NEODRAGON_NATIVE_MAX_FPS = 8;

/**
 * Computes Neodragon chunk count for arbitrary requested targetFrames (NO 49-frame / 6-chunk cap).
 * Each chunk generates 1 + 8*k frames; trailing surplus frames beyond targetFrames are trimmed
 * during streaming encoding so the output matches the exact requested frames/duration/FPS.
 */
export function snapNeodragonFrameCount(targetFrames: number): {
  frames: number;
  chunks: number;
  rawGeneratedFrames: number;
} {
  const frames = Math.max(1, Number.isFinite(targetFrames) ? Math.round(targetFrames) : 9);
  const chunks = frames <= 9 ? 1 : 1 + Math.ceil((frames - 9) / 8);
  return { frames, chunks, rawGeneratedFrames: 1 + chunks * 8 };
}

/**
 * Decouples Neodragon's native generation FPS (capped at 8fps) from the requested output MP4 FPS
 * so high-FPS videos stay within a few autoregressive chunks while preserving output duration.
 */
export function computeNeodragonGenerationPlan(outputTargetFrames: number, outputFps: number): {
  outputFps: number;
  outputTargetFrames: number;
  genFps: number;
  genTargetFrames: number;
  chunks: number;
  rawGeneratedFrames: number;
  interpolated: boolean;
} {
  const safeOutFps = Math.max(1, Math.min(240, Number.isFinite(outputFps) && outputFps > 0 ? Math.round(outputFps) : NEODRAGON_NATIVE_MAX_FPS));
  const safeOutFrames = Math.max(1, Number.isFinite(outputTargetFrames) ? Math.round(outputTargetFrames) : 9);
  const genFps = Math.max(1, Math.min(NEODRAGON_NATIVE_MAX_FPS, safeOutFps));
  const interpolated = safeOutFps > genFps && safeOutFrames > 1;
  const genTargetFrames = interpolated
    ? Math.min(safeOutFrames, Math.max(2, Math.ceil((safeOutFrames * genFps) / safeOutFps) + 1))
    : safeOutFrames;
  const snapped = snapNeodragonFrameCount(genTargetFrames);
  return {
    outputFps: safeOutFps,
    outputTargetFrames: safeOutFrames,
    genFps,
    genTargetFrames: snapped.frames,
    chunks: snapped.chunks,
    rawGeneratedFrames: snapped.rawGeneratedFrames,
    interpolated: interpolated && safeOutFrames > snapped.frames,
  };
}

export function snapMiniMaxH3FrameCount(targetFrames: number, maxFrames = 124): number {
  const clamped = Math.max(22, Math.min(maxFrames, Number.isFinite(targetFrames) ? Math.round(targetFrames) : 56));
  const k = Math.max(1, Math.round((clamped - 5) / 17));
  const snapped = 17 * k + 5;
  return Math.max(22, Math.min(maxFrames, snapped > maxFrames ? Math.max(22, snapped - 17) : snapped));
}

/**
 * Resolves installed local video diffusion weights and required companion components
 * (VAE / UMT5 / Qwen3-VL / HighNoise) from both configured SD models and Android SD vault files.
 */
export function resolveLocalVideoModelBundle(
  settings: EngineSettings,
  vaultFiles: ReadonlyArray<SdVaultFileEntry>,
  requestedPreset?: string
): LocalVideoModelBundle {
  const preset = (requestedPreset || 'wan22_5b').trim() as LocalVideoModelBundle['modelKey'];
  const sdStudio = resolveSdStudioSettings(settings.sdStudio);
  const configuredModels = sdStudio.models || [];
  const allVault = [...vaultFiles];

  const findVault = (
    pred: (f: SdVaultFileEntry) => boolean,
    preferredCategories?: Array<SdVaultFileEntry['category']>
  ): SdVaultFileEntry | undefined => {
    if (preferredCategories && preferredCategories.length > 0) {
      const hit = allVault.find((f) => preferredCategories.includes(f.category) && pred(f));
      if (hit) return hit;
    }
    return allVault.find(pred);
  };

  if (preset === 'neodragon') {
    const byName = (
      patterns: RegExp[],
      preferredCategories?: Array<SdVaultFileEntry['category']>,
      exclude?: RegExp
    ): string | undefined => {
      for (const re of patterns) {
        const hit = findVault(
          (f) =>
            (re.test(f.name) || re.test(f.path)) &&
            (!exclude || (!exclude.test(f.name) && !exclude.test(f.path))),
          preferredCategories
        );
        if (hit?.path) return hit.path;
      }
      return undefined;
    };

    const dt5Encoder = byName([/^dt5_text_encoder\.tflite$/i, /dt5_text_encoder.*\.tflite$/i], ['encoders', 'checkpoints']);
    const contextAdapter = byName([/^context_adapter_dynamic_int8\.tflite$/i, /context_adapter.*\.tflite$/i], ['encoders', 'checkpoints']);
    const clipLEncoder = byName([/^clip_l_text_encoder\.tflite$/i, /clip_l_text_encoder.*\.tflite$/i], ['encoders', 'checkpoints'], /ssd_1b/i);
    const clipGEncoder = byName([/^clip_g_text_encoder_int8\.tflite$/i, /clip_g_text_encoder.*\.tflite$/i], ['encoders', 'checkpoints'], /ssd_1b/i);
    const ditStage0 = byName([/^dit_stage0_10x16_int4\.tflite$/i, /dit_stage0.*\.tflite$/i], ['checkpoints']);
    const ditStage1 = byName([/^dit_stage1_20x32_int4\.tflite$/i, /dit_stage1.*\.tflite$/i], ['checkpoints']);
    const ditStage2 = byName([/^dit_stage2_40x64_int4\.tflite$/i, /dit_stage2.*\.tflite$/i], ['checkpoints']);
    const vaeEncoder = byName(
      [/^causal_video_vae_encoder_320x512_conv2d\.tflite$/i, /^causal_video_vae_encoder_320x512\.tflite$/i, /causal_video_vae_encoder.*\.tflite$/i],
      ['vae', 'checkpoints']
    );
    const vaeDecoder = byName([/^causal_video_vae_decoder\.tflite$/i, /causal_video_vae_decoder.*\.tflite$/i], ['vae', 'checkpoints']);
    const clipVocab = byName([/^clip_vocab\.json$/i], ['encoders', 'checkpoints']);
    const clipMerges = byName([/^clip_merges\.txt$/i], ['encoders', 'checkpoints']);
    const t5SpieceModel = byName([/^t5_spiece\.model$/i], ['encoders', 'checkpoints']);

    const ssd1bClipL = byName([/^ssd_1b_clip_l\.tflite$/i], ['encoders', 'checkpoints']);
    const ssd1bClipG = byName([/^ssd_1b_clip_g\.tflite$/i], ['encoders', 'checkpoints']);
    const ssd1bUnet = byName([/^ssd_1b_unet_640x1024\.tflite$/i], ['checkpoints']);
    const ssd1bVaeDecoder = byName([/^ssd_1b_vae_decoder_640x1024\.tflite$/i], ['vae', 'checkpoints']);

    const missing: string[] = [];
    if (!ditStage0) missing.push('dit_stage0_10x16_int4.tflite');
    if (!ditStage1) missing.push('dit_stage1_20x32_int4.tflite');
    if (!ditStage2) missing.push('dit_stage2_40x64_int4.tflite');
    if (!dt5Encoder) missing.push('dt5_text_encoder.tflite');
    if (!contextAdapter) missing.push('context_adapter_dynamic_int8.tflite');
    if (!clipLEncoder) missing.push('clip_l_text_encoder.tflite');
    if (!clipGEncoder) missing.push('clip_g_text_encoder_int8.tflite');
    if (!vaeEncoder) missing.push('causal_video_vae_encoder_320x512_conv2d.tflite');
    if (!vaeDecoder) missing.push('causal_video_vae_decoder.tflite');
    if (!clipVocab) missing.push('clip_vocab.json');
    if (!clipMerges) missing.push('clip_merges.txt');
    if (!t5SpieceModel) missing.push('t5_spiece.model');

    const missingSsd1b: string[] = [];
    if (!ssd1bClipL) missingSsd1b.push('ssd_1b_clip_l.tflite');
    if (!ssd1bClipG) missingSsd1b.push('ssd_1b_clip_g.tflite');
    if (!ssd1bUnet) missingSsd1b.push('ssd_1b_unet_640x1024.tflite');
    if (!ssd1bVaeDecoder) missingSsd1b.push('ssd_1b_vae_decoder_640x1024.tflite');

    const i2vReady = missing.length === 0;
    const t2vReady = i2vReady && missingSsd1b.length === 0;
    const anyDetectedPath =
      ditStage0 ||
      ditStage1 ||
      ditStage2 ||
      vaeDecoder ||
      vaeEncoder ||
      dt5Encoder ||
      contextAdapter;

    const totalRequiredCount = 12;
    const installedRequiredCount = totalRequiredCount - missing.length;
    const installState: BundleInstallState =
      missing.length === 0 ? 'installed' : installedRequiredCount > 0 ? 'partial' : 'not_installed';

    return {
      modelKey: 'neodragon',
      displayName: 'Neodragon (LiteRT CPU)',
      ready: i2vReady,
      installState,
      installedRequiredCount,
      totalRequiredCount,
      i2vReady,
      t2vReady,
      diffusionModelPath: anyDetectedPath,
      vaePath: vaeDecoder,
      neodragonPaths: {
        dt5Encoder,
        contextAdapter,
        clipLEncoder,
        clipGEncoder,
        ditStage0,
        ditStage1,
        ditStage2,
        vaeEncoder,
        vaeDecoder,
        clipVocab,
        clipMerges,
        t5SpieceModel,
        ssd1bClipL,
        ssd1bClipG,
        ssd1bUnet,
        ssd1bVaeDecoder,
      },
      missingSsd1bComponents: missingSsd1b,
      backend: 'litert_cpu',
      missingComponents: missing,
    };
  }

  if (preset === 'minimax_h3') {
    const cfg = configuredModels.find((m) =>
      isMiniMaxH3Name(`${m.name || ''} ${m.diffusionModelPath || ''} ${m.checkpointPath || ''}`)
    ) as
      | ((typeof configuredModels)[number] & {
          audioVaePath?: string;
          embeddingsConnectorsPath?: string;
        })
      | undefined;
    const ditFile = findVault((f) => isMiniMaxH3Name(`${f.name} ${f.path}`), ['checkpoints']);
    const diffusionModelPath = cfg?.diffusionModelPath || cfg?.checkpointPath || ditFile?.path;
    const vaePath =
      cfg?.vaePath ||
      findVault((f) => isMiniMaxVaeName(`${f.name} ${f.path}`), ['vae'])?.path;
    const audioVaePath =
      cfg?.audioVaePath ||
      findVault((f) => isMiniMaxAudioVaeName(`${f.name} ${f.path}`), ['vae'])?.path;
    const llmPath =
      cfg?.llmPath ||
      findVault((f) => isMiniMaxLlmName(`${f.name} ${f.path}`), ['encoders', 'checkpoints'])?.path;
    const llmVisionPath =
      cfg?.llmVisionPath ||
      findVault((f) => isMiniMaxLlmVisionName(`${f.name} ${f.path}`), ['encoders', 'checkpoints'])?.path;
    const embeddingsConnectorsPath =
      cfg?.embeddingsConnectorsPath ||
      findVault((f) => isMiniMaxConnectorName(`${f.name} ${f.path}`), ['encoders', 'checkpoints'])?.path;

    const missing: string[] = [];
    if (!diffusionModelPath) missing.push('MiniMax-H3 모델 파일');
    if (!vaePath) missing.push('MiniMax-H3 Visual VAE');
    if (!llmPath) missing.push('Qwen3-VL 텍스트 인코더');

    const totalRequiredCount = 3;
    const installedRequiredCount = totalRequiredCount - missing.length;
    const installState: BundleInstallState =
      missing.length === 0 ? 'installed' : installedRequiredCount > 0 ? 'partial' : 'not_installed';

    return {
      modelKey: 'minimax_h3',
      displayName: cfg?.name || ditFile?.name || 'MiniMax-H3',
      ready: missing.length === 0,
      installState,
      installedRequiredCount,
      totalRequiredCount,
      diffusionModelPath,
      vaePath,
      audioVaePath,
      llmPath,
      llmVisionPath,
      embeddingsConnectorsPath,
      backend: cfg?.backend,
      hexagonDevices: cfg?.devices,
      missingComponents: missing,
    };
  }

  if (preset === 'wan22_14b') {
    const cfg = configuredModels.find((m) =>
      isWan22_14bName(`${m.name || ''} ${m.diffusionModelPath || ''} ${m.checkpointPath || ''}`)
    );
    const lowFile =
      findVault((f) => isWan22_14bName(`${f.name} ${f.path}`) && /low[-_. ]?noise/i.test(`${f.name} ${f.path}`), ['checkpoints']) ||
      findVault((f) => isWan22_14bName(`${f.name} ${f.path}`) && !/high[-_. ]?noise/i.test(`${f.name} ${f.path}`), ['checkpoints']) ||
      findVault((f) => isWan22_14bName(`${f.name} ${f.path}`), ['checkpoints']);
    const highFile = findVault(
      (f) => isWan22_14bName(`${f.name} ${f.path}`) && /high[-_. ]?noise/i.test(`${f.name} ${f.path}`),
      ['checkpoints']
    );
    const diffusionModelPath = cfg?.diffusionModelPath || cfg?.checkpointPath || lowFile?.path;
    const highNoiseDiffusionModelPath =
      cfg?.highNoiseDiffusionModelPath ||
      (highFile && highFile.path !== diffusionModelPath ? highFile.path : undefined);
    const vaePath =
      cfg?.vaePath ||
      findVault((f) => isWan21VaeName(`${f.name} ${f.path}`), ['vae'])?.path ||
      findVault((f) => isAnyWanVaeName(`${f.name} ${f.path}`), ['vae'])?.path;
    const taePath =
      cfg?.taePath ||
      findVault((f) => isTaeVideoName(`${f.name} ${f.path}`), ['vae'])?.path;
    const t5xxlPath =
      cfg?.t5xxlPath ||
      findVault((f) => isUmt5EncoderName(`${f.name} ${f.path}`), ['encoders'])?.path;
    const clipVisionPath =
      cfg?.clipVisionPath ||
      findVault((f) => isClipVisionName(`${f.name} ${f.path}`), ['encoders'])?.path;

    const missing: string[] = [];
    if (!diffusionModelPath) missing.push('Wan 2.2 14B GGUF/Safetensors 모델');
    if (!vaePath && !taePath) missing.push('wan_2.1_vae.safetensors');
    if (!t5xxlPath) missing.push('umt5-xxl 인코더(GGUF/Safetensors)');

    const totalRequiredCount = 3;
    const installedRequiredCount = totalRequiredCount - missing.length;
    const installState: BundleInstallState =
      missing.length === 0 ? 'installed' : installedRequiredCount > 0 ? 'partial' : 'not_installed';

    return {
      modelKey: 'wan22_14b',
      displayName: cfg?.name || lowFile?.name || 'Wan 2.2 14B',
      ready: missing.length === 0,
      installState,
      installedRequiredCount,
      totalRequiredCount,
      diffusionModelPath,
      highNoiseDiffusionModelPath,
      vaePath,
      taePath,
      t5xxlPath,
      clipVisionPath,
      backend: cfg?.backend,
      hexagonDevices: cfg?.devices,
      missingComponents: missing,
    };
  }

  // Default: Wan 2.2 TI2V 5B (Priority 1 on-device mobile model)
  const cfg = configuredModels.find((m) =>
    isWan22_5bName(`${m.name || ''} ${m.diffusionModelPath || ''} ${m.checkpointPath || ''}`)
  );
  const ditFile = findVault((f) => isWan22_5bName(`${f.name} ${f.path}`), ['checkpoints']);
  const diffusionModelPath = cfg?.diffusionModelPath || cfg?.checkpointPath || ditFile?.path;
  const vaePath =
    cfg?.vaePath ||
    findVault((f) => isWan22VaeName(`${f.name} ${f.path}`), ['vae'])?.path ||
    findVault((f) => isAnyWanVaeName(`${f.name} ${f.path}`), ['vae'])?.path;
  const taePath =
    cfg?.taePath ||
    findVault((f) => isTaeVideoName(`${f.name} ${f.path}`), ['vae'])?.path;
  const t5xxlPath =
    cfg?.t5xxlPath ||
    findVault((f) => isUmt5EncoderName(`${f.name} ${f.path}`), ['encoders'])?.path;

  const missing: string[] = [];
  if (!diffusionModelPath) missing.push('Wan2.2-TI2V-5B GGUF 모델');
  if (!vaePath && !taePath) missing.push('Wan2.2_VAE.safetensors');
  if (!t5xxlPath) missing.push('umt5-xxl 인코더(GGUF/Safetensors)');

  const totalRequiredCount = 3;
  const installedRequiredCount = totalRequiredCount - missing.length;
  const installState: BundleInstallState =
    missing.length === 0 ? 'installed' : installedRequiredCount > 0 ? 'partial' : 'not_installed';

  return {
    modelKey: 'wan22_5b',
    displayName: cfg?.name || ditFile?.name || 'Wan 2.2 TI2V 5B',
    ready: missing.length === 0,
    installState,
    installedRequiredCount,
    totalRequiredCount,
    diffusionModelPath,
    vaePath,
    taePath,
    t5xxlPath,
    backend: cfg?.backend,
    hexagonDevices: cfg?.devices,
    missingComponents: missing,
  };
}

/**
 * Aligns requested video generation parameters to Wan 2.2 / sd.cpp constraints
 * and mobile RAM/thermal safety bounds (16px spatial alignment, 4k+1 temporal frames).
 */
export function computeMobileSafeVideoParams(
  req: Pick<RonaVideoGenerateRequest, 'width' | 'height' | 'durationSec' | 'fps' | 'targetFrames' | 'steps' | 'cfgScale' | 'seed'>,
  totalRamGb?: number,
  modelKey?: string
): MobileSafeVideoParams {
  const normKey = (modelKey || '').trim().toLowerCase();
  const preset = normKey ? getRecommendedBundleByKey(normKey)?.defaultPreset : undefined;
  const seed =
    typeof req.seed === 'number' && Number.isFinite(req.seed) && req.seed >= 0
      ? Math.floor(req.seed)
      : Math.floor(Math.random() * 2_147_483_647);

  if (normKey === 'neodragon') {
    const fps = Math.max(1, Math.min(240, Math.round(req.fps || preset?.fps || 8)));
    const rawDuration = Math.max(0.1, Number(req.durationSec) || preset?.durationSec || 1);
    const requestedFrames =
      typeof req.targetFrames === 'number' && Number.isFinite(req.targetFrames) && req.targetFrames > 0
        ? Math.round(req.targetFrames)
        : Math.max(1, Math.round(rawDuration * fps));
    const { frames: videoFrames } = snapNeodragonFrameCount(requestedFrames);
    return {
      width: 512,
      height: 320,
      videoFrames,
      fps,
      steps: 3,
      cfgScale: 1.0,
      flowShift: 1.0,
      seed,
      vaeTileSize: 0,
    };
  }

  const isH3 = normKey === 'minimax_h3';
  const grid = isH3 ? 32 : 16;
  const snapGrid = (v: number, lo: number, hi: number) => {
    const clamped = Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
    return Math.max(lo, Math.round(clamped / grid) * grid);
  };
  const hasRamInfo = typeof totalRamGb === 'number' && Number.isFinite(totalRamGb) && totalRamGb > 0;
  const entryRamDevice = hasRamInfo && totalRamGb <= 6.5;
  const midRamDevice = hasRamInfo && totalRamGb > 6.5 && totalRamGb <= 10.5;
  const standardRamDevice = hasRamInfo && totalRamGb > 10.5 && totalRamGb <= 12.5;
  const maxLongEdge = entryRamDevice ? 448 : midRamDevice ? 512 : standardRamDevice ? 640 : 832;
  const maxShortBudget = entryRamDevice ? 288 : midRamDevice ? 320 : 480;
  const vaeTileSize = entryRamDevice ? 256 : midRamDevice ? 384 : 512;
  const minSide = isH3 ? 384 : 256;
  let width = snapGrid(req.width || preset?.width || (entryRamDevice ? 448 : midRamDevice ? 512 : 640), minSide, maxLongEdge);
  let height = snapGrid(req.height || preset?.height || (entryRamDevice ? 288 : midRamDevice ? 320 : 384), minSide, maxLongEdge);
  if (width * height > maxLongEdge * maxShortBudget) {
    const scale = Math.sqrt((maxLongEdge * maxShortBudget) / (width * height));
    width = snapGrid(width * scale, minSide, maxLongEdge);
    height = snapGrid(height * scale, minSide, maxLongEdge);
  }

  if (isH3) {
    // MiniMax-H3 runs natively at 24 fps, CFG-distilled (1.0), 17k+5 frames, flowShift 12.0
    const fps = 24;
    const rawDuration = Math.max(1, Math.min(10, Number(req.durationSec) || preset?.durationSec || 2));
    const rawFrames = Math.round(rawDuration * fps);
    const maxFrames = entryRamDevice ? 22 : midRamDevice ? 39 : standardRamDevice ? 56 : 73;
    const videoFrames = snapMiniMaxH3FrameCount(rawFrames, maxFrames);
    const steps = Math.max(4, Math.min(50, Math.round(req.steps || preset?.steps || 20)));
    return {
      width,
      height,
      videoFrames,
      fps,
      steps,
      cfgScale: 1.0,
      flowShift: 12.0,
      seed,
      vaeTileSize,
    };
  }

  const fps = Math.max(4, Math.min(30, Math.round(req.fps || preset?.fps || 16)));
  const rawDuration = Math.max(1, Math.min(10, Number(req.durationSec) || preset?.durationSec || 2));
  const rawFrames = Math.round(rawDuration * fps) + 1;
  const maxFrames = entryRamDevice ? 13 : midRamDevice ? 17 : standardRamDevice ? 25 : 49;
  const clampedFrames = Math.max(5, Math.min(maxFrames, rawFrames));
  // Wan 2.2 requires 4k+1 frames (5, 9, 13, 17, 21, 25, 29, 33, ...)
  const videoFrames = Math.max(5, Math.floor((clampedFrames - 1) / 4) * 4 + 1);

  const steps = Math.max(3, Math.min(50, Math.round(req.steps || preset?.steps || 16)));
  const cfgScale = Math.max(
    1.0,
    Math.min(12.0, Number.isFinite(req.cfgScale) ? Number(req.cfgScale) : (preset?.cfgScale ?? 5.0))
  );
  const flowShift =
    typeof preset?.flowShift === 'number' && Number.isFinite(preset.flowShift)
      ? preset.flowShift
      : 3.0;

  return {
    width,
    height,
    videoFrames,
    fps,
    steps,
    cfgScale,
    flowShift,
    seed,
    vaeTileSize,
  };
}

let activeLocalVideoAbort: AbortController | null = null;
let activeLocalVideoCancelCtx: { baseUrl: string; token: string; jobId: string } | null = null;
let activeNeodragonJobId: string | null = null;

export async function cancelActiveLocalVideoJob(): Promise<void> {
  const ctx = activeLocalVideoCancelCtx;
  const neoJobId = activeNeodragonJobId;
  activeLocalVideoAbort?.abort();
  if (neoJobId) {
    try {
      await KoraOnDevice.cancelNeodragonVideoJob?.();
    } catch {
      // Fall through
    }
  }
  if (ctx?.baseUrl && ctx.jobId) {
    const doFetch: typeof fetch = getNativeWebViewFetch() || fetch;
    try {
      await doFetch(`${ctx.baseUrl}/sdcpp/v1/jobs/${encodeURIComponent(ctx.jobId)}/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(ctx.token ? { Authorization: `Bearer ${ctx.token}` } : {}),
        },
        body: '{}',
      });
    } catch {
      // Fall through
    }
  }
}

async function probeSdServerVideoFormat(baseUrl: string, token: string): Promise<'webm' | 'avi'> {
  const doFetch: typeof fetch = getNativeWebViewFetch() || fetch;
  try {
    const res = await doFetch(`${baseUrl}/sdcpp/v1/capabilities`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        output_formats_by_mode?: { vid_gen?: string[] };
      };
      const fmts = data?.output_formats_by_mode?.vid_gen;
      if (Array.isArray(fmts)) {
        if (fmts.includes('webm')) return 'webm';
        if (fmts.includes('avi')) return 'avi';
      }
    }
  } catch {
    // Default safely to avi (auto-transcoded to H.264 MP4 by KoraOnDevicePlugin.pollSdJob)
  }
  return 'avi';
}

function stripDataUrlPrefix(raw?: string): string {
  const s = (raw || '').trim();
  if (!s) return '';
  const idx = s.indexOf(',');
  return s.startsWith('data:') && idx >= 0 ? s.slice(idx + 1) : s;
}

export function sanitizeLocalVideoErrorMessage(raw: unknown): string {
  const text =
    raw instanceof Error
      ? (raw.message || '').trim()
      : typeof raw === 'string'
        ? raw.trim()
        : '';
  if (!text) {
    return '로컬 영상 생성 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
  }
  if (
    /com\.korastudio\.|java\.lang\.|android\.|dalvik\.|\$ClipBpeTokenizer|\$T5SentencePieceTokenizer|^[A-Za-z0-9_.]+\$[A-Za-z0-9_$]+$/i.test(
      text
    )
  ) {
    if (/tokenizer|vocab|merges/i.test(text)) {
      return '프롬프트 토크나이저를 초기화하지 못했습니다. 토크나이저 구성품을 확인한 뒤 다시 시도해 주세요.';
    }
    return '로컬 영상 엔진 처리 중 내부 오류가 발생했습니다. 모델 구성품을 확인하거나 잠시 후 다시 시도해 주세요.';
  }
  return text;
}

async function runLocalNeodragonVideoJob(
  bundle: LocalVideoModelBundle,
  req: RonaVideoGenerateRequest,
  emit: (phase: string, percent?: number, extra?: Partial<RonaVideoProgress>) => void,
  startedAt: number
): Promise<RonaVideoGenerateResponse> {
  if (!KoraOnDevice.startNeodragonVideoJob || !KoraOnDevice.getNeodragonVideoJobStatus) {
    return {
      ok: false,
      ready: false,
      status: 'error',
      mode: 'local',
      message: '현재 앱 빌드에 Neodragon 네이티브 실행 브릿지가 포함되어 있지 않습니다.',
    };
  }
  const p = bundle.neodragonPaths;
  if (
    !p ||
    !p.dt5Encoder ||
    !p.contextAdapter ||
    !p.clipLEncoder ||
    !p.clipGEncoder ||
    !p.ditStage0 ||
    !p.ditStage1 ||
    !p.ditStage2 ||
    !p.vaeEncoder ||
    !p.vaeDecoder ||
    !p.clipVocab ||
    !p.clipMerges ||
    !p.t5SpieceModel
  ) {
    return {
      ok: false,
      ready: false,
      status: 'model_missing',
      mode: 'local',
      message: `Neodragon 필수 모델 파일이 누락되었습니다: ${bundle.missingComponents.join(', ')}`,
    };
  }

  const ac = new AbortController();
  activeLocalVideoAbort = ac;
  const onExternalAbort = () => {
    ac.abort();
    void KoraOnDevice.cancelNeodragonVideoJob?.().catch(() => undefined);
  };
  if (req.signal?.aborted) {
    ac.abort();
  } else {
    req.signal?.addEventListener('abort', onExternalAbort, { once: true });
  }

  let keepAliveSet = false;
  try {
    if (ac.signal.aborted) {
      return {
        ok: false,
        ready: true,
        status: 'cancelled',
        mode: 'local',
        message: '영상 생성을 중단했습니다.',
      };
    }

    try {
      await KoraOnDevice.setKeepAliveWorkloadState?.({ imageActive: true });
      keepAliveSet = true;
    } catch {
      // Ignore optional keepalive notification errors
    }

    const hw = await KoraOnDevice.getHardwareMetrics().catch(() => null);
    if (hw && typeof hw.freeRamGB === 'number' && hw.freeRamGB > 0 && hw.freeRamGB < 1.1) {
      return {
        ok: false,
        ready: true,
        status: 'error',
        mode: 'local',
        message: `기기 여유 메모리가 부족합니다(현재 여유 ${hw.freeRamGB.toFixed(1)}GB). 실행 중인 다른 앱을 닫고 다시 시도하거나 PC 서버 모드를 이용해 주세요.`,
      };
    }

    const safeSeed =
      typeof req.seed === 'number' && Number.isFinite(req.seed) && req.seed >= 0
        ? Math.floor(req.seed)
        : Math.floor(Math.random() * 2_147_483_647);
    const safeFps = Math.max(1, Math.min(240, Math.round(req.fps || 8)));
    const rawDuration = Math.max(0.1, Number(req.durationSec) || 1);
    const requestedFrames =
      typeof req.targetFrames === 'number' && Number.isFinite(req.targetFrames) && req.targetFrames > 0
        ? Math.round(req.targetFrames)
        : Math.max(1, Math.round(rawDuration * safeFps));
    const genPlan = computeNeodragonGenerationPlan(requestedFrames, safeFps);
    const exactTargetFrames = genPlan.outputTargetFrames;
    const genFps = genPlan.genFps;
    const genTargetFrames = genPlan.genTargetFrames;
    const chunkCount = genPlan.chunks;
    const initB64 = req.inputMode === 'i2v' ? stripDataUrlPrefix(req.initImageDataUrl) : '';
    const safeFitMode = req.framing?.fitMode === 'crop_frame' ? 'crop_frame' : 'contain_pad';
    const safePadColor = (req.framing?.padColor || '#000000').trim() || '#000000';

    const safeSteps =
      typeof req.steps === 'number' && Number.isFinite(req.steps) && req.steps >= 1
        ? Math.max(1, Math.min(60, Math.round(req.steps)))
        : 3;
    const safeCfgScale =
      typeof req.cfgScale === 'number' && Number.isFinite(req.cfgScale) && req.cfgScale >= 0
        ? Math.max(0.5, Math.min(20, Number(req.cfgScale)))
        : 1.0;
    const cleanNegativePrompt = (req.negativePrompt || '').trim();

    emit(
      genPlan.interpolated
        ? `Neodragon LiteRT CPU 엔진 시작 중 · 생성 ${genTargetFrames}프레임(${chunkCount}청크, ${genFps}fps) → 출력 ${exactTargetFrames}프레임(${safeFps}fps 보간)…`
        : `Neodragon LiteRT CPU 엔진 시작 중 · ${genTargetFrames}프레임 · ${chunkCount}청크 · ${safeFps}fps…`,
      5,
      {
        stage: 'loading',
        chunkIndex: 0,
        totalChunks: chunkCount,
        framesDone: 0,
        targetFrames: genTargetFrames,
      }
    );
    const started = await KoraOnDevice.startNeodragonVideoJob({
      prompt: req.prompt.trim(),
      ...(cleanNegativePrompt ? { negativePrompt: cleanNegativePrompt } : {}),
      inputMode: initB64 ? 'i2v' : 't2v',
      ...(initB64 ? { initImageBase64: initB64, fitMode: safeFitMode, padColor: safePadColor } : {}),
      fps: safeFps,
      targetFrames: exactTargetFrames,
      steps: safeSteps,
      cfgScale: safeCfgScale,
      seed: safeSeed,
      preferredBackend: 'litert_cpu',
      paths: {
        dt5Encoder: p.dt5Encoder,
        contextAdapter: p.contextAdapter,
        clipLEncoder: p.clipLEncoder,
        clipGEncoder: p.clipGEncoder,
        ditStage0: p.ditStage0,
        ditStage1: p.ditStage1,
        ditStage2: p.ditStage2,
        vaeEncoder: p.vaeEncoder,
        vaeDecoder: p.vaeDecoder,
        clipVocab: p.clipVocab,
        clipMerges: p.clipMerges,
        t5SpieceModel: p.t5SpieceModel,
        ...(p.ssd1bClipL ? { ssd1bClipL: p.ssd1bClipL } : {}),
        ...(p.ssd1bClipG ? { ssd1bClipG: p.ssd1bClipG } : {}),
        ...(p.ssd1bUnet ? { ssd1bUnet: p.ssd1bUnet } : {}),
        ...(p.ssd1bVaeDecoder ? { ssd1bVaeDecoder: p.ssd1bVaeDecoder } : {}),
        ...(p.qairtContextDir ? { qairtContextDir: p.qairtContextDir } : {}),
      },
    });
    if (!started?.ok || !started.jobId) {
      throw new Error('Neodragon 영상 생성 작업을 시작하지 못했습니다.');
    }
    activeNeodragonJobId = started.jobId;

    while (true) {
      if (ac.signal.aborted) {
        await KoraOnDevice.cancelNeodragonVideoJob?.().catch(() => undefined);
        return {
          ok: false,
          ready: true,
          status: 'cancelled',
          mode: 'local',
          message: '영상 생성을 중단했습니다.',
        };
      }

      const st = await KoraOnDevice.getNeodragonVideoJobStatus({ jobId: started.jobId });
      const status = normLower(st.status);

      if (status === 'completed') {
        if (!st.savedToDisk || !st.filePath) {
          throw new Error('Neodragon 영상 파일 저장 결과를 확인하지 못했습니다.');
        }
        const mimeType = st.mimeType || 'video/mp4';
        const videoUrl = Capacitor.convertFileSrc(st.filePath);
        const fileName = st.filePath.split(/[/\\]/).pop() || `neodragon-${Date.now()}.mp4`;
        const elapsedMs = Date.now() - startedAt;
        const finalWidth = st.width && st.width > 0 ? st.width : 512;
        const finalHeight = st.height && st.height > 0 ? st.height : 320;
        const finalFps = st.fps && st.fps > 0 ? st.fps : safeFps;
        const finalFrames = st.frameCount && st.frameCount > 0 ? st.frameCount : exactTargetFrames;
        const finalDuration =
          typeof st.durationSec === 'number' && st.durationSec > 0
            ? Number(st.durationSec.toFixed(2))
            : Number((finalFrames / finalFps).toFixed(2));

        let galleryItemId: string | undefined;
        try {
          galleryItemId = `rona-vid-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          await saveGalleryImageToIdb(
            {
              id: galleryItemId,
              dataUrl: videoUrl,
              nativePath: st.filePath,
              thumbnailDataUrl: st.thumbnailDataUrl || undefined,
              fileSize: st.fileSize,
              mimeType,
              fileName,
              mediaType: 'video',
              prompt: req.prompt.trim(),
              negativePrompt: req.negativePrompt || '',
              width: finalWidth,
              height: finalHeight,
              steps: 3,
              cfgScale: 0,
              sampler: 'pyramid_flow',
              seed: safeSeed,
              model: bundle.displayName,
              backend: 'sd',
              source: 'webui',
              createdAt: new Date().toISOString(),
            },
            { force: true }
          );
          window.dispatchEvent(new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } }));
        } catch {
          galleryItemId = undefined;
        }

        emit('영상 생성 완료', 100, {
          step: st.totalSteps || 8,
          totalSteps: st.totalSteps || 8,
          stage: 'done',
          stageTeMs: st.stageTeMs,
          stageDitMs: st.stageDitMs,
          stageDitSteps: st.stageDitSteps,
          stageVaeMs: st.stageVaeMs,
          timingSummary: st.timingSummary,
        });
        const resDimText =
          finalWidth !== 512 || finalHeight !== 320
            ? `${finalWidth}×${finalHeight} (내부 512×320)`
            : `${finalWidth}×${finalHeight}`;
        const fpsSummaryText = genPlan.interpolated
          ? `출력 ${finalFps}fps · ${finalFrames}프레임 (생성 ${genFps}fps · ${genTargetFrames}프레임 · ${chunkCount}청크)`
          : `${finalFps}fps · ${finalFrames}프레임 · ${chunkCount}청크`;
        return {
          ok: true,
          ready: true,
          status: 'done',
          mode: 'local',
          message: `영상 생성 완료 · ${resDimText} · ${fpsSummaryText} · 재생 ${finalDuration.toFixed(1)}초 (소요 ${(elapsedMs / 1000).toFixed(1)}초)`,
          videoUrl,
          mimeType,
          width: finalWidth,
          height: finalHeight,
          internalWidth: 512,
          internalHeight: 320,
          fps: finalFps,
          frameCount: finalFrames,
          chunks: chunkCount,
          durationSec: finalDuration,
          nativePath: st.filePath,
          fileName,
          galleryItemId,
          seed: safeSeed,
          model: bundle.displayName,
          elapsedMs,
          ...(st.timingSummary ? { timingSummary: st.timingSummary } : {}),
        };
      }

      if (status === 'cancelled') {
        return {
          ok: false,
          ready: true,
          status: 'cancelled',
          mode: 'local',
          message: '영상 생성을 중단했습니다.',
        };
      }

      if (status === 'failed') {
        throw new Error(sanitizeLocalVideoErrorMessage(st.error || 'Neodragon 로컬 영상 생성에 실패했습니다.'));
      }

      const phaseLabel =
        genPlan.interpolated && st.phase && !st.phase.includes('출력')
          ? `${st.phase} · 생성 ${genFps}fps → 출력 ${safeFps}fps`
          : st.phase || 'Neodragon 영상 생성 중…';

      emit(phaseLabel, typeof st.percent === 'number' ? st.percent : 25, {
        step: st.step,
        totalSteps: st.totalSteps,
        chunkIndex: st.chunkIndex,
        totalChunks: st.totalChunks ?? chunkCount,
        framesDone: st.framesDone,
        targetFrames: st.targetFrames ?? genTargetFrames,
        stage: st.stage || 'generating',
        stageTeMs: st.stageTeMs,
        stageDitMs: st.stageDitMs,
        stageDitSteps: st.stageDitSteps,
        stageVaeMs: st.stageVaeMs,
        timingSummary: st.timingSummary,
      });

      await sleep(750);
    }
  } catch (err) {
    const isAbort =
      ac.signal.aborted || (err instanceof DOMException && err.name === 'AbortError');
    if (isAbort) {
      return {
        ok: false,
        ready: true,
        status: 'cancelled',
        mode: 'local',
        message: '영상 생성을 중단했습니다.',
      };
    }
    return {
      ok: false,
      ready: true,
      status: 'error',
      mode: 'local',
      message: sanitizeLocalVideoErrorMessage(err),
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    req.signal?.removeEventListener('abort', onExternalAbort);
    if (activeLocalVideoAbort === ac) activeLocalVideoAbort = null;
    activeNeodragonJobId = null;
    if (keepAliveSet) {
      void KoraOnDevice.setKeepAliveWorkloadState?.({ imageActive: false }).catch(() => undefined);
    }
  }
}

export async function generateLocalAndroidVideo(
  settings: EngineSettings,
  req: RonaVideoGenerateRequest,
  onProgress?: (p: RonaVideoProgress) => void
): Promise<RonaVideoGenerateResponse> {
  if (!isNativeAndroidApp()) {
    return {
      ok: false,
      ready: false,
      status: 'not_connected',
      mode: 'local',
      message: '로컬 영상 생성은 Android 기기 환경에서 지원됩니다.',
    };
  }

  const startedAt = Date.now();
  const emit = (phase: string, percent?: number, extra?: Partial<RonaVideoProgress>) => {
    try {
      onProgress?.({
        phase,
        percent,
        elapsedMs: Date.now() - startedAt,
        ...extra,
      });
    } catch {
      // Ignore detached callback
    }
  };

  const vaultRes = await KoraOnDevice.listSdVaultFiles().catch(() => ({ files: [] as SdVaultFileEntry[] }));
  const bundle = resolveLocalVideoModelBundle(settings, vaultRes.files || [], req.modelPreset);
  if (bundle.modelKey === 'neodragon') {
    if (!bundle.ready || !bundle.neodragonPaths) {
      return {
        ok: false,
        ready: false,
        status: 'model_missing',
        mode: 'local',
        message: `Neodragon 필수 LiteRT(.tflite) 파일이 부족합니다. 누락: ${bundle.missingComponents.slice(0, 6).join(', ')}${bundle.missingComponents.length > 6 ? ` 외 ${bundle.missingComponents.length - 6}개` : ''}`,
      };
    }
    const isI2v = req.inputMode === 'i2v' && Boolean(stripDataUrlPrefix(req.initImageDataUrl));
    if (!isI2v && !bundle.t2vReady) {
      const missSsd = bundle.missingSsd1bComponents || [];
      return {
        ok: false,
        ready: false,
        status: 'model_missing',
        mode: 'local',
        message: `텍스트→영상(T2V) 첫 프레임용 SSD1B 파일이 부족합니다(${missSsd.join(', ')}). 모델허브에서 첫 프레임 세트를 추가 받거나 이미지→영상(I2V) 모드로 바로 생성할 수 있습니다.`,
      };
    }
    return runLocalNeodragonVideoJob(bundle, req, emit, startedAt);
  }
  if (!bundle.ready || !bundle.diffusionModelPath) {
    return {
      ok: false,
      ready: false,
      status: 'model_missing',
      mode: 'local',
      message: `로컬 영상 모델 구성이 부족합니다. 누락된 파일: ${bundle.missingComponents.join(', ')}`,
    };
  }

  const ac = new AbortController();
  activeLocalVideoAbort = ac;
  const onExternalAbort = () => ac.abort();
  if (req.signal?.aborted) {
    ac.abort();
  } else {
    req.signal?.addEventListener('abort', onExternalAbort, { once: true });
  }

  let keepAliveSet = false;
  try {
    emit('기기 메모리 확인 및 로컬 영상 엔진 준비 중…', 3, { stage: 'loading' });
    const hw = await KoraOnDevice.getHardwareMetrics().catch(() => null);
    if (hw && typeof hw.freeRamGB === 'number' && hw.freeRamGB > 0 && hw.freeRamGB < 1.5) {
      return {
        ok: false,
        ready: true,
        status: 'error',
        mode: 'local',
        message: `기기 여유 메모리가 부족해 로컬 영상 생성을 시작할 수 없습니다(현재 여유 ${hw.freeRamGB.toFixed(1)}GB). 다른 앱을 정리하거나 PC 서버 모드를 이용해 주세요.`,
      };
    }
    const safeParams = computeMobileSafeVideoParams(req, hw?.totalRamGB, bundle.modelKey);

    if (ac.signal.aborted) {
      return {
        ok: false,
        ready: true,
        status: 'cancelled',
        mode: 'local',
        message: '영상 생성을 중단했습니다.',
      };
    }

    try {
      await KoraOnDevice.setKeepAliveWorkloadState?.({ imageActive: true });
      keepAliveSet = true;
    } catch {
      // Ignore optional keepalive notification errors
    }

    emit(`${bundle.displayName} 로컬 엔진 로드 중…`, 10, { stage: 'loading' });
    const startRes = await KoraOnDevice.startSdServer({
      port: 8081,
      modelName: bundle.displayName,
      diffusionModelPath: bundle.diffusionModelPath,
      ...(bundle.highNoiseDiffusionModelPath
        ? { highNoiseDiffusionModelPath: bundle.highNoiseDiffusionModelPath }
        : {}),
      ...(bundle.vaePath ? { vaePath: bundle.vaePath } : {}),
      ...(bundle.audioVaePath ? { audioVaePath: bundle.audioVaePath } : {}),
      ...(bundle.taePath ? { taePath: bundle.taePath } : {}),
      ...(bundle.t5xxlPath ? { t5xxlPath: bundle.t5xxlPath } : {}),
      ...(bundle.llmPath ? { llmPath: bundle.llmPath } : {}),
      ...(bundle.llmVisionPath ? { llmVisionPath: bundle.llmVisionPath } : {}),
      ...(bundle.embeddingsConnectorsPath
        ? { embeddingsConnectorsPath: bundle.embeddingsConnectorsPath }
        : {}),
      ...(bundle.clipVisionPath ? { clipVisionPath: bundle.clipVisionPath } : {}),
      ...(bundle.modelKey === 'minimax_h3' ? { rngType: 'cpu' } : {}),
      backend: bundle.backend || 'auto',
      hexagonDevices: bundle.hexagonDevices || '',
      offloadParamsToCpu: 'on',
      keepClipOnCpu: 'on',
      vaeTiling: 'on',
      flashAttn: 'on',
      diffusionFlashAttn: 'on',
    });

    if (!startRes?.ok || !startRes.baseUrl) {
      throw new Error('로컬 SD/영상 엔진 서버를 시작하지 못했습니다.');
    }
    const baseUrl = startRes.baseUrl.replace(/\/+$/, '');
    const token = (startRes.localApiToken || getLocalSdAuthToken() || '').trim();
    if (token) setLocalSdAuthToken(token, startRes.port);

    if (ac.signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const outputFormat = await probeSdServerVideoFormat(baseUrl, token);
    emit(`영상 생성 요청 전송 중 (${safeParams.width}×${safeParams.height}, ${safeParams.videoFrames}프레임)…`, 18, {
      stage: 'conditioning',
    });

    const isMiniMaxH3 = bundle.modelKey === 'minimax_h3';
    const isWan5b = bundle.modelKey === 'wan22_5b';
    const payload: Record<string, unknown> = {
      prompt: req.prompt.trim(),
      negative_prompt:
        safeParams.cfgScale <= 1.0
          ? ''
          : (req.negativePrompt || '').trim() ||
            'lowres, blurry, flicker, watermark, distorted motion',
      width: safeParams.width,
      height: safeParams.height,
      seed: safeParams.seed,
      video_frames: safeParams.videoFrames,
      fps: safeParams.fps,
      sample_params: {
        scheduler: 'discrete',
        sample_method: 'euler',
        sample_steps: safeParams.steps,
        flow_shift: safeParams.flowShift,
        guidance: {
          txt_cfg: safeParams.cfgScale,
          img_cfg: safeParams.cfgScale,
        },
      },
      ...(bundle.highNoiseDiffusionModelPath
        ? {
            moe_boundary: 0.875,
            high_noise_sample_params: {
              scheduler: 'discrete',
              sample_method: 'euler',
              sample_steps: -1,
              flow_shift: safeParams.flowShift,
              guidance: {
                txt_cfg: safeParams.cfgScale,
                img_cfg: safeParams.cfgScale,
              },
            },
          }
        : {}),
      vae_tiling_params: {
        enabled: true,
        tile_size_x: safeParams.vaeTileSize,
        tile_size_y: safeParams.vaeTileSize,
        temporal_tiling: true,
        target_overlap: isMiniMaxH3 ? 0.25 : 0.5,
        ...(isWan5b ? { extra_tiling_args: 'temporal_decode_frames=1' } : {}),
      },
      preview: 'none',
      output_format: outputFormat,
      output_compression: 88,
    };

    if (req.inputMode === 'i2v' && req.initImageDataUrl) {
      const b64 = stripDataUrlPrefix(req.initImageDataUrl);
      if (b64) {
        payload.init_image = b64;
      }
    }

    const doFetch: typeof fetch = getNativeWebViewFetch() || fetch;
    const submitRes = await doFetch(`${baseUrl}/sdcpp/v1/vid_gen`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });

    const submitText = await submitRes.text();
    if (!submitRes.ok) {
      throw new Error(`로컬 영상 생성 시작 실패(${submitRes.status}): ${submitText.slice(0, 260)}`);
    }
    const submitJson = JSON.parse(submitText) as { id?: string; poll_url?: string };
    const jobId = (submitJson.id || '').trim();
    if (!jobId) {
      throw new Error('로컬 영상 작업 ID를 받지 못했습니다.');
    }
    const pollPath = (submitJson.poll_url || `/sdcpp/v1/jobs/${encodeURIComponent(jobId)}`).trim();
    const pollUrl = pollPath.startsWith('http') ? pollPath : `${baseUrl}${pollPath.startsWith('/') ? '' : '/'}${pollPath}`;
    const myCancelCtx = { baseUrl, token, jobId };
    activeLocalVideoCancelCtx = myCancelCtx;

    let lastPreviewKey = '';
    while (true) {
      if (ac.signal.aborted) {
        await cancelActiveLocalVideoJob();
        return {
          ok: false,
          ready: true,
          status: 'cancelled',
          mode: 'local',
          message: '영상 생성을 중단했습니다.',
        };
      }

      const polled = await KoraOnDevice.pollSdJob({
        url: pollUrl,
        token,
        timeoutMs: 25000,
        saveCompletedToDisk: true,
        lastPreviewKey,
        includeLogs: false,
        expectedFps: safeParams.fps,
      });

      const status = normLower(polled.status);
      const diag = polled.nativeDiag;
      const step =
        typeof polled.preview?.step === 'number' && polled.preview.step > 0
          ? polled.preview.step
          : typeof diag?.liveStep === 'number' && diag.liveStep > 0
            ? diag.liveStep
            : undefined;
      const totalSteps =
        typeof polled.preview?.total_steps === 'number' && polled.preview.total_steps > 0
          ? polled.preview.total_steps
          : typeof diag?.liveTotalSteps === 'number' && diag.liveTotalSteps > 0
            ? diag.liveTotalSteps
            : safeParams.steps;

      if (polled.preview && typeof polled.preview.step === 'number') {
        lastPreviewKey = `${polled.preview.pass ?? 0}:${polled.preview.step}`;
      }

      if (status === 'completed') {
        if (!polled.savedToDisk || !polled.filePath) {
          throw new Error('영상 파일 저장 결과를 확인하지 못했습니다.');
        }
        const mimeType = polled.mimeType || (polled.filePath.endsWith('.webm') ? 'video/webm' : 'video/mp4');
        const videoUrl = Capacitor.convertFileSrc(polled.filePath);
        const fileName = polled.filePath.split(/[/\\]/).pop() || `lana-video-${Date.now()}.mp4`;
        const elapsedMs = Date.now() - startedAt;
        const finalWidth = polled.width && polled.width > 0 ? polled.width : safeParams.width;
        const finalHeight = polled.height && polled.height > 0 ? polled.height : safeParams.height;
        const finalFps = polled.fps && polled.fps > 0 ? polled.fps : safeParams.fps;
        const finalFrames = polled.frameCount && polled.frameCount > 0 ? polled.frameCount : safeParams.videoFrames;
        const finalDuration =
          typeof polled.durationSec === 'number' && polled.durationSec > 0
            ? polled.durationSec
            : Number((finalFrames / finalFps).toFixed(2));

        let galleryItemId: string | undefined;
        try {
          galleryItemId = `rona-vid-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          await saveGalleryImageToIdb(
            {
              id: galleryItemId,
              dataUrl: videoUrl,
              nativePath: polled.filePath,
              thumbnailDataUrl: polled.thumbnailDataUrl || undefined,
              fileSize: polled.fileSize,
              mimeType,
              fileName,
              mediaType: 'video',
              prompt: req.prompt.trim(),
              negativePrompt: req.negativePrompt || '',
              width: finalWidth,
              height: finalHeight,
              steps: safeParams.steps,
              cfgScale: safeParams.cfgScale,
              sampler: 'euler',
              seed: safeParams.seed,
              model: bundle.displayName,
              backend: 'sd',
              source: 'webui',
              createdAt: new Date().toISOString(),
            },
            { force: true }
          );
          window.dispatchEvent(new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } }));
        } catch {
          galleryItemId = undefined;
        }

        emit('영상 생성 완료', 100, { step: totalSteps, totalSteps, stage: 'done' });
        return {
          ok: true,
          ready: true,
          status: 'done',
          mode: 'local',
          message: `영상 생성 완료 · ${finalWidth}×${finalHeight} · ${finalFps}fps · ${finalFrames}프레임 · 재생 ${finalDuration.toFixed(1)}초 (생성 ${(elapsedMs / 1000).toFixed(1)}초)`,
          videoUrl,
          mimeType,
          width: finalWidth,
          height: finalHeight,
          fps: finalFps,
          frameCount: finalFrames,
          durationSec: finalDuration,
          nativePath: polled.filePath,
          fileName,
          galleryItemId,
          seed: safeParams.seed,
          model: bundle.displayName,
          elapsedMs,
        };
      }

      if (status === 'cancelled') {
        return {
          ok: false,
          ready: true,
          status: 'cancelled',
          mode: 'local',
          message: '영상 생성을 중단했습니다.',
        };
      }

      if (status === 'failed') {
        const errMsg = polled.error?.message || diag?.crashReason || '로컬 영상 생성에 실패했습니다.';
        throw new Error(errMsg);
      }

      const stage = diag?.stage || polled.progress?.stage || 'generating';
      let pct = 22;
      let phaseText = '영상 프레임 생성 중…';
      if (stage === 'conditioning') {
        pct = 20;
        phaseText = '텍스트·참조 이미지 인코딩 중…';
      } else if (stage === 'vae_decode') {
        pct = 92;
        phaseText = '영상 프레임 디코딩 및 인코딩 중…';
      } else if (step && totalSteps > 0) {
        pct = Math.min(90, 24 + Math.round((step / totalSteps) * 66));
        phaseText = `영상 샘플링 중 (${step}/${totalSteps})`;
      }

      emit(phaseText, pct, {
        step,
        totalSteps,
        stage,
        ...(polled.preview?.b64_json && !polled.preview.unchanged
          ? { previewDataUrl: `data:image/png;base64,${polled.preview.b64_json}` }
          : {}),
      });

      await sleep(700);
    }
  } catch (err) {
    const isAbort =
      ac.signal.aborted || (err instanceof DOMException && err.name === 'AbortError');
    if (isAbort) {
      return {
        ok: false,
        ready: true,
        status: 'cancelled',
        mode: 'local',
        message: '영상 생성을 중단했습니다.',
      };
    }
    return {
      ok: false,
      ready: true,
      status: 'error',
      mode: 'local',
      message: err instanceof Error ? err.message : '로컬 영상 생성 중 오류가 발생했습니다.',
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    req.signal?.removeEventListener('abort', onExternalAbort);
    if (activeLocalVideoAbort === ac) {
      activeLocalVideoAbort = null;
      activeLocalVideoCancelCtx = null;
    }
    if (keepAliveSet) {
      void KoraOnDevice.setKeepAliveWorkloadState?.({ imageActive: false }).catch(() => undefined);
    }
  }
}
