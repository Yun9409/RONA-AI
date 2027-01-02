import type {
  CharacterVoiceProfile as CoreCharacterVoiceProfile,
  ElevenLabsAccountVoiceItem,
  ElevenLabsModelChoice,
  ExternalCloneApiFormatChoice,
  SpeechQuoteFilterChoice,
  SttProviderChoice,
  TtsProviderChoice as CoreTtsProviderChoice,
  VoiceRoutingConfig as CoreVoiceRoutingConfig,
} from '@rona/core-ai';

export type TtsProviderChoice = CoreTtsProviderChoice;

export interface CharacterVoiceProfile extends Omit<CoreCharacterVoiceProfile, 'mode'> {
  mode: 'inherit' | 'cloned_voice' | 'preset_voice' | 'custom_voice' | 'elevenlabs_direct';
  customVoiceSpeaker?: string;
  customVoiceInstruction?: string;
}

export interface VoiceRoutingConfig extends Omit<CoreVoiceRoutingConfig, 'ttsProvider'> {
  ttsProvider: TtsProviderChoice;
  /** Minimum streamed characters before auto-TTS starts speaking (default: 30) */
  minStreamCharsBeforeTts?: number;
  /** Global fallback cloned PC voice bank ID when a character profile has no explicit voice IDs */
  defaultClonedVoiceBankId?: string;
  /** Global fallback cloned local IndexedDB voice blob ID when a character profile has no explicit voice IDs */
  defaultClonedLocalVoiceBlobId?: string;
  /** Global fallback cloned voice display name */
  defaultClonedVoiceName?: string;
  /** Global fallback cloned voice reference transcript */
  defaultClonedPromptText?: string;
}

export interface SavedEngineCombo {
  id: string;
  name: string;
  runtimeMode: 'device' | 'pc' | 'cloud';
  localModelId?: string;
  pcLlmModelId?: string;
  cloudModelName?: string;
  mmprojModelId?: string;
  presetId?: string;
  imageModelId?: string;
  personaId?: string;
  updatedAt: string;
}

export type {
  ElevenLabsAccountVoiceItem,
  ElevenLabsModelChoice,
  ExternalCloneApiFormatChoice,
  SpeechQuoteFilterChoice,
  SttProviderChoice,
};

export type AppTab =
  | 'home'
  | 'apps'
  | 'personas'
  | 'store'
  | 'risu'
  | 'chat'
  | 'group'
  | 'ltm'
  | 'image'
  | 'sd_studio'
  | 'webui'
  | 'workshop'
  | 'rpgmaker'
  | 'locale'
  | 'media'
  | 'asset_studio'
  | 'tag_dict'
  | 'models'
  | 'model_hub'
  | 'aicore'
  | 'presets'
  | 'agents'
  | 'server_hub'
  | 'hw_accel'
  | 'settings'
  | 'pack';

export type ModelFormat =
  | 'GGUF'
  | 'LITERT'
  | 'TFLITE'
  | 'ONNX'
  | 'SAFETENSORS'
  | 'QNN'
  | 'CKPT'
  | 'BIN'
  | 'gguf'
  | 'litert'
  | 'tflite'
  | 'onnx'
  | 'safetensors'
  | 'qnn';

export type QuantType =
  | 'Q4_K_M'
  | 'Q4_0'
  | 'MXFP4'
  | 'Q5_K_M'
  | 'Q8_0'
  | 'IQ4_XS'
  | 'W4A16'
  | 'INT4'
  | 'FP8'
  | 'FP16'
  | 'BF16';

export type ImageBaseArch =
  | 'LLM'
  | 'Flux 2 Pro / Dev'
  | 'Flux 2 Klein 4B'
  | 'Flux 2 Klein 9B'
  | 'Flux 1 Dev/Schnell'
  | 'Chroma / Radiance'
  | 'Qwen Image 2.1'
  | 'Qwen Image'
  | 'Z-Image Turbo'
  | 'SDXL / Illustrious'
  | 'SD 3.5'
  | 'SDXL'
  | 'SD 1.5'
  | 'SD1.5'
  | 'Wan 2.2 Turbo'
  | 'Wan 2.2 14B'
  | 'LTX-2.5'
  | 'LTX-2'
  | 'Ovis / HiDream'
  | 'Krea 2'
  | 'MOSS'
  | 'MiniMax H3'
  | 'Neodragon';

export type LocalLlmEngine = 'llama.cpp' | 'litert';

export type KvCacheQuantType =
  | 'f16'
  | 'bf16'
  | 'q8_0'
  | 'q5_1'
  | 'q5_0'
  | 'q4_1'
  | 'q4_0'
  | 'iq4_nl'
  | 'f32';

export type ChatTemplatePreset =
  | 'auto'
  | 'chatml'
  | 'llama3'
  | 'gemma'
  | 'deepseek3'
  | 'mistral-v3'
  | 'command-r'
  | 'phi3'
  | 'phi4'
  | 'zephyr'
  | 'vicuna'
  | 'custom';

export type ImageBackendMode =
  | 'sd'
  | 'openrouter'
  | 'novelai'
  | 'forge'
  | 'comfyui'
  | 'custom_api';

export interface SavedComfyWorkflow {
  id: string;
  name: string;
  workflowJson: string;
  updatedAt: string;
}

export type CustomImageApiProtocol =
  | 'openai_images'
  | 'chat_multimodal'
  | 'sdapi'
  | 'gemini_rest';

export interface CustomApiEndpointPreset {
  id: string;
  name: string;
  baseUrl: string;
  modelName: string;
  protocol?: CustomImageApiProtocol;
  extraHeadersJson?: string;
}

export interface ActiveLoraItem {
  id: string;
  name: string;
  weight: number;
  filePath?: string;
  enabled?: boolean;
}

export type SdTriState = 'default' | 'on' | 'off';
export type SdModelRuntimeTag = 'downloaded' | 'gpu' | 'cpu' | 'npu' | 'cloud';
export type SdModelKind = 'checkpoint' | 'dit' | 'api';
export type SdDitArch =
  | 'moss'
  | 'anima_qwen'
  | 'flux'
  | 'sd3'
  | 'wan'
  | 'z_image'
  | 'other_dit';
export type SdCheckpointArch = 'sdxl' | 'sd15';
export type SdLoraApplyMode = 'default' | 'auto' | 'immediately' | 'at_runtime';
export type SdTaeDecodeMode = 'preview_only' | 'fast_decode';

export interface SdApiBodyTemplatePreset {
  id: string;
  name: string;
  templateJson: string;
}

export interface SdEmbeddingItem {
  id: string;
  name: string;
  path?: string;
}

export type SdModelVariantTag = 'base' | 'sft';

export interface SdModelConfig {
  id: string;
  name: string;
  kind: SdModelKind;
  ditArch?: SdDitArch;
  checkpointArch?: SdCheckpointArch;
  /** Optional explicit model variant distinction ('base' vs 'sft'). */
  modelVariant?: SdModelVariantTag;
  tags: string[];
  runtimeTags: SdModelRuntimeTag[];
  downloaded?: boolean;
  description?: string;
  apiEndpoint?: string;
  apiKey?: string;
  apiModelName?: string;
  apiBodyTemplate?: string;
  apiBodyTemplatePresetId?: string;

  // Model files
  checkpointPath?: string;
  diffusionModelPath?: string;
  highNoiseDiffusionModelPath?: string;
  uncondDiffusionModelPath?: string;
  vaePath?: string;
  audioVaePath?: string;
  taePath?: string;
  taeDecodeMode?: SdTaeDecodeMode;

  // Text & Vision Encoders
  clipLPath?: string;
  clipGPath?: string;
  t5xxlPath?: string;
  llmPath?: string;
  llmVisionPath?: string;
  embeddingsConnectorsPath?: string;
  clipVisionPath?: string;
  tokenizerPath?: string;

  // LoRAs & Embeddings
  pinnedLoras?: ActiveLoraItem[];
  loraApplyMode?: SdLoraApplyMode;
  embeddings?: SdEmbeddingItem[];

  // Adapters
  controlNetPath?: string;
  ipAdapterPath?: string;
  photoMakerPath?: string;
  pulidPath?: string;
  motionModulePath?: string;

  // Runtime & Devices
  backend?: string;
  devices?: string;
  vramBudgetMb?: number;
  autoFit?: SdTriState;
  cpuThreads?: number;

  // Precision & Format
  weightType?: string;
  prediction?: string;
  vaeFormat?: string;
  rngType?: string;
  tensorTypeRules?: string;

  // Performance & Memory
  flashAttn?: SdTriState;
  mmap?: SdTriState;
  offloadParamsToCpu?: SdTriState;
  keepClipOnCpu?: SdTriState;
  keepControlNetOnCpu?: SdTriState;
  keepVaeOnCpu?: SdTriState;
  diffusionFlashAttn?: SdTriState;
  vaeTilingDefault?: SdTriState;
  extraLoadArgs?: string;
}

export interface SdHiresFixConfig {
  enabled: SdTriState;
  upscaler?: string;
  upscalerModel?: string;
  scale?: number;
  width?: number;
  height?: number;
  steps?: number;
  denoisingStrength?: number;
  tileSize?: number;
  customSigmas?: string;
}

export interface SdGenerationOptionsConfig {
  clipSkip?: number;
  seamlessH: SdTriState;
  seamlessV: SdTriState;
  batchCount?: number;
}

export interface SdAdvancedSamplingConfig {
  imageCfgScale?: number;
  eta?: number;
  flowShift?: number;
  autoFlowShift?: boolean;
  timestepShift?: number;
  customSigmas?: string;
  extraArgs?: string;
}

export interface SdSlgConfig {
  scale?: number;
  skipLayers?: string;
  layerStart?: number;
  layerEnd?: number;
}

export interface SdControlNetConfig {
  strength?: number;
  canny: SdTriState;
  ipAdapterScale?: number;
}

export interface SdPhotoMakerConfig {
  idImagesPath?: string;
  styleStrength?: number;
  styleRatio?: number;
  normalizeInput: SdTriState;
}

export interface SdPulidConfig {
  weight?: number;
  startAt?: number;
  endAt?: number;
  mode?: string;
}

export interface SdVaeTilingConfig {
  enabled: SdTriState;
  tileSizeX?: number;
  tileSizeY?: number;
  targetOverlap?: number;
  relSizeX?: number;
  relSizeY?: number;
}

export interface SdStepCacheConfig {
  mode?: string;
  reuseThreshold?: number;
  startPercent?: number;
  endPercent?: number;
  errorDecayRate?: number;
  relativeL1Threshold?: number;
  maxCachedSteps?: number;
  fnComputeBlocks?: number;
  bnComputeBlocks?: number;
  residualDiffThreshold?: number;
  maxWarmupSteps?: number;
  maxContinuousCachedSteps?: number;
  scmMask?: string;
  scmPolicy?: string;
  spectrumW?: number;
  spectrumM?: number;
  spectrumLam?: number;
  spectrumWindow?: number;
  spectrumFlex?: number;
  spectrumStopPercent?: number;
  allowLowStepCache?: boolean;
}

export interface SdSharedStoragePaths {
  modelsDir: string;
  vaeDir: string;
  lorasDir: string;
}

export interface SdModelWorkState {
  prompt: string;
  negativePrompt: string;
  promptPrefixId?: string;
  promptPrefixText: string;
  promptNegativePrefixText?: string;
  width: number;
  height: number;
  steps: number;
  cfgScale: number;
  distilledCfg: number;
  denoisingStrength: number;
  sampler: string;
  scheduler: string;
  seed: number;
  clipSkip?: number;
  vaeTileSize?: number;
  autoUpscale: boolean;
  autoUpscaleScale: number;
  hiresFix: SdHiresFixConfig;
  generationOptions: SdGenerationOptionsConfig;
  advancedSampling: SdAdvancedSamplingConfig;
  slg: SdSlgConfig;
  controlNet: SdControlNetConfig;
  photoMaker: SdPhotoMakerConfig;
  pulid: SdPulidConfig;
  vaeTiling: SdVaeTilingConfig;
  stepCache: SdStepCacheConfig;
  loras: ActiveLoraItem[];
  updatedAt?: string;
}

export interface LoraMetadataEntry {
  triggerWords: string[];
  recommendedStrength?: number;
  baseModel?: string;
  modelVariant?: SdModelVariantTag;
  displayName?: string;
  notes?: string;
  sourceUrl?: string;
  updatedAt?: string;
}

export interface SdStudioSettings {
  models: SdModelConfig[];
  selectedModelId: string;
  autoUpscale: boolean;
  autoUpscaleScale: number;
  showDiffusionProcess: boolean;
  previewStride: number;
  sharedPaths: SdSharedStoragePaths;
  hiresFix: SdHiresFixConfig;
  generationOptions: SdGenerationOptionsConfig;
  advancedSampling: SdAdvancedSamplingConfig;
  slg: SdSlgConfig;
  controlNet: SdControlNetConfig;
  photoMaker: SdPhotoMakerConfig;
  pulid: SdPulidConfig;
  vaeTiling: SdVaeTilingConfig;
  stepCache: SdStepCacheConfig;
  apiBodyTemplatePresets?: SdApiBodyTemplatePreset[];
  sdPerModelSettings?: Record<string, SdModelWorkState>;
}

export type GallerySourceType = 'webui' | 'chat' | 'import';

export interface GeneratedImageItem {
  id: string;
  dataUrl: string;
  mediaType?: 'image' | 'video';
  mimeType?: string;
  thumbnailDataUrl?: string;
  durationSec?: number;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  steps: number;
  cfgScale: number;
  sampler: string;
  scheduler?: string;
  stepCacheMode?: string;
  seed: number;
  model: string;
  loras?: string[];
  backend: ImageBackendMode;
  source?: GallerySourceType;
  fileName?: string;
  nativePath?: string;
  mediaUri?: string;
  sourceUrl?: string;
  contentHash?: string;
  fileSize?: number;
  /** Cached fingerprint of the full dataUrl (set when the heavy Base64 is stripped from list records). */
  dataUrlFingerprint?: string;
  /** True when this list record omits the full Base64 dataUrl (load via loadFullGalleryImageById). */
  hasFullDataUrl?: boolean;
  createdAt: string;
}

export interface LocalModel {
  id: string;
  name: string;
  fileName: string;
  /** Real Android filesystem path (e.g. /storage/emulated/0/Download/gemma-4-E2B-it-gpu.litertlm) */
  filePath?: string;
  category: 'llm' | 'image' | 'video' | 'lora' | 'vae' | 'encoder';
  format: ModelFormat;
  engine: 'llama.cpp' | 'litert' | 'qnn' | 'forge' | 'comfyui' | 'external';
  baseArch: ImageBaseArch;
  quantization: QuantType;
  sizeMB: number;
  originalSizeMB?: number;
  sharedBaseGroup?: string;
  addedAt: string;
  source: 'local' | 'huggingface' | 'civitai' | 'converted';
  thumbnail?: string;
  notes?: string;
  metadata?: {
    tensorCount?: number;
    architecture?: string;
    contextLength?: number;
  };
  turboLora?: {
    name: string;
    steps: 4 | 8;
    strength: number;
  };
}

export type LorebookCategory =
  | 'character'
  | 'location'
  | 'faction'
  | 'event'
  | 'rule'
  | 'general';

export interface LorebookEntry {
  id: string;
  name: string;
  keys: string[];
  aliases?: string[];
  category?: LorebookCategory;
  content: string;
  enabled: boolean;
  insertionOrder: number;
  caseSensitive?: boolean;
  selective?: boolean;
  secondaryKeys?: string[];
  constant?: boolean;
  alwaysActive?: boolean;
  useRegex?: boolean;
  activationPercent?: number;
  folder?: string;
}

export interface LorebookSettings {
  scanDepth: number;
  tokenBudget: number;
  recursiveScanning: boolean;
  fullWordMatching: boolean;
}

export interface UserPersona {
  id: string;
  name: string;
  /** Memo shown in UI picker to distinguish same-name personas; NEVER sent to LLM */
  memo: string;
  description: string;
  updatedAt: string;
}

export interface RegexScript {
  id: string;
  name: string;
  phase: 'editinput' | 'editoutput' | 'editdisplay' | 'editprocess';
  pattern: string;
  flags: string;
  replacement: string;
  enabled: boolean;
}

export type ExtendedRegexScriptPhase = RegexScript['phase'] | 'regenerate';

export interface CharxAsset {
  name: string;
  alias?: string;
  uri?: string;
  /** MIME type such as 'image/png', 'image/webp', 'audio/mpeg', 'video/webm' */
  type: string;
  ext?: string;
  dataUrl: string;
  prompt?: string;
  updatedAt?: string;
}

export type PresetToggleKind =
  | 'boolean'
  | 'select'
  | 'text'
  | 'number'
  | 'divider'
  | 'group'
  | 'caption';

export interface PresetToggle {
  id: string;
  key: string;
  label: string;
  group: string;
  enabled: boolean;
  promptSnippet: string;
  promptBlockId?: string;
  kind?: PresetToggleKind;
  options?: string[];
  value?: string;
  multiSelect?: boolean;
  hasPlusOption?: boolean;
  description?: string;
}

export type RisuTriggerMode =
  | 'start'
  | 'manual'
  | 'output'
  | 'input'
  | 'display'
  | 'request';

export interface RisuTriggerCondition {
  type: string;
  var?: string;
  value?: string;
  operator?: string;
  type2?: string;
  depth?: number;
  match_type?: string;
  [key: string]: unknown;
}

export interface RisuTriggerEffect {
  type: string;
  indent?: number;
  var?: string;
  value?: string;
  valueType?: string;
  operator?: string;
  code?: string;
  trigger?: string;
  [key: string]: unknown;
}

export interface RisuTriggerScript {
  id?: string;
  comment: string;
  type: RisuTriggerMode;
  conditions: RisuTriggerCondition[];
  effect: RisuTriggerEffect[];
  lowLevelAccess?: boolean;
}

export interface RisuModule {
  id: string;
  name: string;
  description: string;
  namespace?: string;
  version?: string;
  priority?: number;
  enabledGlobally: boolean;
  lorebook: LorebookEntry[];
  regexScripts: RegexScript[];
  triggerscripts?: RisuTriggerScript[];
  backgroundHTML: string;
  customModuleToggle?: string;
  toggles?: PresetToggle[];
  toggleValues?: Record<string, string>;
  assets?: CharxAsset[];
  hideIcon?: boolean;
  lowLevelAccess?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CharacterCard {
  id: string;
  spec: 'charx' | 'chara_card_v3' | 'chara_card_v2' | 'risum';
  name: string;
  nickname?: string;
  subtitle: string;
  creator: string;
  creatorNotes?: string;
  version: string;
  avatar: string;
  description: string;
  personality: string;
  scenario: string;
  firstMessage: string;
  alternateGreetings: string[];
  mesExample: string;
  systemPrompt: string;
  postHistoryInstructions: string;
  replaceGlobalNote?: string;
  additionalText?: string;
  depthPrompt?: {
    depth: number;
    prompt: string;
  };
  defaultVariables?: string;
  tags: string[];
  lorebook: LorebookEntry[];
  loreSettings?: LorebookSettings;
  regexScripts: RegexScript[];
  triggerscripts?: RisuTriggerScript[];
  assets: CharxAsset[];
  backgroundHTML?: string;
  risuVars?: Record<string, string>;
  customModuleToggle?: string;
  customModuleToggleSpec?: string;
  moduleToggles?: PresetToggle[];
  moduleToggleValues?: Record<string, string>;
  /** Image-generation-only fixed physical appearance (excluded from chat LLM prompts). */
  visualAppearance?: string;
  /** Image-generation-only manual-switch outfit list (excluded from chat LLM prompts). */
  visualOutfits?: CharacterVisualOutfit[];
  /** Currently selected outfit ID in visualOutfits, or '__none__' when omitted. */
  activeOutfitId?: string;
  /** Optional 1:1 focal crop position & zoom for non-square character avatars. */
  avatarPosition?: CharacterAvatarPosition;
  /** Optional per-character ComfyUI API workflow JSON (overrides global workflow when present). */
  comfyWorkflowJson?: string;
  comfyWorkflowName?: string;
  comfyPromptMode?: CharacterComfyPromptMode;
  /** Non-destructive per-node overrides for model/CLIP/VAE loaders and LoRA nodes. */
  comfyWorkflowOverrides?: ComfyWorkflowOverrides;
  largePortrait?: boolean;
  removedQuotes?: boolean;
  hideAllImages?: boolean;
  /** Allow isolated `<script>` execution inside `sandbox="allow-scripts"` iframe (default false). */
  allowCardScripts?: boolean;
  maxHistoryMessages?: number;
  /** Optional linked shared worldview ID (used in Workshop & 1:1 Chat RAG) */
  worldviewId?: string;
  responseLang: '한국어' | 'English' | '日本語' | '简体中文' | 'Français' | '자동 (원문 유지)';
  auxStatusMode: 'aux' | 'main' | 'off';
  /** Per-character Korean TTS & ElevenLabs zero-shot voice cloning profile */
  voiceProfile?: CharacterVoiceProfile;
  /** Optional per-emotion expression portrait images (persisted independently in IDB) */
  expressionImages?: Record<string, CharacterExpressionImage>;
  /** Per-expression deletion tombstones (emotionKey -> epoch ms) to prevent sync resurrection */
  deletedExpressionTombstones?: Record<string, number>;
  /** Per-scene asset deletion tombstones (normalized asset key -> epoch ms) to prevent sync resurrection */
  deletedAssetTombstones?: Record<string, number>;
  /** Optional per-emotion voice sample overrides (single default voice works when omitted) */
  emotionVoiceSamples?: Record<string, CharacterEmotionVoiceSample>;
  /** Optional per-character RisuAI module activation overrides */
  enabledModuleIds?: string[];
  disabledModuleIds?: string[];
  updatedAt?: string;
}

export interface CharacterExpressionImage {
  emotionKey: string;
  dataUrl: string;
  label?: string;
  prompt?: string;
  expressionTags?: string;
  seed?: number;
  galleryItemId?: string;
  updatedAt: string;
}

export interface CharacterEmotionVoiceSample {
  emotionKey: string;
  localVoiceBlobId?: string;
  voiceBankId?: string;
  sampleLabel?: string;
  promptText?: string;
  updatedAt?: string;
}

export interface ChatEmotionState {
  key: string;
  /** 0.1..1.0 */
  intensity: number;
  source?: 'tag' | 'fallback';
  updatedAt?: number;
}

export interface CharacterAvatarPosition {
  x: number;
  y: number;
  scale?: number;
}

export type CharacterComfyPromptMode = 'append' | 'replace';

export interface ComfyPowerLoraSlotOverride {
  id: string;
  on: boolean;
  lora: string;
  /** Unlimited strength (never clamped; e.g. -15, +15) */
  strength: number;
  /** Optional separate CLIP strength (rgthree strengthTwo); omitted when unified */
  strengthTwo?: number;
}

export interface ComfySingleLoraOverride {
  enabled: boolean;
  lora: string;
  /** Remembered active model strength even when enabled === false (unlimited, never clamped) */
  strength: number;
  /** Remembered active CLIP strength if node has strength_clip (unlimited, never clamped) */
  strengthClip?: number;
}

export interface ComfyStackLoraSlotOverride {
  index: number;
  enabled: boolean;
  lora: string;
  /** Unlimited model strength (never clamped) */
  strength: number;
  /** Unlimited CLIP strength when stack slot supports it (never clamped) */
  strengthClip?: number;
}

export interface ComfyWorkflowOverrides {
  /** Model / CLIP / VAE loader field overrides: nodeId -> inputKey -> verbatim filename */
  modelInputs?: Record<string, Record<string, string>>;
  /** Pattern (A): Dynamic object-slot LoRA nodes (Power Lora Loader (rgthree) etc.) */
  powerLoras?: Record<string, ComfyPowerLoraSlotOverride[]>;
  /** Pattern (B): Standard single LoRA nodes (LoraLoader, LoraLoaderModelOnly etc.) */
  singleLoras?: Record<string, ComfySingleLoraOverride>;
  /** Pattern (C): Multi-slot stack LoRA nodes (CR LoRA Stack, LoraLoaderStack etc.) */
  stackLoras?: Record<string, Record<number, ComfyStackLoraSlotOverride>>;
}

export interface CharacterVisualOutfit {
  id: string;
  name: string;
  prompt: string;
}

export interface RisuPromptBlock {
  id: string;
  name: string;
  role: string;
  type?: string;
  content: string;
  enabled: boolean;
}

export interface PresetSamplingOverrides {
  temperature?: number;
  topP?: number;
  topK?: number;
  minP?: number;
  repeatPenalty?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  maxTokens?: number;
  maxContext?: number;
}

export interface RisuPreset {
  id: string;
  name: string;
  sourceFormat: 'risup' | 'risupreset' | 'json';
  description: string;
  systemTemplate: string;
  postHistory: string;
  jailbreakPrompt?: string;
  prefill?: string;
  toggles: PresetToggle[];
  customToggleSpec?: string;
  toggleValues?: Record<string, string>;
  promptBlocks?: RisuPromptBlock[];
  regexScripts: RegexScript[];
  samplingOverrides?: PresetSamplingOverrides;
  originalSamplingOverrides?: PresetSamplingOverrides;
  updatedAt?: string;
}

export type ExtractedImageSourceFormat = 'comfyui' | 'a1111' | 'novelai' | 'unknown';

export interface ExtractedImageModel {
  name: string;
  role: 'checkpoint' | 'unet' | 'clip' | 'vae' | 'model';
  nodeId?: string;
  inputKey?: string;
  classType?: string;
}

export interface ExtractedImageLora {
  name: string;
  strength: number;
  strengthClip?: number;
  enabled: boolean;
  hash?: string;
}

export interface ExtractedImageMeta {
  hasMetadata: boolean;
  sourceFormat: ExtractedImageSourceFormat;
  positivePrompt: string;
  rawPositivePrompt?: string;
  negativePrompt: string;
  model?: string;
  models: ExtractedImageModel[];
  loras: ExtractedImageLora[];
  width?: number;
  height?: number;
  steps?: number;
  cfgScale?: number;
  sampler?: string;
  scheduler?: string;
  seed?: number;
}

export type VisionImageStyleCategory =
  | 'photorealistic'
  | '2d_anime'
  | 'semi_realistic'
  | '3d_cg'
  | 'oil_painting'
  | 'watercolor'
  | 'pixel_art'
  | 'other';

export type VisionAspectRatio = 'portrait' | 'landscape' | 'square';

export interface VisionReversePromptResult {
  styleCategory: VisionImageStyleCategory;
  styleLabel: string;
  positivePrompt: string;
  negativePrompt: string;
  aspectRatio: VisionAspectRatio;
  suggestedWidth: number;
  suggestedHeight: number;
  appliedUserHint?: string;
  analyzedByModel?: string;
  analyzedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  /** Optional reasoning / <think> trace kept separate from character dialogue */
  thinking?: string;
  createdAt: string;
  /** Millisecond creation timestamp for LWW message sync */
  timestamp?: number;
  /** Millisecond edit timestamp for LWW message sync */
  updatedAt?: number;
  modelUsed?: string;
  greetingIndex?: number;
  attachedImage?: string;
  /** Extracted generation metadata from the original image file before any resizing */
  imageMeta?: ExtractedImageMeta;
  /** Vision LLM reverse-prompt analysis when metadata was absent */
  visionAnalysis?: VisionReversePromptResult;
  /** PocketRisu per-message context exclusion (still shown in UI, skipped from LLM prompt) */
  disabled?: boolean;
  /** Parsed emotion signal for this assistant turn */
  emotion?: ChatEmotionState;
  statusCard?: {
    location: string;
    time: string;
    mood: string;
    note: string;
    affinity: number;
  };
}

/**
 * PocketRisu-compatible per-character Chat Session (`character.chats[]`)
 */
export interface ChatSession {
  id: string;
  name: string;
  updatedAt: string;
  messages: ChatMessage[];
  /** Author's Note (`chat.note` in PocketRisu) */
  authorNote: string;
  /** Depth from end of chat where Author's Note is injected (0 = right after last message) */
  authorNoteDepth: number;
  /** Long-term memory / HypaMemory summary block */
  memorySummary: string;
  /** Exclude first greeting from prompt context while keeping it visible in UI */
  firstMessageDisabled?: boolean;
  /** Per-chat CBS variable state (`chat.scriptstate` in PocketRisu) */
  scriptState?: Record<string, string>;
  bindedPersonaId?: string;
  bindedPresetId?: string;
  /** Number of non-system turns already crystallized into LTM */
  ltmLastSummarizedCount?: number;
  /** Per-message deletion tombstones (`msgId -> deletedAtMs`) for LWW sync */
  deletedMessages?: Record<string, number>;
  /** Conversation clear cutoff timestamp (ms) for LWW sync */
  clearedBeforeTs?: number;
  /** Emotional continuity state carried from the previous assistant turn */
  lastEmotion?: ChatEmotionState;
  /** Optional per-chat RisuAI module activation overrides */
  enabledModuleIds?: string[];
  disabledModuleIds?: string[];
  /** Optional per-chat override for isolated `<script>` execution (default false). */
  allowCardScripts?: boolean;
}

export type ChatColorPresetId =
  | 'risu_classic'
  | 'risu_mono'
  | 'risu_warm'
  | 'risu_light'
  | 'custom';

export interface ChatColorPalette {
  /** Plain narration text color (empty string = theme default) */
  plainColor: string;
  /** *asterisk* action / narration color */
  asteriskColor: string;
  /** Render *asterisk* spans in italic */
  asteriskItalic: boolean;
  /** "double quote" dialogue color */
  doubleQuoteColor: string;
  /** 'single quote' thought / inner voice color */
  singleQuoteColor: string;
  /** **bold** emphasis color (empty string = theme default) */
  boldColor?: string;
}

export interface ChatTextColorSettings {
  enabled: boolean;
  /** Selected dual-theme preset identifier ('custom' when manually edited) */
  presetId?: ChatColorPresetId;
  /** Plain narration text color (empty string = theme default) */
  plainColor: string;
  /** *asterisk* action / narration color */
  asteriskColor: string;
  /** Render *asterisk* spans in italic */
  asteriskItalic: boolean;
  /** "double quote" dialogue color */
  doubleQuoteColor: string;
  /** 'single quote' thought / inner voice color */
  singleQuoteColor: string;
  /** **bold** emphasis color (empty string = inherit) */
  boldColor?: string;
  /** Optional independent light-mode custom palette */
  lightColors?: ChatColorPalette;
  /** Optional independent dark-mode custom palette */
  darkColors?: ChatColorPalette;
  /** Also colorize user-sent messages */
  applyToUserMessages: boolean;
}

export type ActiveLlmRuntime = 'api' | 'llama_native' | 'litert_native' | 'aicore';
export type AuxiliaryTaskKind = 'ltm' | 'scene_prompt' | 'utility';
export type AuxiliaryEngineChoice =
  | 'main'
  | 'aicore'
  | 'local_model'
  | 'api'
  | 'mlkit_summarization';

export type MlKitGenAiFeatureId =
  | 'prompt'
  | 'agent'
  | 'speech_recognition'
  | 'speech_translation'
  | 'text_to_speech'
  | 'image_description'
  | 'summarization'
  | 'proofreading'
  | 'rewriting'
  | 'embedding';

export type MlKitFeatureAvailabilityStatus =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable'
  | 'sdk_unavailable';

export type MlKitRewriteTone =
  | 'rephrase'
  | 'friendly'
  | 'professional'
  | 'shorten'
  | 'elaborate'
  | 'emojify';

export type MlKitAgentToolId =
  | 'search_lorebook'
  | 'search_ltm'
  | 'search_knowledge_docs'
  | 'prepare_scene_prompt'
  | 'search_worldview_lore'
  | 'web_search'
  | 'read_webpage';

export interface MlKitCustomSlotModel {
  name: string;
  path: string;
  sizeBytes?: number;
  format?: string;
  registeredAt: number;
}

export interface MlKitGenAiSettings {
  enabled: boolean;
  disabledFeatures: MlKitGenAiFeatureId[];
  /** Cross-package assignable list of disabled MlKitAgentToolId entries */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  disabledAgentTools?: MlKitAgentToolId[] & any;
  enableAgentToolsInChat: boolean;
  enableSemanticGallerySearch: boolean;
  enableSemanticRagRerank: boolean;
  preferredSpeechLocale?: string;
  preferredTtsVoice?: string;
  preferredTtsRate?: number;
  preferredTtsPitch?: number;
  customFeatureModels?: Partial<Record<MlKitGenAiFeatureId, MlKitCustomSlotModel>>;
}

export type CustomAgentEngineMode = 'inherit' | 'aicore' | 'local' | 'api';

export interface KoraCustomSkill {
  id: string;
  name: string;
  category?: string;
  description: string;
  trigger: string;
  instructions: string;
  enabled: boolean;
  sourceFileName?: string;
  updatedAt: string;
}

export interface KoraCustomAgent {
  id: string;
  name: string;
  icon: string;
  description: string;
  systemPrompt: string;
  engineMode: CustomAgentEngineMode;
  localModelId?: string;
  toolIds: MlKitAgentToolId[];
  skillIds: string[];
  temperature?: number;
  updatedAt: string;
}

export interface AuxiliaryRouteSlot {
  engine: AuxiliaryEngineChoice;
  localModelId?: string;
}

export interface AuxiliaryModelRouting {
  ltm: AuxiliaryRouteSlot;
  scenePrompt: AuxiliaryRouteSlot;
  utility: AuxiliaryRouteSlot;
  /** Automatically unload main local LLM when RAM is tight or below threshold (default: true) */
  autoRamGuard: boolean;
  /** Free RAM threshold in GB below which exclusive unload is enforced (default: 3.5) */
  ramThresholdGB: number;
  /** Idle seconds before auxiliary model is automatically unloaded from RAM (default: 15, 0 = immediate) */
  auxIdleUnloadSec: number;
  /** Allow keeping main local model loaded when calling system AICore if free RAM >= threshold (default: true) */
  allowAiCoreCoexistWhenRamHigh: boolean;
}

export type AppThemeMode = 'system' | 'dark' | 'light';
export type AppColorPalette = 'arona' | 'plana';
export type AppLanguage = 'ko' | 'en' | 'ja' | 'zh' | 'fr';

export type PromptRefineEngineMode =
  | 'chat_room'
  | 'aicore'
  | 'local_main'
  | 'remote_api';

export interface ImagePrefixPreset {
  id: string;
  label: string;
  prefix: string;
  negativePrefix?: string;
}

export type LlamaMoeMode = 'auto' | 'all_cpu' | 'partial_cpu' | 'off';

export type EmbeddingProviderChoice =
  | 'auto_korean_best'
  | 'pc_bge_m3'
  | 'ondevice_embedding_gemma'
  | 'mlkit_embedding'
  | 'openai_compatible_embedding'
  | 'lexical_only';

export interface EmbeddingRoutingConfig {
  enabled: boolean;
  provider: EmbeddingProviderChoice;
  pcModelId?: string;
  customEndpointUrl?: string;
  customModelName?: string;
  customApiKey?: string;
}

export interface EngineSettings {
  theme: AppThemeMode;
  /** Signature aurora color palette: 'arona' (sky blue & indigo) or 'plana' (rose pink & violet) */
  themePalette?: AppColorPalette;
  /** App-wide UI language (default: 'ko') */
  language: AppLanguage;
  /** Preferred backend for [✨ AI 다듬기 & 영문 번역] */
  promptRefineEngine?: PromptRefineEngineMode;
  /** Which LLM runtime is currently selected for chat */
  activeLlmRuntime: ActiveLlmRuntime;
  /** Currently active local model id (when using llama_native or litert_native) */
  activeLocalModelId: string;
  /** Preferred LiteRT-LM accelerator backend */
  liteRtBackend: 'npu' | 'gpu' | 'cpu';
  /** Dedicated LiteRT-LM maxNumTokens context window (4096..65536); falls back to contextSize when omitted */
  liteRtContextSize?: number;
  /** Enable Speculative Decoding / MTP on LiteRT-LM when supported (default: true) */
  liteRtSpeculativeDecoding?: boolean;
  /** Automatically unload resident local LLM weights from RAM when switching to remote API (default: true) */
  unloadLocalOnApiSwitch?: boolean;
  /** Task-specific auxiliary model routing & RAM-safe auto-swap preferences */
  auxiliaryModelRouting?: AuxiliaryModelRouting;
  /** Global toggles and feature controls for Android ML Kit GenAI APIs */
  mlKitGenAi?: MlKitGenAiSettings;
  /** Independent multi-engine Korean STT/TTS routing config (decoupled from ML Kit) */
  voiceRouting?: VoiceRoutingConfig;
  /** Independent unified Korean semantic embedding routing config (decoupled from ML Kit) */
  embeddingRouting?: EmbeddingRoutingConfig;
  /** Enable autonomous lorebook/LTM/scene tool calls by main LLM (default: true) */
  autonomousToolsEnabled?: boolean;
  /** Enable autonomous web search and webpage reading by main LLM (default: true) */
  autonomousWebSearchEnabled?: boolean;

  // OpenRouter / Custom OpenAI-compatible LLM API
  llmBaseUrl: string;
  llmModelName: string;
  llmAccessToken: string;
  llmFetchedModels: string[];
  llmExtraHeadersJson: string;
  customLlmApiPresets: CustomApiEndpointPreset[];
  /** Per-provider saved LLM API keys (openrouter, openai, gemini, anthropic, deepseek, groq, xai, custom...) */
  providerApiKeys?: Record<string, string>;
  rememberTokens: boolean;
  /** Optional ElevenLabs v3/v4 voice generation tuning & emotion audio tags */
  elevenLabsAudioTagsEnabled?: boolean;
  elevenLabsStability?: number;
  elevenLabsSimilarityBoost?: number;
  elevenLabsStyle?: number;

  // PC 서버(Server 모드) 연결 · 선택 모델
  /** 모바일/웹 환경에서 PC 서버 연동·동기화·모바일 노드 전체 기능 마스터 토글 (기본 true) */
  pcServerEnabled?: boolean;
  /** 모바일에서 AI 추론·모바일 노드 공유는 끄고 저장 데이터 동기화(/api/sync/*)만 활성화 */
  pcServerSyncOnly?: boolean;
  /** true 이면 채팅 LLM을 PC 서버로 보냅니다. 이때 activeLlmRuntime 은 항상 'api' 입니다. */
  pcServerLlmActive?: boolean;
  /** true 이면 이미지 생성을 PC 서버로 보냅니다. 이때 imageBackend 는 항상 'custom_api' 입니다. */
  pcServerImageActive?: boolean;
  pcServerBaseUrl?: string;
  pcServerAccessToken?: string;
  pcServerLlmModelId?: string;
  pcServerLlmModelLabel?: string;
  pcServerSdModelId?: string;
  pcServerSdModelLabel?: string;
  pcServerSdVaeId?: string;
  pcServerSdClipLId?: string;
  pcServerSdClipGId?: string;
  pcServerSdT5xxlId?: string;
  pcServerSdLlmEncoderId?: string;
  pcServerSdUpscalerModel?: string;

  // RONA Desktop 양방향 실행 타깃 (PC CUDA · 모바일 노드 · 외부 API)
  desktopLlmTarget?: 'pc_cuda' | 'mobile_node' | 'cloud_api';
  desktopImageTarget?: 'pc_cuda' | 'mobile_node' | 'remote_sd';
  desktopAuxTarget?: 'local_cuda' | 'mobile_node' | 'same_as_main';
  desktopAuxiliaryRoute?: boolean;
  mobileNodeLlmModelId?: string;
  mobileNodeSdModelId?: string;

  // Image Generation Studio (SD Studio, ComfyUI, Forge Neo, OpenRouter, NovelAI, Custom API)
  imageBackend: ImageBackendMode;
  activeLoras: ActiveLoraItem[];

  sdBaseUrl: string;
  sdModelName: string;
  sdStudio?: SdStudioSettings;
  openRouterImageBaseUrl: string;
  openRouterImageModel: string;
  novelAiBaseUrl: string;
  novelAiModel: string;
  forgeBaseUrl: string;
  forgeModelName: string;
  comfyBaseUrl: string;
  comfyModelName: string;
  comfyModelLoader: 'checkpoint' | 'unet';
  comfyClipName: string;
  comfyVaeName: string;
  comfyClipType: string;
  comfyCustomWorkflowJson: string;
  /** Multiple user-saved ComfyUI API workflows selectable from Chat & Image Studio */
  comfySavedWorkflows: SavedComfyWorkflow[];
  /** '' or '__last__' = auto-connect to ComfyUI's last-used workflow (/history); otherwise SavedComfyWorkflow.id */
  comfySelectedWorkflowId: string;
  /** Optional manual Positive node ID in ComfyUI API graph (empty = auto-detect) */
  comfyPositiveNodeId?: string;
  /** Keep workflow's original Negative prompt intact instead of overwriting from KORA (default: true) */
  comfyPreserveWorkflowNegative?: boolean;

  customImageApiUrl: string;
  customImageApiModel: string;
  customImageApiProtocol: CustomImageApiProtocol;
  customImageExtraHeadersJson: string;
  /** Centralized API keys managed exclusively in 설정 → 모델 · API */
  sdAccessToken: string;
  imageAccessToken: string;
  novelAiAccessToken: string;
  forgeAccessToken: string;
  comfyAccessToken: string;
  customImageAccessToken: string;
  hfToken: string;
  civitaiToken: string;

  imgWidth: number;
  imgHeight: number;
  imgSteps: number;
  imgCfgScale: number;
  imgDistilledCfg: number;
  imgSampler: string;
  imgScheduler: string;
  imgSeed: number;
  imgPromptPrefix: string;
  imgNegativePromptPrefix?: string;
  imgPromptSuffix?: string;
  imgPromptPrefixPresets?: ImagePrefixPreset[];
  imgPositivePrompt: string;
  imgNegativePrompt: string;
  imgDenoisingStrength: number;

  // RisuAI Chat Display, Persona, Text Output Colors & Component Auto-Update
  userPersonaName: string;
  renderRisuCustomUi: boolean;
  chatTextColors: ChatTextColorSettings;
  /** Auto-inject anti-user-impersonation rule into chat LLM system prompts (default: true) */
  preventUserImpersonation?: boolean;
  risuAutoUpdate: boolean;
  risuOtaManifestUrl: string;
  componentManifestUrl: string;

  // On-Device llama.cpp / LiteRT-LM Loader & Memory Architecture (LM Studio / Unsloth)
  contextSize: number;
  /** -1 means unlimited (no artificial output token limit) */
  maxTokens: number;
  nThreads: number;
  nThreadsBatch: number;
  batchSize: number;
  ubatchSize: number;
  /** -1 = auto/all layers, 0 = CPU only, N = offload N layers */
  nGpuLayers: number;
  llamaAccelerator: 'auto' | 'vulkan' | 'opencl' | 'hexagon' | 'cpu';
  llamaMoeMode?: 'auto' | 'all_cpu' | 'partial_cpu' | 'off';
  llamaNCpuMoe?: number;
  kvCacheTypeK: KvCacheQuantType;
  kvCacheTypeV: KvCacheQuantType;
  flashAttn: 'auto' | 'on' | 'off';
  useMmap: boolean;
  useMlock: boolean;
  contextShift: boolean;
  cachePrompt: boolean;
  ropeFreqBase: number;
  ropeFreqScale: number;
  /** Seconds of inactivity before auto-unloading local LLM (0 = immediately after reply, -1 = keep loaded) */
  llmIdleUnloadSec: number;
  /** Local mmproj GGUF model id for llama.cpp Vision / Image translation ('' = auto-detect on vision requests, 'off' = disabled) */
  llamaMmprojModelId: string;
  /** Automatically optimize llama-server flags & OOM mmap rescue so the largest possible GGUF fits in Android RAM */
  llamaMaxMemoryMode: boolean;
  /** Enable N-gram speculative decoding (--spec-type) on llama-server when supported */
  llamaSpecNgramEnabled?: boolean;
  /** Enable MTP speculative decoding (--spec-type draft-mtp / mtp) on llama-server when supported */
  llamaSpecMtpEnabled?: boolean;
  /** External MTP assistant GGUF path (e.g. Gemma 4 MTP assistant); empty uses model-embedded MTP */
  llamaSpecMtpModelPath?: string;
  /** Draft token max count for MTP speculative decoding (1~4, default 2) */
  llamaSpecMtpDraftMax?: number;
  /** Private vault GGUF path for speculative draft model (-md) */
  llamaDraftModelPath?: string;
  /** Manual decode threads (-t) for llama-server (0 = auto) */
  llamaThreads?: number;
  /** Manual prefill/batch threads (-tb) for llama-server (0 = auto) */
  llamaThreadsBatch?: number;
  /** Extra custom CLI arguments passed safely to llama-server */
  llamaExtraArgs?: string;

  // Chat Template & Reasoning / Thinking Controls (Unsloth / LM Studio)
  useJinja: boolean;
  chatTemplateMode: ChatTemplatePreset;
  customChatTemplate: string;
  systemRoleMode: 'system' | 'developer' | 'merge_user';
  enableThinking: boolean;
  reasoningEffort: 'auto' | 'none' | 'low' | 'medium' | 'high';
  keepThinking: boolean;

  // Full Sampling Suite (Unsloth / LM Studio / SillyTavern)
  temperature: number;
  dynatempRange: number;
  dynatempExponent: number;
  topP: number;
  topK: number;
  minP: number;
  typicalP: number;
  topNSigma: number;
  repeatPenalty: number;
  repeatPenaltyRange: number;
  frequencyPenalty: number;
  presencePenalty: number;
  dryMultiplier: number;
  dryBase: number;
  dryAllowedLength: number;
  dryPenaltyLastN: number;
  xtcProbability: number;
  xtcThreshold: number;
  mirostat: 0 | 1 | 2;
  mirostatTau: number;
  mirostatEta: number;
  seed: number;
  samplersOrder: string;
  autoStopRoleTurns: boolean;
  stopStrings: string;

  // Granular Chat Display & Input Preferences (General Settings)
  compactAppIcons?: boolean;
  hapticsEnabled?: boolean;
  showSensitiveContent?: boolean;
  /** Enable expanded emotion signal protocol, aura tint & expression auto-switching (default: true) */
  emotionEngineEnabled?: boolean;
  /** Enable subtle breathing cadence at '...' pauses during live chat streaming (default: true) */
  emotionTypingBreathEnabled?: boolean;
  /** Show compact emotion & intensity status badge next to character name in chat header (default: true) */
  showEmotionStatusBadge?: boolean;
  autoCheckUpdates?: boolean;
  visionAccelerator?: 'auto' | 'gpu' | 'npu' | 'cpu';
  visionMaxImagePx?: number;
  savedEngineCombos?: SavedEngineCombo[];
  chatFontSize?: number;
  chatLineHeight?: number;
  chatBubbleWidth?: 'compact' | 'normal' | 'wide';
  chatViewMode?: 'bubble' | 'novel';
  showMessageTimestamps?: boolean;
  showModelBadge?: boolean;
  enterToSend?: boolean;
  autoScrollOnStream?: boolean;
  autoExpandThinking?: boolean;
  confirmBeforeDelete?: boolean;
  uiGlassOpacity?: 'crystal' | 'balanced' | 'solid';
  homeTileOpacity?: number;
  liquidGlassEnabled?: boolean;
  smoothMotionEnabled?: boolean;

  // Granular Streaming, Connection & llama.cpp Diagnostics (Advanced Settings)
  streamEnabled?: boolean;
  requestTimeoutSec?: number;
  streamIdleTimeoutSec?: number;
  llamaReasoningFormat?: 'deepseek' | 'none' | 'auto';
  llamaParallelSlots?: number;
  llamaVulkanSafeMode?: boolean;

  // Context Overflow Protection & Response Token Reservation
  contextMaxHistoryMessages?: number;
  contextReserveTokens?: number;
  contextOverflowStrategy?: 'smart_trim' | 'compact_system' | 'off';
  contextKeepFirstMessage?: boolean;
}

/**
 * Shared Worldview & Lorebook edited in Character Workshop and attached to Group Chats
 */
export interface GroupWorldview {
  id: string;
  name: string;
  description: string;
  scenario: string;
  lorebook: LorebookEntry[];
  loreSettings?: LorebookSettings;
  updatedAt: string;
}

export interface GroupChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  /** CharacterCard id for character utterances */
  speakerCharId?: string;
  speakerName: string;
  content: string;
  /** Optional captured chain-of-thought / reasoning process */
  thinking?: string;
  createdAt: string;
  /** Millisecond creation timestamp for LWW message sync */
  timestamp?: number;
  /** Millisecond edit timestamp for LWW message sync */
  updatedAt?: number;
  modelUsed?: string;
  attachedImage?: string;
  disabled?: boolean;
}

export interface GroupChatSession {
  id: string;
  name: string;
  memberCharIds: string[];
  worldviewId?: string;
  customScenario: string;
  authorNote: string;
  turnMode: 'auto' | 'round_robin' | 'manual';
  autoChainReplies: number;
  messages: GroupChatMessage[];
  /** Number of non-system turns already crystallized into LTM */
  ltmLastSummarizedCount: number;
  /** Per-message deletion tombstones (`msgId -> deletedAtMs`) for LWW sync */
  deletedMessages?: Record<string, number>;
  /** Per-chat CBS variable state for group chat modules & status cards */
  scriptState?: Record<string, string>;
  /** Optional per-group RisuAI module activation overrides */
  enabledModuleIds?: string[];
  disabledModuleIds?: string[];
  /** Conversation clear cutoff timestamp (ms) for LWW sync */
  clearedBeforeTs?: number;
  updatedAt: string;
}

export type LtmRelationType =
  | 'trust'
  | 'affection'
  | 'conflict'
  | 'promise'
  | 'secret'
  | 'event'
  | 'neutral';

export type LtmCategory = 'event' | 'emotion' | 'relationship' | 'fact';

export interface LtmEntityRef {
  id: string;
  name: string;
  kind: 'user' | 'char';
}

export interface LtmInteractionLink {
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  relationType: LtmRelationType;
  label: string;
  /** -1.0 (hostile) to +1.0 (warm) */
  sentiment: number;
  /** True when interaction occurred between two characters in group chat */
  isCharToChar: boolean;
}

export type LtmOntologyTier = 'snippet' | 'page';
export type LtmOntologyStatus = 'draft' | 'published';

export interface LtmOntologySource {
  sessionId?: string;
  turnRange?: string;
  confidence?: number;
}

export interface LtmMemoryNode {
  id: string;
  scope: 'solo' | 'group';
  sessionId: string;
  sessionName: string;
  primaryCharId?: string;
  turnRange: [number, number];
  category?: LtmCategory;
  title: string;
  summary: string;
  detail: string;
  keywords: string[];
  emotion: string;
  importance: 1 | 2 | 3 | 4 | 5;
  participants: LtmEntityRef[];
  interactions: LtmInteractionLink[];
  sourceExcerpt: string;
  pinned?: boolean;
  /** 경량 온톨로지 계층: page / snippet (미지정 시 기본값 사용) */
  tier?: LtmOntologyTier;
  /** 경량 온톨로지 상태: published / draft */
  status?: LtmOntologyStatus;
  /** 경량 온톨로지 도메인 식별자 */
  domain?: string;
  /** 출처 및 신뢰도 메타데이터 */
  source?: LtmOntologySource;
  createdAt: string;
  updatedAt?: string;
}

export type HypaEmbeddingMode = 'auto' | 'api' | 'pc_local' | 'ondevice' | 'lexical';
export type HypaInjectionFormat = 'bracket' | 'xml' | 'markdown' | 'plain';
export type HypaSummaryModelRole = 'main' | 'aux';

export interface HypaMemoryPreset {
  id: string;
  name: string;
  description?: string;
  summaryPrompt: string;
  reSummaryPrompt?: string;
  summaryModelRole?: HypaSummaryModelRole;
  summaryIntervalTurns: number;
  maxInjectTokens: number;
  memoryTokensRatio?: number;
  extraSummarizationRatio?: number;
  maxChatsPerSummary?: number;
  queryChatCount?: number;
  chunkSeparatorRegex?: string;
  recentRatio: number;
  similarityRatio: number;
  randomRatio?: number;
  preserveOrphanedMemory?: boolean;
  applyRegexOnRegenerate?: boolean;
  doNotSummarizeUserMessage?: boolean;
  embeddingMode: HypaEmbeddingMode;
  injectionFormat: HypaInjectionFormat;
  injectionTemplate?: string;
  includePinnedFirst: boolean;
  updatedAt: string;
}

export interface LtmSettings {
  enabled: boolean;
  autoSummarize: boolean;
  /** Summarize every N turns (2..20, default 4) */
  turnInterval: number;
  /** Max retrieved LTM nodes injected into prompt context */
  maxInjectedMemories: number;
  includeCharToCharInSolo: boolean;
  /** Summarizer engine override: 'auto' uses auxiliary routing/main LLM; 'main' uses active main LLM; 'aux' prefers auxiliary with fallback to main */
  summarizerEngine?: 'auto' | 'main' | 'aux' | 'mlkit_summarization' | 'llm';
  /** HypaV3-style memory pipeline settings */
  hypaEnabled?: boolean;
  activeHypaPresetId?: string;
  hypaPresets?: HypaMemoryPreset[];
}

export type RpgMakerEngine =
  | 'MV'
  | 'MZ'
  | 'TYRANO'
  | 'UNITY'
  | 'GODOT'
  | 'RENPY'
  | 'TWINE'
  | 'CONSTRUCT'
  | 'GAMEMAKER'
  | 'HTML5'
  | 'WIN_UNITY'
  | 'WIN_UNREAL'
  | 'WIN_RGSS'
  | 'WIN_KIRIKIRI'
  | 'WIN_WOLF'
  | 'WIN_RENPY'
  | 'WIN_EXE';

export interface RpgMakerGameEntry {
  id: string;
  title: string;
  engine: RpgMakerEngine;
  locale?: string;
  /** Bound Locale Emulator profile id (empty = use global default or system) */
  localeProfileId?: string;
  /** Native Android filesystem root OR 'web-idb' for browser-imported games */
  source: 'native' | 'web_idb';
  rootPath?: string;
  managedCopy?: boolean;
  launchUrl?: string;
  coverDataUrl?: string;
  addedAt: number;
  lastPlayedAt?: number;
  exists?: boolean;
  /** Selected Windows .exe path (only for WIN_* PC builds) */
  exePath?: string;
  /** Discovered .exe candidates inside the game folder */
  pcExeCandidates?: string[];
  /** Target GameNative / PC runtime container ID (default 1) */
  pcContainerId?: number;
  /** Screen resolution passed to GameNative launch config (e.g. '1280x720') */
  pcScreenSize?: string;
  /** When true, pass container_config Extra to GameNative (default false to preserve user's GameNative container settings) */
  pcOverrideContainerConfig?: boolean;
  /** Extra CLI args passed to the Windows executable */
  pcExecArgs?: string;
  /** Launch mode: 'wrapper' runs kora_launch.bat (Korean IME + cheat), 'direct_exe' bypasses wrapper for compatibility */
  pcLaunchMode?: 'wrapper' | 'direct_exe';
}

export interface RpgMakerPlayerPrefs {
  showGamepad: boolean;
  gamepadOpacity: number;
  fitMode: 'contain' | 'fill';
  speed: 1 | 1.5 | 2;
  muted: boolean;
  aiTranslate: boolean;
  translateTargetLang: 'auto' | '한국어' | 'English' | '日本語' | '中文' | 'Français';
  /** 'auto' = active Kora runtime, 'local' = local GGUF/LiteRT model, 'api' = configured API */
  translationEngine: 'auto' | 'local' | 'api';
  /** Optional dedicated local GGUF/LiteRT model id for RPG Maker translation */
  translationLocalModelId?: string;
  /** Optional dedicated local mmproj GGUF id for RPG Maker screen image OCR translation */
  translationMmprojModelId?: string;
  /** Automatically retry with local model if API refuses or fails */
  fallbackToLocalOnRefusal: boolean;
}

export interface RpgMakerScreenTranslationBox {
  /** Normalized 0..100 coordinates over game viewport */
  x: number;
  y: number;
  w: number;
  h: number;
  original?: string;
  translated: string;
}

export type LocaleCharset = 'UTF-8' | 'MS932' | 'GBK' | 'Big5' | 'EUC-KR';

export interface LocaleProfile {
  id: string;
  name: string;
  description: string;
  locale: string;
  timezone: string;
  /** JS Date.getTimezoneOffset() value (e.g. -540 for UTC+9 Tokyo/Seoul, -480 for UTC+8) */
  tzOffsetMinutes: number;
  charset: LocaleCharset;
  fontFallback: 'jp' | 'sc' | 'tc' | 'kr' | 'en';
  spoofNavigator: boolean;
  spoofTimezone: boolean;
  transcodeFiles: boolean;
  builtin?: boolean;
}

export interface LocaleEmulatorConfig {
  enabled: boolean;
  defaultProfileId: string;
  /** Per-game profile overrides (gameId -> profileId, or 'off' to disable for that game) */
  gameOverrides: Record<string, string>;
  profiles: LocaleProfile[];
}


