import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  Save,
  Server,
  Sparkles,
  X,
} from 'lucide-react';
import type { RonaServerModelItem, RonaServerModelsCatalog } from '../sdk/ronaSdkTypes';
import type { ActiveLoraItem, EngineSettings } from '../types/studio';
import { NumericInput } from './NumericInput';
import { CollapsibleBlock } from './CollapsibleBlock';
import { CountUpNumber, SkeletonPill, SkeletonRowList } from './MotionPrimitives';
import { isDesktopApp, restartDesktopLocalServer } from '../utils/desktopBridgeAdapter';
import {
  describePcServerStatus,
  fetchPcServerEngineSettings,
  fetchPcServerModels,
  fetchPcServerStatus,
  hasPcServerConfigured,
  hasPcServerSyncConfigured,
  isPcServerImage,
  isPcServerLlm,
  isPcServerSyncOnlyMode,
  PC_SERVER_ENGINE_SETTINGS_UPDATED_EVENT,
  resolvePcServerBase,
  setPcServerCtxHint,
  testPcServerConnection,
  unloadPcServerEngine,
  updatePcServerEngineSettings,
  type PcServerEngineSettingsResponse,
  type PcServerLlmEngineSettings,
  type PcServerLlmPreset,
  type PcServerSdEngineSettings,
  type PcServerSdLoraApplyMode,
  type PcServerSdPreset,
  type PcServerStatus,
} from '../utils/pcServerClient';

interface PcServerSettingsPanelProps {
  mode: 'llm' | 'image';
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenServerSection?: () => void;
  hideConnectionBlock?: boolean;
  hideServerHubShortcut?: boolean;
}

interface PcServerConnectionCardProps {
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
}

type FieldKind = 'select' | 'number' | 'float' | 'bool' | 'text' | 'lines' | 'ngl' | 'model';

interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  opts?: Array<[string, string]>;
  min?: number;
  max?: number;
  fallbackOnEmpty?: number;
  hint?: string;
  numeric?: boolean;
  cats?: string[];
  chips?: Array<[string, string | number]>;
  recKey?: 'threads' | 'threads_batch';
  visibleWhen?: (values: Record<string, unknown>) => boolean;
}

interface SectionDef {
  title: string;
  fields: FieldDef[];
}

const KV_TYPES: Array<[string, string]> = ['f32', 'f16', 'bf16', 'q8_0', 'q4_0', 'q4_1', 'q5_0', 'q5_1', 'iq4_nl', 'f8_e4m3'].map((v) => [
  v,
  v,
]);

const SD_ATTN_TYPE_OPTS: Array<[string, string]> = [
  ['sage', 'SageAttention · sage'],
  ['sage2', 'SageAttention 2 · sage2'],
  ['sage2++', 'SageAttention 2++ · sage2++'],
  ['int8', 'INT8 Attention · int8'],
  ['off', '사용 안 함 · off'],
];

const SD_LORA_APPLY_OPTS: Array<[string, string]> = [
  ['auto', '자동 권장'],
  ['merge', '가중치 병합'],
  ['forward', '실행 시 적용'],
];

const SD_PREDICTION_OPTS: Array<[string, string]> = [
  ['', '모델 기본값'],
  ['eps', 'eps'],
  ['v', 'v'],
  ['edm_v', 'edm_v'],
  ['flow', 'flow'],
  ['flux_flow', 'flux_flow'],
  ['sefi_flow', 'sefi_flow'],
  ['minit2i_flow', 'minit2i_flow'],
  ['sensenova_u1_flow', 'sensenova_u1_flow'],
  ['flux3_flow', 'flux3_flow'],
  ['h3_av_flow', 'h3_av_flow'],
  ['ming_image_flow', 'ming_image_flow'],
];

const SD_VAE_FORMAT_OPTS: Array<[string, string]> = [
  ['', '자동'],
  ['flux', 'flux'],
  ['sd3', 'sd3'],
  ['flux2', 'flux2'],
  ['wan', 'wan'],
];

const SD_RNG_OPTS: Array<[string, string]> = [
  ['', '기본값'],
  ['cuda', 'GPU 난수'],
  ['cpu', 'CPU 난수'],
  ['std_default', '표준 난수'],
];

const SD_PRIMARY_SECTIONS: SectionDef[] = [
  {
    title: '메모리 · 속도 최적화',
    fields: [
      {
        key: 'vae_tiling',
        label: 'VAE 타일링',
        kind: 'bool',
        hint: '고해상도 생성 시 VAE 메모리 부족을 줄입니다. 켜면 겹침 비율 0.125가 기본 적용됩니다.',
      },
      {
        key: 'vae_tile_overlap',
        label: 'VAE 타일 겹침 비율',
        kind: 'float',
        min: 0,
        max: 0.99,
        fallbackOnEmpty: 0.125,
        chips: [
          ['권장 0.125', 0.125],
          ['0.25', 0.25],
          ['0.5', 0.5],
        ],
        hint: 'VAE 타일링이 켜져 있을 때 타일 경계 겹침 비율입니다.',
        visibleWhen: (v) => Boolean(v.vae_tiling),
      },
      {
        key: 'vae_tile_size',
        label: 'VAE 타일 크기',
        kind: 'number',
        min: 0,
        max: 4096,
        fallbackOnEmpty: 512,
        chips: [
          ['자동', 0],
          ['256', 256],
          ['512', 512],
        ],
        hint: '0이면 엔진 기본 크기를 사용합니다.',
        visibleWhen: (v) => Boolean(v.vae_tiling),
      },
      {
        key: 'vae_on_cpu',
        label: 'VAE CPU 처리',
        kind: 'bool',
        hint: 'VAE 디코딩을 시스템 메모리에서 처리해 VRAM 사용량을 줄입니다.',
      },
      {
        key: 'clip_on_cpu',
        label: '텍스트 인코더 CPU 처리',
        kind: 'bool',
        hint: '텍스트 인코더를 CPU로 유지해 VRAM 여유를 확보합니다.',
      },
      {
        key: 'offload_to_cpu',
        label: '가중치 CPU 오프로드',
        kind: 'bool',
        hint: '모델 가중치를 RAM에 두고 필요한 시점에 GPU로 올려 실행합니다.',
      },
      {
        key: 'lora_apply_mode',
        label: 'LoRA 적용 방식',
        kind: 'select',
        opts: SD_LORA_APPLY_OPTS,
        hint: '양자화 모델에서는 자동 권장 모드가 화질 저하를 방지합니다.',
      },
      {
        key: 'attn_type',
        label: '어텐션 가속',
        kind: 'select',
        opts: SD_ATTN_TYPE_OPTS,
        hint: 'GPU 환경에서는 SageAttention 계열이 기본 적용되며, 미지원 실행 파일이나 CPU 환경에서는 안전하게 자동 전환됩니다.',
      },
      {
        key: 'conditioning_cache_size',
        label: '컨디셔닝 캐시 크기',
        kind: 'number',
        min: 0,
        max: 128,
        fallbackOnEmpty: 8,
        chips: [
          ['끄기', 0],
          ['기본 8', 8],
          ['16', 16],
        ],
        hint: '0이면 프롬프트 컨디셔닝 캐시를 사용하지 않습니다.',
      },
      {
        key: 'batched_cfg',
        label: '배치 CFG',
        kind: 'select',
        opts: [
          ['off', '끔'],
          ['on', '켬'],
        ],
        hint: '조건·비조건 CFG 연산을 한 번에 묶어 처리합니다. VRAM이 부족하면 끄세요.',
      },
    ],
  },
];

const SD_ADVANCED_SECTIONS: SectionDef[] = [
  {
    title: '고급 이미지 엔진 옵션',
    fields: [
      { key: 'weight_type', label: '가중치 양자화 형식', kind: 'text', hint: '비우면 모델 기본값. 예: q8_0, q4_0, f16' },
      { key: 'prediction', label: '예측 방식', kind: 'select', opts: SD_PREDICTION_OPTS },
      { key: 'vae_format', label: 'VAE 형식', kind: 'select', opts: SD_VAE_FORMAT_OPTS },
      { key: 'rng', label: '난수 생성기', kind: 'select', opts: SD_RNG_OPTS },
      { key: 'tensor_type_rules', label: '텐서별 양자화 규칙', kind: 'text', hint: '비우면 기본 규칙을 사용합니다.' },
      { key: 'threads', label: 'CPU 스레드 수', kind: 'number', min: 0, max: 512, hint: '0이면 자동', recKey: 'threads' },
      {
        key: 'sd_unload_grace_sec',
        label: '생성 후 모델 유지 시간',
        kind: 'number',
        min: 0,
        max: 3600,
        chips: [
          ['즉시 해제', 0],
          ['30초', 30],
          ['2분', 120],
        ],
        hint: '초 단위. 0이면 이미지 생성 직후 VRAM을 반환합니다.',
      },
      { key: 'extra_args', label: '추가 실행 옵션', kind: 'text', hint: '현재 PC 이미지 엔진이 지원하는 옵션만 전달됩니다.' },
    ],
  },
];

const LLM_SECTIONS: SectionDef[] = [
  {
    title: '추론 엔진 선택',
    fields: [
      {
        key: 'llm_engine',
        label: 'PC LLM 엔진',
        kind: 'select',
        opts: [
          ['auto', '자동 · MoE는 BigMoeOnEdge, 일반은 llama.cpp'],
          ['llama', 'llama.cpp · 표준 엔진'],
          ['bmoe', 'BigMoeOnEdge CUDA · 대용량 MoE'],
        ],
        hint: '자동 모드에서는 GGUF expert_count > 0 인 MoE 모델을 BigMoeOnEdge CUDA로, 일반 Dense 모델을 llama.cpp로 자동 연결합니다.',
      },
      {
        key: 'bmoe_auto_plan',
        label: 'BigMoeOnEdge 자동 하드웨어 플래닝',
        kind: 'bool',
        hint: '실행 시 장치와 모델을 실측해 최적의 캐시·장치 배치를 자동 계산합니다.',
        visibleWhen: (v) => v.llm_engine === 'bmoe' || v.llm_engine === 'auto' || !v.llm_engine,
      },
      {
        key: 'bmoe_cache_mb',
        label: '전문가 고정 캐시 · MiB',
        kind: 'number',
        min: 0,
        max: 524288,
        fallbackOnEmpty: 0,
        chips: [
          ['자동', 0],
          ['6 GB', 6144],
          ['8 GB', 8192],
          ['10 GB', 10240],
          ['12 GB', 12288],
          ['16 GB', 16384],
        ],
        hint: '0이면 자동 플래닝을 사용하며 아래 자동 캐시 상한 보호가 함께 적용됩니다. 직접 지정하면 해당 크기만 RAM에 유지하고 나머지 전문가는 SSD에서 읽습니다.',
        visibleWhen: (v) => v.llm_engine === 'bmoe' || v.llm_engine === 'auto' || !v.llm_engine,
      },
      {
        key: 'bmoe_cache_ceil_mb',
        label: '자동 캐시 상한 · MiB',
        kind: 'number',
        min: -1,
        max: 524288,
        fallbackOnEmpty: 0,
        chips: [
          ['자동 보호', 0],
          ['8 GB', 8192],
          ['10 GB', 10240],
          ['12 GB', 12288],
          ['16 GB', 16384],
          ['상한 해제', -1],
        ],
        hint: '0이면 물리 RAM과 컨텍스트 길이에 맞춰 전문가 캐시 상한을 자동 제한해 Windows mmap 이중 점유와 장문 RAM 포화를 막습니다. -1이면 상한을 해제합니다.',
        visibleWhen: (v) => v.llm_engine === 'bmoe' || v.llm_engine === 'auto' || !v.llm_engine,
      },
      {
        key: 'bmoe_prefill_device',
        label: '프리필 가속 장치',
        kind: 'select',
        opts: [
          ['auto', '자동 · 메인 CUDA GPU 우선'],
          ['cpu', 'CPU / 기본 장치 고정'],
        ],
        hint: '프롬프트 프리필 연산을 수행할 장치를 지정합니다.',
        visibleWhen: (v) => v.llm_engine === 'bmoe' || v.llm_engine === 'auto' || !v.llm_engine,
      },
      {
        key: 'bmoe_row_stream',
        label: '임베딩 테이블 SSD 직독',
        kind: 'bool',
        hint: '토큰 임베딩 등 행 조회 테이블을 RAM에 상주시키지 않고 SSD에서 필요한 행만 직접 읽어 메모리를 절약합니다.',
        visibleWhen: (v) => v.llm_engine === 'bmoe' || v.llm_engine === 'auto' || !v.llm_engine,
      },
      {
        key: 'bmoe_ctx_checkpoints',
        label: '장문 상태 체크포인트',
        kind: 'select',
        opts: [
          ['16', '16 · 기본'],
          ['8', '8 · 64K 권장'],
          ['4', '4 · 128K 이상 권장'],
          ['32', '32'],
          ['0', '끄기'],
        ],
        numeric: true,
        hint: 'Gemma 4 등 SWA 장문 대화의 프롬프트 캐시 체크포인트 수입니다.',
        visibleWhen: (v) => v.llm_engine === 'bmoe' || v.llm_engine === 'auto' || !v.llm_engine,
      },
    ],
  },
  {
    title: '메모리 · 장치 배치',
    fields: [
      {
        key: 'fit',
        label: '자동 메모리 맞춤',
        kind: 'select',
        opts: [
          ['on', '켬'],
          ['off', '끔'],
        ],
        hint: 'VRAM 여유에 맞게 레이어와 컨텍스트를 자동 조정합니다.',
      },
      { key: 'fit_ctx', label: '최소 컨텍스트 하한', kind: 'number', min: 256, max: 1048576, fallbackOnEmpty: 4096 },
      { key: 'n_gpu_layers', label: 'GPU 레이어 수', kind: 'ngl', hint: 'auto 또는 0~999' },
      { key: 'cpu_moe', label: 'MoE 전문가 전체 CPU 배치', kind: 'bool' },
      { key: 'n_cpu_moe', label: 'CPU로 보낼 MoE 레이어 수', kind: 'number', min: 0, max: 999 },
      {
        key: 'moe_cache_mb',
        label: 'GPU 전문가 캐시 · MiB',
        kind: 'number',
        min: 0,
        max: 524288,
        fallbackOnEmpty: 0,
        chips: [
          ['끄기', 0],
          ['2 GB', 2048],
          ['3 GB', 3072],
          ['4 GB', 4096],
          ['6 GB', 6144],
        ],
        hint: 'llama.cpp --moe-cache-mib 옵션입니다. 자주 호출되는 핫 전문가만 VRAM에 캐싱하고 나머지 전문가는 호스트와 SSD에 유지합니다.',
      },
      {
        key: 'override_tensor',
        label: '텐서 단위 배치 규칙',
        kind: 'lines',
        hint: '한 줄에 하나씩 입력합니다.',
        chips: [
          ['MoE 전문가 CPU', '.ffn_.*_exps.=CPU'],
          ['FFN 전체 CPU', '.ffn_.*=CPU'],
          ['Qwen4 Engram SSD·CPU 고정', 'per_layer_token_embd=CPU'],
        ],
      },
      {
        key: 'kv_offload',
        label: 'KV 캐시 GPU 배치',
        kind: 'bool',
        hint: '끄면 KV 캐시를 시스템 메모리에 배치합니다.',
      },
      {
        key: 'load_mode',
        label: '모델 로딩 방식',
        kind: 'select',
        opts: [
          ['mmap', '메모리 매핑'],
          ['no-mmap', '직접 읽기'],
          ['mlock', '메모리 고정'],
        ],
      },
      {
        key: 'lazy_mode',
        label: 'SSD 지연 로딩',
        kind: 'select',
        opts: [
          ['auto', '자동'],
          ['on', '켬 · SSD 온디맨드'],
          ['off', '끔'],
        ],
        hint: '켬으로 두면 대용량 Engram 및 전문가 텐서를 시작 시 RAM에 모두 올리지 않고 SSD에서 필요할 때만 읽습니다.',
      },
      {
        key: 'split_mode',
        label: '멀티 GPU 분할',
        kind: 'select',
        opts: [
          ['layer', '레이어 분할'],
          ['row', '행 분할'],
          ['tensor', '텐서 분할'],
          ['none', '분할 안 함'],
        ],
      },
      { key: 'main_gpu', label: '주 GPU 번호', kind: 'number', min: 0, max: 63 },
      {
        key: 'llm_idle_timeout_sec',
        label: '미사용 시 자동 언로드 시간',
        kind: 'number',
        min: -1,
        max: 86400,
        fallbackOnEmpty: 300,
        chips: [
          ['1분', 60],
          ['5분', 300],
          ['15분', 900],
          ['항상 유지', -1],
        ],
        hint: '초 단위. 0이면 응답 직후 종료, -1이면 메모리에 계속 유지합니다.',
      },
    ],
  },
  {
    title: '어텐션 · KV 캐시',
    fields: [
      {
        key: 'flash_attn',
        label: 'Flash Attention',
        kind: 'select',
        opts: [
          ['auto', '자동'],
          ['on', '켬'],
          ['off', '끔'],
        ],
      },
      { key: 'cache_type_k', label: 'K 캐시 양자화', kind: 'select', opts: KV_TYPES },
      {
        key: 'cache_type_v',
        label: 'V 캐시 양자화',
        kind: 'select',
        opts: KV_TYPES,
        hint: 'V 캐시 양자화는 Flash Attention이 켜져 있어야 동작합니다.',
      },
      { key: 'swa_full', label: '슬라이딩 윈도우 전체 확장', kind: 'bool' },
    ],
  },
  {
    title: '컨텍스트 · 배치 · 스레드',
    fields: [
      {
        key: 'ctx_size',
        label: '컨텍스트 길이',
        kind: 'number',
        min: 256,
        max: 4194304,
        fallbackOnEmpty: 8192,
        chips: [
          ['2K', 2048],
          ['4K', 4096],
          ['8K', 8192],
          ['16K', 16384],
          ['32K', 32768],
          ['64K', 65536],
          ['128K', 131072],
          ['256K', 262144],
        ],
      },
      { key: 'batch_size', label: '배치 크기', kind: 'number', min: 1, max: 65536, fallbackOnEmpty: 2048 },
      {
        key: 'ubatch_size',
        label: '마이크로배치 크기',
        kind: 'number',
        min: 1,
        max: 65536,
        fallbackOnEmpty: 512,
        chips: [
          ['256 권장', 256],
          ['512', 512],
        ],
      },
      { key: 'parallel', label: '동시 처리 수', kind: 'number', min: 1, max: 64, fallbackOnEmpty: 1 },
      { key: 'threads', label: 'CPU 스레드 수', kind: 'number', min: 0, max: 512, hint: '0이면 자동', recKey: 'threads' },
      {
        key: 'threads_batch',
        label: '배치 처리 스레드 수',
        kind: 'number',
        min: 0,
        max: 512,
        hint: '0이면 자동',
        recKey: 'threads_batch',
      },
      {
        key: 'prio',
        label: '프로세스 우선순위',
        kind: 'select',
        opts: [
          ['-1', '낮음'],
          ['0', '보통'],
          ['1', '중간'],
          ['2', '높음'],
          ['3', '실시간'],
        ],
        numeric: true,
      },
    ],
  },
  {
    title: 'MTP · 투기적 디코딩',
    fields: [
      {
        key: 'speculative_mode',
        label: '투기적 디코딩 방식',
        kind: 'select',
        opts: [
          ['none', '사용 안 함'],
          ['draft-mtp', 'MTP 추측 디코딩 · 기본 · 외부 MTP'],
          ['draft-model', '일반 드래프트 모델'],
        ],
        hint: 'MTP 사용 시 약 2~2.5 GB의 추가 메모리가 필요하며, 부팅 실패 시 메인 모델 단독 실행으로 자동 전환됩니다.',
      },
      {
        key: 'draft_model_id',
        label: '외부 MTP 어시스턴트 / 드래프트 모델',
        kind: 'model',
        cats: ['draft_mtp', 'llm'],
        hint: '비우면 Qwen 등의 기본 MTP를 사용하며, Gemma 4 같은 외부 GGUF MTP 모델을 선택하면 어시스턴트 모드로 실행합니다.',
      },
      {
        key: 'specMtpModelPath',
        label: '외부 MTP 모델 직접 경로 · .gguf',
        kind: 'text',
        hint: '모델 폴더 외부의 Gemma 4 MTP 어시스턴트 GGUF 경로를 직접 지정할 수 있습니다.',
      },
      { key: 'spec_draft_n_max', label: '최대 초안 토큰 수', kind: 'number', min: 1, max: 256, fallbackOnEmpty: 2 },
      { key: 'spec_draft_p_min', label: '최소 채택 확률', kind: 'float', min: 0, max: 1, fallbackOnEmpty: 0.75 },
    ],
  },
  {
    title: '대화 템플릿 · 샘플링 기본값',
    fields: [
      { key: 'jinja', label: 'Jinja 템플릿 사용', kind: 'bool' },
      {
        key: 'enable_thinking',
        label: '추론 모드',
        kind: 'select',
        opts: [
          ['auto', '모델 기본'],
          ['on', '켬'],
          ['off', '끔'],
        ],
      },
      { key: 'temperature', label: '창의성 온도', kind: 'float', min: 0, max: 5, fallbackOnEmpty: 0.7 },
      { key: 'top_p', label: '누적 확률 임계값', kind: 'float', min: 0, max: 1, fallbackOnEmpty: 0.95 },
      { key: 'top_k', label: '상위 후보 개수', kind: 'number', min: 0, max: 100000, fallbackOnEmpty: 40 },
      { key: 'min_p', label: '최소 확률 임계값', kind: 'float', min: 0, max: 1, fallbackOnEmpty: 0.05 },
      { key: 'repeat_penalty', label: '반복 억제', kind: 'float', min: 0, max: 5, fallbackOnEmpty: 1.0 },
      { key: 'presence_penalty', label: '등장 빈도 억제', kind: 'float', min: -5, max: 5, fallbackOnEmpty: 0 },
      { key: 'frequency_penalty', label: '빈도 비례 억제', kind: 'float', min: -5, max: 5, fallbackOnEmpty: 0 },
      { key: 'seed', label: '고정 시드', kind: 'number', min: -1, max: 4294967295, fallbackOnEmpty: -1, hint: '-1이면 매번 무작위' },
      {
        key: 'max_tokens',
        label: '최대 응답 토큰 수',
        kind: 'number',
        min: -1,
        max: 4194304,
        fallbackOnEmpty: -1,
        hint: '-1이면 제한 없음',
      },
      { key: 'extra_args', label: '추가 실행 옵션', kind: 'text', hint: '현재 PC LLM 엔진이 지원하는 옵션만 전달됩니다.' },
    ],
  },
];

const V_CACHE_FA_FREE = ['f16', 'f32', 'bf16'];

function applyLlmGuards<T extends PcServerLlmPreset>(preset: T): { preset: T; notes: string[] } {
  const p: T = { ...preset };
  const notes: string[] = [];
  if (p.bmoe_prefill_device === 'gpu' || !p.bmoe_prefill_device) {
    p.bmoe_prefill_device = 'auto';
  }
  if (typeof p.bmoe_ctx_checkpoints !== 'number' || !Number.isFinite(p.bmoe_ctx_checkpoints)) {
    p.bmoe_ctx_checkpoints = 16;
  }
  p.bmoe_cache_ceil_mb =
    typeof p.bmoe_cache_ceil_mb === 'number' && Number.isFinite(p.bmoe_cache_ceil_mb)
      ? Math.max(-1, Math.round(p.bmoe_cache_ceil_mb))
      : 0;
  p.bmoe_row_stream = Boolean(p.bmoe_row_stream);
  p.moe_cache_mb =
    typeof p.moe_cache_mb === 'number' && Number.isFinite(p.moe_cache_mb) && p.moe_cache_mb >= 0
      ? Math.round(p.moe_cache_mb)
      : 0;
  p.lazy_mode =
    p.lazy_mode === 'auto' || p.lazy_mode === 'on' || p.lazy_mode === 'off' ? p.lazy_mode : 'auto';
  if (!V_CACHE_FA_FREE.includes(p.cache_type_v) && p.flash_attn === 'off') {
    p.flash_attn = 'on';
    notes.push('V 캐시 양자화는 Flash Attention이 필요해 Flash Attention을 자동으로 켰습니다.');
  }
  if (p.speculative_mode === 'draft-mtp' || p.specMtpEnabled) {
    if (p.parallel !== 1) {
      p.parallel = 1;
      notes.push('MTP 투기적 디코딩 사용 시 동시 처리 수를 1로 고정합니다.');
    }
    notes.push('MTP 추측 디코딩을 켜면 약 2~2.5 GB의 추가 메모리가 필요합니다.');
  }
  return { preset: p, notes };
}

function normalizeSdLoraModeForUi(mode?: PcServerSdLoraApplyMode): PcServerSdLoraApplyMode {
  if (mode === 'immediately') return 'merge';
  if (mode === 'at_runtime') return 'forward';
  if (mode === 'merge' || mode === 'forward' || mode === 'auto') return mode;
  return 'auto';
}

function normalizeSdDraft(src: PcServerSdPreset, graceSec: number): PcServerSdEngineSettings {
  const rawAttn = typeof src.attn_type === 'string' ? src.attn_type.trim().toLowerCase() : '';
  const isKnownAttn =
    rawAttn === 'sage' ||
    rawAttn === 'sage2' ||
    rawAttn === 'sage2++' ||
    rawAttn === 'int8' ||
    rawAttn === 'off';
  const resolvedAttn = isKnownAttn
    ? rawAttn
    : src.flash_attn === false ||
        src.flash_attn === 'off' ||
        src.flash_attn === 'false' ||
        src.flash_attn === '0' ||
        (typeof src.flash_attn_mode === 'string' && src.flash_attn_mode.trim().toLowerCase() === 'off')
      ? 'off'
      : 'sage';
  return {
    ...src,
    flash_attn: resolvedAttn !== 'off',
    flash_attn_mode: '',
    attn_type: resolvedAttn,
    vae_tile_overlap:
      typeof src.vae_tile_overlap === 'number' && Number.isFinite(src.vae_tile_overlap) ? src.vae_tile_overlap : 0.125,
    lora_apply_mode: normalizeSdLoraModeForUi(src.lora_apply_mode),
    conditioning_cache_size:
      typeof src.conditioning_cache_size === 'number' && Number.isFinite(src.conditioning_cache_size)
        ? src.conditioning_cache_size
        : 8,
    batched_cfg: src.batched_cfg === 'on' ? 'on' : 'off',
    prediction: src.prediction ?? '',
    vae_format: src.vae_format ?? '',
    rng: src.rng ?? '',
    tensor_type_rules: src.tensor_type_rules ?? '',
    sd_unload_grace_sec: typeof graceSec === 'number' && Number.isFinite(graceSec) ? graceSec : 0,
  };
}

const inputCls = 'kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs text-slate-900 dark:text-slate-100';
const numCls = 'kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100';
const tileCls =
  'rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-slate-900/[0.03] dark:bg-white/[0.03] p-3 space-y-2.5 min-w-0';
const labelCls = 'text-[12px] font-semibold text-slate-600 dark:text-slate-300 break-words';
const hintCls = 'text-[12px] text-slate-500 dark:text-slate-400 break-words';
const btnCls =
  'kora-btn-glass min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50';
const btnPrimaryCls =
  'kora-btn-primary min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50';
const chipCls =
  'kora-btn-glass min-h-[28px] px-2.5 rounded-full text-[12px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap';

function fmtBytes(n: number): string {
  if (!n) return '-';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i >= 3 ? 2 : 0)} ${u[i]}`;
}

interface PresetFormProps {
  sections: SectionDef[];
  values: Record<string, unknown>;
  catalog: RonaServerModelsCatalog | null;
  rec?: { recommendedThreads: number; recommendedThreadsBatch: number } | null;
  onChange: (key: string, value: unknown) => void;
}

const PresetForm: React.FC<PresetFormProps> = ({ sections, values, catalog, rec, onChange }) => (
  <div className="space-y-3">
    {sections.map((sec) => {
      const visibleFields = sec.fields.filter((f) => !f.visibleWhen || f.visibleWhen(values));
      if (visibleFields.length === 0) return null;
      return (
        <div key={sec.title} className="space-y-2">
          <p className="text-[12px] font-bold text-[var(--kora-accent-text)]">{sec.title}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {visibleFields.map((f) => {
              const cur = values[f.key];
              let control: React.ReactNode;
              if (f.kind === 'bool') {
                return (
                  <label
                    key={f.key}
                    className="kora-glass-tile flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl min-w-0 cursor-pointer"
                  >
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100 break-words">{f.label}</span>
                      {f.hint && <span className={`${hintCls} block mt-0.5`}>{f.hint}</span>}
                    </span>
                    <input
                      type="checkbox"
                      checked={Boolean(cur)}
                      onChange={(e) => onChange(f.key, e.target.checked)}
                      className="accent-[var(--kora-accent)] w-4 h-4 shrink-0"
                    />
                  </label>
                );
              }
              if (f.kind === 'select') {
                const curStr = String(cur ?? '');
                const baseOpts = f.opts || [];
                const hasCurrent = baseOpts.some(([v]) => v === curStr);
                const opts = hasCurrent || !curStr ? baseOpts : [...baseOpts, [curStr, curStr] as [string, string]];
                control = (
                  <select
                    aria-label={f.label}
                    value={curStr}
                    onChange={(e) => onChange(f.key, f.numeric ? Number(e.target.value) : e.target.value)}
                    className={inputCls}
                  >
                    {opts.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                );
              } else if (f.kind === 'number' || f.kind === 'float') {
                control = (
                  <NumericInput
                    value={typeof cur === 'number' && Number.isFinite(cur) ? cur : (f.fallbackOnEmpty ?? 0)}
                    min={f.min}
                    max={f.max}
                    allowFloat={f.kind === 'float'}
                    allowMinusOne={f.min === -1}
                    allowNegative={(f.min ?? 0) < 0}
                    fallbackOnEmpty={f.fallbackOnEmpty ?? 0}
                    ariaLabel={f.label}
                    onChange={(n) => onChange(f.key, n)}
                    className={numCls}
                  />
                );
              } else if (f.kind === 'ngl') {
                control = (
                  <input
                    type="text"
                    defaultValue={cur === 'auto' ? 'auto' : String(cur)}
                    key={`ngl-${String(cur)}`}
                    placeholder="auto"
                    autoCapitalize="none"
                    onBlur={(e) => {
                      const t = e.target.value.trim().toLowerCase();
                      onChange(f.key, t === '' || t === 'auto' ? 'auto' : Math.max(0, Math.min(999, Math.round(Number(t)) || 0)));
                    }}
                    className={numCls}
                  />
                );
              } else if (f.kind === 'lines') {
                const arr = Array.isArray(cur) ? (cur as string[]) : [];
                control = (
                  <textarea
                    key={`lines-${arr.join('|')}`}
                    defaultValue={arr.join('\n')}
                    rows={3}
                    spellCheck={false}
                    onBlur={(e) =>
                      onChange(
                        f.key,
                        e.target.value
                          .split(/\r?\n/)
                          .map((s) => s.trim())
                          .filter(Boolean)
                      )
                    }
                    className="kora-input w-full px-3 py-2 rounded-xl text-[12px] font-mono text-slate-900 dark:text-slate-100 resize-y"
                  />
                );
              } else if (f.kind === 'model') {
                const models = (catalog?.models || []).filter((m) => (f.cats || []).includes(m.category));
                control = (
                  <select aria-label={f.label} value={String(cur || '')} onChange={(e) => onChange(f.key, e.target.value)} className={inputCls}>
                    <option value="">선택 안 함</option>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName} ({fmtBytes(m.sizeBytes)})
                      </option>
                    ))}
                  </select>
                );
              } else {
                control = (
                  <input
                    type="text"
                    value={String(cur ?? '')}
                    onChange={(e) => onChange(f.key, e.target.value)}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className={inputCls}
                  />
                );
              }
              const chips: Array<[string, string | number]> = [...(f.chips || [])];
              return (
                <div key={f.key} className="space-y-1 min-w-0">
                  <label className={labelCls}>{f.label}</label>
                  {control}
                  {(chips.length > 0 || (f.recKey && rec)) && (() => {
                    const totalChips = chips.length + (f.recKey && rec ? 1 : 0);
                    const chipGridCls =
                      totalChips <= 1
                        ? 'grid-cols-1'
                        : totalChips === 2
                          ? 'grid-cols-2'
                          : totalChips === 4
                            ? 'grid-cols-2 sm:grid-cols-4'
                            : 'grid-cols-3';
                    return (
                      <div className={`grid ${chipGridCls} gap-1.5`}>
                        {chips.map(([text, val]) => (
                          <button
                            key={text}
                            type="button"
                            className={`${chipCls} h-8 w-full justify-center truncate`}
                            onClick={() => {
                              if (f.kind === 'lines') {
                                const arr = Array.isArray(cur) ? [...(cur as string[])] : [];
                                if (!arr.includes(String(val))) arr.push(String(val));
                                onChange(f.key, arr);
                              } else {
                                onChange(f.key, val);
                              }
                            }}
                          >
                            {text}
                          </button>
                        ))}
                        {f.recKey && rec && (
                          <button
                            type="button"
                            className={`${chipCls} h-8 w-full justify-center truncate`}
                            onClick={() => onChange(f.key, f.recKey === 'threads' ? rec.recommendedThreads : rec.recommendedThreadsBatch)}
                          >
                            이 PC 권장 {f.recKey === 'threads' ? rec.recommendedThreads : rec.recommendedThreadsBatch}
                          </button>
                        )}
                      </div>
                    );
                  })()}
                  {f.hint && <p className={hintCls}>{f.hint}</p>}
                </div>
              );
            })}
          </div>
        </div>
      );
    })}
  </div>
);

export const PcServerConnectionCard: React.FC<PcServerConnectionCardProps> = ({
  settings,
  onUpdateSettings,
  open,
  onOpenChange,
}) => {
  const [showToken, setShowToken] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<PcServerStatus | null>(null);
  const [probe, setProbe] = useState<{ ok: boolean; text: string } | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const isDesktop = isDesktopApp();
  const syncOnly = isPcServerSyncOnlyMode(settings);
  const configured = syncOnly ? hasPcServerSyncConfigured(settings) : hasPcServerConfigured(settings);
  const hostText = resolvePcServerBase(settings).replace(/^https?:\/\//, '');

  useEffect(() => {
    if (!configured) {
      setLiveStatus(null);
      return;
    }
    const ctrl = new AbortController();
    let active = true;
    void fetchPcServerStatus(settings, ctrl.signal)
      .then((st) => {
        if (active) setLiveStatus(st);
      })
      .catch(() => {
        if (active) setLiveStatus(null);
      });
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [configured, settings.pcServerBaseUrl, settings.pcServerAccessToken]);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleProbe = () =>
    runAction('probe', async () => {
      const res = await testPcServerConnection(settings);
      setProbe({ ok: res.ok, text: res.message });
      setLiveStatus(res.ok && res.status ? res.status : null);
    });

  const handleRescan = () =>
    runAction('rescan', async () => {
      await fetchPcServerModels(settings, true);
      const st = await fetchPcServerStatus(settings).catch(() => null);
      if (st) setLiveStatus(st);
      setNotice({ kind: 'ok', text: 'PC 서버의 모델 폴더를 다시 읽었습니다.' });
    });

  const handleUnload = () =>
    runAction('unload', async () => {
      await unloadPcServerEngine(settings);
      setNotice({ kind: 'ok', text: 'PC 서버의 LLM과 이미지 엔진을 모두 종료하고 VRAM을 반환했습니다.' });
    });

  const connected = Boolean(liveStatus) || Boolean(probe?.ok);
  const badgeText = !configured ? '미설정' : connected ? '연결됨' : '미연결';
  const summarySubtitle = !configured
    ? '주소 미설정 · LAN 또는 Tailscale 주소 입력'
    : liveStatus
      ? syncOnly
        ? `${hostText} · 데이터 동기화 연결됨`
        : `${hostText} · ${liveStatus.gpu?.deviceName || 'GPU'} · ${liveStatus.stateLabel}`
      : `${hostText} · 연결 확인 필요`;

  return (
    <CollapsibleBlock
      title="PC 서버 연결"
      subtitle={summarySubtitle}
      defaultOpen={false}
      open={open}
      onOpenChange={onOpenChange}
      headerRight={
        <span
          className={`px-2.5 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap ${
            connected
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : configured
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'bg-slate-500/12 text-slate-500 dark:text-[#9AA0A6]'
          }`}
        >
          {badgeText}
        </span>
      }
    >
      <div className="space-y-3 pt-2 min-w-0">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="min-w-0 space-y-1">
            <label className={labelCls}>서버 주소</label>
            <input
              type="text"
              inputMode="url"
              value={settings.pcServerBaseUrl || ''}
              onChange={(e) => onUpdateSettings({ pcServerBaseUrl: e.target.value })}
              placeholder="예: 192.168.0.10:8787"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className={numCls}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <label className={labelCls}>서버 비밀번호 (접속 토큰)</label>
            <div className="flex items-center gap-1.5">
              <input
                type={showToken ? 'text' : 'password'}
                value={settings.pcServerAccessToken || ''}
                onChange={(e) => onUpdateSettings({ pcServerAccessToken: e.target.value })}
                placeholder="PC 서버 비밀번호 또는 접속 토큰"
                autoComplete="off"
                spellCheck={false}
                className={`${numCls} min-w-0 flex-1`}
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                className={`${btnCls} min-h-[44px] w-11 px-0`}
                aria-label="서버 비밀번호 표시 전환"
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-[12px] text-slate-500 dark:text-slate-400">
              입력한 비밀번호는 기기 암호화 키볼트에 안전하게 저장됩니다.
            </p>
          </div>
        </div>
        {syncOnly ? (
          <div className="grid grid-cols-1 gap-1.5">
            <button
              type="button"
              disabled={!configured || Boolean(busy)}
              onClick={() => void handleProbe()}
              className={`${btnPrimaryCls} min-h-[42px] whitespace-nowrap kora-press`}
            >
              {busy === 'probe' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              연결 확인
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              disabled={!configured || Boolean(busy)}
              onClick={() => void handleProbe()}
              className={btnPrimaryCls}
            >
              {busy === 'probe' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              연결 확인
            </button>
            <button
              type="button"
              disabled={!configured || Boolean(busy)}
              onClick={() => void handleRescan()}
              className={btnCls}
            >
              {busy === 'rescan' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              폴더 재스캔
            </button>
            <button
              type="button"
              disabled={!configured || Boolean(busy)}
              onClick={() => void handleUnload()}
              className={`${btnCls} text-rose-500`}
            >
              {busy === 'unload' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
              VRAM 해제
            </button>
          </div>
        )}
        {!configured && (
          <p className="text-[12px] text-slate-500 dark:text-slate-400 leading-relaxed">
            {settings.pcServerEnabled === false && !syncOnly
              ? '서버 연동이 꺼져 있어 폴더 재스캔과 VRAM 해제를 사용할 수 없습니다.'
              : syncOnly
                ? 'PC 서버 주소를 입력하면 저장 데이터 동기화 연결을 확인할 수 있습니다.'
                : 'PC 서버 주소를 입력하면 연결 확인, 폴더 재스캔, VRAM 해제를 사용할 수 있습니다.'}
          </p>
        )}
        {probe && (
          <div
            className={`rounded-xl px-3 py-2 text-[12px] break-words border ${
              probe.ok
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
            }`}
          >
            {probe.text}
          </div>
        )}
        {notice && (
          <div
            role="status"
            className={`rounded-xl px-3 py-2 text-[12px] break-words border flex items-start gap-2 ${
              notice.kind === 'err'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {notice.kind === 'err' && <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
            <span className="min-w-0">{notice.text}</span>
          </div>
        )}
        <p className={hintCls}>
          {syncOnly
            ? '데이터 동기화만 모드입니다. PC AI 추론과 이미지 생성 연동은 꺼져 있으며 저장 데이터 동기화만 연결됩니다.'
            : 'LLM·이미지 엔진을 PC 서버 모드로 바꾸지 않아도 상시 연결할 수 있습니다. LAN 또는 Tailscale 주소를 입력하세요.'}
        </p>
      </div>
    </CollapsibleBlock>
  );
};

export const PcServerSettingsPanel: React.FC<PcServerSettingsPanelProps> = ({
  mode,
  settings,
  onUpdateSettings,
  onOpenServerSection,
  hideConnectionBlock = false,
  hideServerHubShortcut = false,
}) => {
  const [showToken, setShowToken] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [probe, setProbe] = useState<{ ok: boolean; text: string } | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [catalog, setCatalog] = useState<RonaServerModelsCatalog | null>(null);
  const [engineData, setEngineData] = useState<PcServerEngineSettingsResponse | null>(null);
  const [engineTab, setEngineTab] = useState<'image' | 'llm'>(mode);
  const [sdScope, setSdScope] = useState<'default' | 'model'>('default');
  const [llmScope, setLlmScope] = useState<'default' | 'model'>('default');
  const [sdDraft, setSdDraft] = useState<PcServerSdEngineSettings | null>(null);
  const [llmDraft, setLlmDraft] = useState<PcServerLlmEngineSettings | null>(null);
  const [showAdvancedSd, setShowAdvancedSd] = useState(false);
  const [guardNotes, setGuardNotes] = useState<string[]>([]);
  const [loraPick, setLoraPick] = useState('');

  const isDesktop = isDesktopApp();
  const configured = hasPcServerConfigured(settings);
  const llmModelId = settings.pcServerLlmModelId || '';
  const sdModelId = settings.pcServerSdModelId || '';

  useEffect(() => {
    setEngineTab(mode);
  }, [mode]);

  const llmModels = useMemo(() => (catalog?.models || []).filter((m) => m.category === 'llm'), [catalog]);
  const imageModels = useMemo(
    () => (catalog?.models || []).filter((m) => m.category === 'checkpoints' || m.category === 'diffusion_models'),
    [catalog]
  );
  const byCat = useCallback((cats: string[]) => (catalog?.models || []).filter((m) => cats.includes(m.category)), [catalog]);

  const loadAll = useCallback(
    async (rescan = false) => {
      if (!hasPcServerConfigured(settings)) return;
      setLoadingSettings(true);
      setLoadError(null);
      try {
        const [cat, eng] = await Promise.all([
          fetchPcServerModels(settings, rescan),
          fetchPcServerEngineSettings(settings, { sdModelId, llmModelId }),
        ]);
        setCatalog(cat);
        setEngineData(eng);
        setPcServerCtxHint('__default__', eng.llm_default.ctx_size);
        for (const [id, p] of Object.entries(eng.llm_models || {})) setPcServerCtxHint(id, p.ctx_size);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setLoadError(msg);
        throw err;
      } finally {
        setLoadingSettings(false);
      }
    },
    [settings, sdModelId, llmModelId]
  );

  useEffect(() => {
    if (!configured) {
      setEngineData(null);
      setLoadError(null);
      return;
    }
    void loadAll().catch(() => undefined);
    // 주소·토큰 입력 도중 매 글자마다 요청하지 않고, 패널 진입·연결 설정 시점에 불러옵니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, configured]);

  // 선택된 모델에 전용 오버라이드가 이미 있으면 모델 범위, 없으면 기본값 범위로 자동 맞춤
  useEffect(() => {
    if (!engineData) return;
    setSdScope(sdModelId && Boolean(engineData.sd_models?.[sdModelId]) ? 'model' : 'default');
  }, [engineData, sdModelId]);

  useEffect(() => {
    if (!engineData) return;
    setLlmScope(llmModelId && Boolean(engineData.llm_models?.[llmModelId]) ? 'model' : 'default');
  }, [engineData, llmModelId]);

  // SD 편집 초안 동기화
  useEffect(() => {
    if (!engineData) return;
    const src =
      sdScope === 'model' && sdModelId
        ? (engineData.sd_models?.[sdModelId] ?? engineData.sd_default)
        : engineData.sd_default;
    setSdDraft(normalizeSdDraft(src, engineData.server.sd_unload_grace_sec));
  }, [engineData, sdModelId, sdScope]);

  // HwAccelHubView 등 외부 화면에서 저장한 PC 서버 엔진 설정 양방향 동기화
  useEffect(() => {
    const onUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<PcServerEngineSettingsResponse>).detail;
      if (!detail || !detail.sd_default) return;
      setEngineData(detail);
    };
    window.addEventListener(PC_SERVER_ENGINE_SETTINGS_UPDATED_EVENT, onUpdated);
    return () => {
      window.removeEventListener(PC_SERVER_ENGINE_SETTINGS_UPDATED_EVENT, onUpdated);
    };
  }, []);

  // LLM 편집 초안 동기화
  useEffect(() => {
    if (!engineData) return;
    const src =
      llmScope === 'model' && llmModelId
        ? (engineData.llm_models?.[llmModelId] ?? engineData.llm_default)
        : engineData.llm_default;
    const g = applyLlmGuards({ ...src, llm_idle_timeout_sec: engineData.server.llm_idle_timeout_sec });
    setLlmDraft(g.preset);
    setGuardNotes(g.notes);
  }, [engineData, llmModelId, llmScope]);

  const run = async (key: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleProbe = () =>
    run('probe', async () => {
      const res = await testPcServerConnection(settings);
      setProbe({ ok: res.ok, text: res.message });
      if (res.ok) await loadAll();
    });

  const handleRescan = () =>
    run('rescan', async () => {
      await loadAll(true);
      setNotice({ kind: 'ok', text: 'PC 서버의 모델 폴더를 다시 읽었습니다.' });
    });

  const handleUnload = () =>
    run('unload', async () => {
      await unloadPcServerEngine(settings);
      setNotice({ kind: 'ok', text: 'PC 서버의 LLM과 이미지 엔진을 모두 종료하고 VRAM을 반환했습니다.' });
    });

  const rec = engineData?.cpu ?? null;

  const saveSd = () =>
    run('save-sd', async () => {
      if (!sdDraft) return;
      const targetModelId = sdScope === 'model' && sdModelId ? sdModelId : '';
      const out = await updatePcServerEngineSettings(settings, {
        sdModelId: targetModelId || undefined,
        sd: sdDraft,
      });
      setEngineData(out);
      setNotice({
        kind: 'ok',
        text: out.appliedMessage || '저장됨 — 다음 이미지 생성부터 적용됩니다.',
      });
    });

  const resetSdModelOverride = () =>
    run('del-sd', async () => {
      if (!sdModelId) return;
      const out = await updatePcServerEngineSettings(settings, {
        sdModelId,
        resetSdModel: true,
      });
      setEngineData(out);
      setSdScope('default');
      setNotice({ kind: 'ok', text: '이 모델의 전용 이미지 설정을 지웠습니다. 전체 기본 설정이 적용됩니다.' });
    });

  const saveLlm = () =>
    run('save-llm', async () => {
      if (!llmDraft) return;
      const g = applyLlmGuards(llmDraft);
      const targetModelId = llmScope === 'model' && llmModelId ? llmModelId : '';
      const out = await updatePcServerEngineSettings(settings, {
        llmModelId: targetModelId || undefined,
        llm: g.preset,
      });
      setEngineData(out);
      const warns = out.warnings || [];
      const baseMsg = out.appliedMessage || '저장됨 — 다음 대화 로드부터 적용됩니다.';
      setNotice({
        kind: warns.length > 0 ? 'warn' : 'ok',
        text: warns.length > 0 ? `${baseMsg} ${warns.join(' ')}` : baseMsg,
      });
    });

  const resetLlmModelOverride = () =>
    run('del-llm', async () => {
      if (!llmModelId) return;
      const out = await updatePcServerEngineSettings(settings, {
        llmModelId,
        resetLlmModel: true,
      });
      setEngineData(out);
      setLlmScope('default');
      setNotice({ kind: 'ok', text: '이 모델의 전용 LLM 설정을 지웠습니다. 전체 기본 설정이 적용됩니다.' });
    });

  const changeLlm = (key: string, value: unknown) => {
    setLlmDraft((prev) => {
      if (!prev) return prev;
      const g = applyLlmGuards({ ...prev, [key]: value } as PcServerLlmEngineSettings);
      setGuardNotes(g.notes);
      return g.preset;
    });
  };

  const changeSd = (key: string, value: unknown) => {
    setSdDraft((prev) => {
      if (!prev) return prev;
      if (key === 'attn_type') {
        const nextAttn = String(value ?? '').trim().toLowerCase() || 'sage';
        return {
          ...prev,
          attn_type: nextAttn,
          flash_attn: nextAttn !== 'off',
          flash_attn_mode: '',
        };
      }
      if (key === 'vae_tiling') {
        const on = Boolean(value);
        const curOverlap =
          typeof prev.vae_tile_overlap === 'number' && Number.isFinite(prev.vae_tile_overlap) ? prev.vae_tile_overlap : 0.125;
        return {
          ...prev,
          vae_tiling: on,
          vae_tile_overlap: on && curOverlap <= 0 ? 0.125 : curOverlap,
        };
      }
      return { ...prev, [key]: value } as PcServerSdEngineSettings;
    });
  };

  const sdFormValues = useMemo(() => {
    if (!sdDraft) return null;
    return {
      ...sdDraft,
    } as Record<string, unknown>;
  }, [sdDraft]);

  const addLora = (id: string) => {
    const m = byCat(['loras']).find((x) => x.id === id);
    if (!m) return;
    const cur = settings.activeLoras || [];
    if (cur.some((l) => l.filePath === m.id)) return;
    const item: ActiveLoraItem = {
      id: `lora-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: m.displayName,
      weight: 1,
      filePath: m.id,
      enabled: true,
    };
    onUpdateSettings({ activeLoras: [...cur, item] });
    setLoraPick('');
  };

  const modelSelect = (
    value: string,
    list: RonaServerModelItem[],
    onPick: (m: RonaServerModelItem | null) => void,
    emptyLabel: string
  ) => (
    <select
      aria-label={emptyLabel}
      value={value}
      onChange={(e) => onPick(list.find((m) => m.id === e.target.value) || null)}
      className={inputCls}
    >
      <option value="">{emptyLabel}</option>
      {list.map((m) => (
        <option key={m.id} value={m.id}>
          {m.displayName} ({fmtBytes(m.sizeBytes)})
        </option>
      ))}
    </select>
  );

  const active = mode === 'llm' ? isPcServerLlm(settings) : isPcServerImage(settings);
  const selectedSdName = sdModelId ? imageModels.find((m) => m.id === sdModelId)?.displayName || settings.pcServerSdModelLabel || '선택한 모델' : '';
  const selectedLlmName = llmModelId ? llmModels.find((m) => m.id === llmModelId)?.displayName || settings.pcServerLlmModelLabel || '선택한 모델' : '';
  const hostText = resolvePcServerBase(settings).replace(/^https?:\/\//, '');
  const activeLorasList = settings.activeLoras || [];
  const enabledLoraCount = activeLorasList.filter((l) => l.enabled !== false).length;
  const extraEncoderCount = [
    settings.pcServerSdClipLId,
    settings.pcServerSdClipGId,
    settings.pcServerSdT5xxlId,
    settings.pcServerSdLlmEncoderId,
  ].filter(Boolean).length;
  const imageModelSummary = [
    selectedSdName || '모델 미선택',
    settings.pcServerSdVaeId ? '외부 VAE' : null,
    extraEncoderCount > 0 ? `인코더 ${extraEncoderCount}개` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const nestedCardCls = 'border border-slate-200/75 dark:border-white/[0.08]';

  return (
    <div className="space-y-2.5 min-w-0">
      {mode === 'image' && !isDesktop && (
        <div
          data-testid="pc-server-image-route-banner"
          className={`rounded-xl px-3 py-2.5 border flex flex-wrap items-center justify-between gap-2 ${
            active
              ? 'bg-emerald-500/10 border-emerald-500/30'
              : 'bg-slate-500/[0.06] border-slate-200/75 dark:border-white/[0.08]'
          }`}
        >
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
              <Server className="w-3.5 h-3.5 shrink-0 text-[var(--kora-accent-text)]" />
              <span>이미지 생성 실행 위치</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                }`}
              >
                {active ? 'PC 서버' : '이 기기'}
              </span>
            </div>
            <p className={hintCls}>
              {active
                ? '현재 이미지 생성 요청이 연결된 PC 서버로 전송됩니다.'
                : '현재 이 기기에서 이미지가 생성됩니다. PC 서버에서 생성하려면 전환하세요.'}
            </p>
          </div>
          <div className="inline-flex rounded-xl p-0.5 bg-white/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-white/10 shrink-0">
            <button
              type="button"
              aria-pressed={!active}
              onClick={() => onUpdateSettings({ imageBackend: 'sd', pcServerImageActive: false })}
              className={`h-8 px-2.5 rounded-lg text-[12px] font-semibold transition-colors whitespace-nowrap ${
                !active
                  ? 'kora-btn-primary'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              이 기기
            </button>
            <button
              type="button"
              aria-pressed={active}
              disabled={!configured}
              onClick={() => onUpdateSettings({ imageBackend: 'custom_api', pcServerImageActive: true })}
              className={`h-8 px-2.5 rounded-lg text-[12px] font-semibold transition-colors whitespace-nowrap disabled:opacity-45 ${
                active
                  ? 'kora-btn-primary'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              PC 서버
            </button>
          </div>
        </div>
      )}
      {/* 상태 알림 배너 (접힘 블록 외부 상단 배치로 ServerHubView에서도 항상 노출) */}
      {notice && (
        <div
          role="status"
          className={`rounded-xl px-3 py-2 text-[12px] break-words border flex items-start gap-2 ${
            notice.kind === 'err'
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
              : notice.kind === 'warn'
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {notice.kind === 'err' && <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
          <span className="min-w-0">{notice.text}</span>
        </div>
      )}
      {/* PC 서버 연결 (기본 접힘 아코디언) */}
      {!hideConnectionBlock && (
      <CollapsibleBlock
        title="PC 서버 연결"
        subtitle={
          configured
            ? probe
              ? `${hostText} · ${probe.ok ? '연결됨' : '연결 실패'}`
              : hostText
            : '주소 미설정 · 클릭하여 서버 주소 입력'
        }
        defaultOpen={false}
        compact
        className={nestedCardCls}
        headerRight={
          <span
            className={`px-2 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap ${
              active
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-500/12 text-slate-500 dark:text-slate-400'
            }`}
          >
            {active ? '사용 중' : '대기'}
          </span>
        }
      >
        <div className="space-y-2.5 pt-1 min-w-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="min-w-0 space-y-1">
              <label className={labelCls}>서버 주소</label>
              <input
                type="text"
                inputMode="url"
                value={settings.pcServerBaseUrl || ''}
                onChange={(e) => onUpdateSettings({ pcServerBaseUrl: e.target.value })}
                placeholder="예: 192.168.0.10:8787"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className={numCls}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <label className={labelCls}>서버 비밀번호 (접속 토큰)</label>
              <div className="flex items-center gap-1.5">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={settings.pcServerAccessToken || ''}
                  onChange={(e) => onUpdateSettings({ pcServerAccessToken: e.target.value })}
                  placeholder="PC 서버 비밀번호 또는 접속 토큰"
                  autoComplete="off"
                  spellCheck={false}
                  className={`${numCls} min-w-0 flex-1`}
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className={`${btnCls} min-h-[44px] w-11 px-0`}
                  aria-label="서버 비밀번호 표시 전환"
                >
                  {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <p className="text-[12px] text-slate-500 dark:text-slate-400">
                기기 암호화 키볼트에 자동 보관됩니다.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <button type="button" disabled={!configured || Boolean(busy)} onClick={() => void handleProbe()} className={btnPrimaryCls}>
              {busy === 'probe' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              연결 확인
            </button>
            <button type="button" disabled={!configured || Boolean(busy)} onClick={() => void handleRescan()} className={btnCls}>
              {busy === 'rescan' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              폴더 재스캔
            </button>
            <button type="button" disabled={!configured || Boolean(busy)} onClick={() => void handleUnload()} className={`${btnCls} text-rose-500`}>
              {busy === 'unload' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
              VRAM 해제
            </button>
          </div>
          {probe && (
            <div
              className={`rounded-xl px-3 py-2 text-[12px] break-words border ${
                probe.ok
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
              }`}
            >
              {probe.text}
            </div>
          )}
          <p className={hintCls}>
            LAN 또는 Tailscale 주소를 입력하세요. PC 서버 모드에서는 이 기기의 온디바이스 엔진 설정을 건드리지 않습니다.
          </p>
        </div>
      </CollapsibleBlock>
      )}

      {/* 현재 모드 모델 선택 (기본 접힘 아코디언) */}
      {mode === 'llm' && (
        <CollapsibleBlock
          title="PC 서버 LLM 모델"
          subtitle={selectedLlmName || (llmModels.length ? '서버 기본 모델' : '모델 미선택')}
          defaultOpen={false}
          compact
          className={nestedCardCls}
          headerRight={
            <span className="px-2 py-0.5 rounded-full text-[12px] font-semibold bg-slate-500/12 text-slate-600 dark:text-slate-300 whitespace-nowrap tabular-nums">
              {llmModels.length > 0 ? <CountUpNumber value={llmModels.length} suffix="개" /> : '대기'}
            </span>
          }
        >
          <div className="space-y-1.5 pt-1 min-w-0">
            <label className={labelCls}>LLM 모델 선택</label>
            {modelSelect(
              llmModelId,
              llmModels,
              (m) => onUpdateSettings({ pcServerLlmModelId: m?.id || '', pcServerLlmModelLabel: m?.displayName || '' }),
              llmModels.length ? '서버 기본 모델' : '연결 확인 후 모델 목록이 표시됩니다'
            )}
            <p className={hintCls}>채팅 요청이 오면 서버가 모델을 자동으로 불러오고, 미사용 시간이 지나면 메모리를 반환합니다.</p>
          </div>
        </CollapsibleBlock>
      )}

      {mode === 'image' && (
        <>
          <CollapsibleBlock
            title="모델 · VAE · 텍스트 인코더"
            subtitle={imageModelSummary}
            defaultOpen={false}
            compact
            className={nestedCardCls}
            headerRight={
              <span
                className={`px-2 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap ${
                  sdModelId
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-500/12 text-slate-500 dark:text-slate-400'
                }`}
              >
                {sdModelId ? '선택됨' : '미선택'}
              </span>
            }
          >
            <div className="space-y-2.5 pt-1 min-w-0">
              <div className="space-y-1 min-w-0">
                <label className={labelCls}>이미지 모델</label>
                {modelSelect(
                  sdModelId,
                  imageModels,
                  (m) => onUpdateSettings({ pcServerSdModelId: m?.id || '', pcServerSdModelLabel: m?.displayName || '' }),
                  imageModels.length ? '모델을 선택해 주세요' : '연결 확인 후 모델 목록이 표시됩니다'
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1 min-w-0">
                  <label className={labelCls}>VAE</label>
                  {modelSelect(settings.pcServerSdVaeId || '', byCat(['vae']), (m) => onUpdateSettings({ pcServerSdVaeId: m?.id || '' }), '모델 기본 VAE')}
                </div>
                <div className="space-y-1 min-w-0">
                  <label className={labelCls}>텍스트 인코더 CLIP-L</label>
                  {modelSelect(settings.pcServerSdClipLId || '', byCat(['text_encoders']), (m) => onUpdateSettings({ pcServerSdClipLId: m?.id || '' }), '사용 안 함')}
                </div>
                <div className="space-y-1 min-w-0">
                  <label className={labelCls}>텍스트 인코더 CLIP-G</label>
                  {modelSelect(settings.pcServerSdClipGId || '', byCat(['text_encoders']), (m) => onUpdateSettings({ pcServerSdClipGId: m?.id || '' }), '사용 안 함')}
                </div>
                <div className="space-y-1 min-w-0">
                  <label className={labelCls}>텍스트 인코더 T5-XXL</label>
                  {modelSelect(settings.pcServerSdT5xxlId || '', byCat(['text_encoders']), (m) => onUpdateSettings({ pcServerSdT5xxlId: m?.id || '' }), '사용 안 함')}
                </div>
                <div className="space-y-1 min-w-0">
                  <label className={labelCls}>텍스트 인코더 LLM</label>
                  {modelSelect(
                    settings.pcServerSdLlmEncoderId || '',
                    byCat(['text_encoders', 'llm']),
                    (m) => onUpdateSettings({ pcServerSdLlmEncoderId: m?.id || '' }),
                    '사용 안 함'
                  )}
                </div>
                <div className="space-y-1 min-w-0">
                  <label className={labelCls}>업스케일러</label>
                  <select
                    aria-label="업스케일러 선택"
                    value={settings.pcServerSdUpscalerModel || ''}
                    onChange={(e) => onUpdateSettings({ pcServerSdUpscalerModel: e.target.value })}
                    className={numCls}
                  >
                    <option value="">자동 / 기본값</option>
                    {byCat(['upscalers']).map((m) => {
                      const val = m.displayName || m.filename || m.id;
                      return (
                        <option key={m.id} value={val}>
                          {val}
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>
            </div>
          </CollapsibleBlock>

          <CollapsibleBlock
            title="LoRA"
            subtitle={
              activeLorasList.length > 0
                ? `활성 ${enabledLoraCount}개 · 등록 ${activeLorasList.length}개`
                : '선택된 LoRA 없음'
            }
            defaultOpen={false}
            compact
            className={nestedCardCls}
            headerRight={
              <span className="px-2 py-0.5 rounded-full text-[12px] font-semibold bg-slate-500/12 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                {enabledLoraCount}개
              </span>
            }
          >
            <div className="space-y-2.5 pt-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <div className="min-w-0 flex-1">
                  {modelSelect(loraPick, byCat(['loras']), (m) => setLoraPick(m?.id || ''), 'LoRA를 선택해 추가')}
                </div>
                <button type="button" disabled={!loraPick} onClick={() => addLora(loraPick)} className={`${btnCls} w-10 px-0`} aria-label="LoRA 추가">
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              {activeLorasList.length > 0 && (
                <div className="space-y-1.5">
                  {activeLorasList.map((l) => (
                    <div key={l.id} className="kora-glass-tile flex items-center gap-2 px-2.5 py-1.5 rounded-xl min-w-0">
                      <input
                        type="checkbox"
                        checked={l.enabled !== false}
                        onChange={(e) =>
                          onUpdateSettings({
                            activeLoras: activeLorasList.map((x) => (x.id === l.id ? { ...x, enabled: e.target.checked } : x)),
                          })
                        }
                        className="accent-[var(--kora-accent)] w-4 h-4 shrink-0"
                      />
                      <span className="min-w-0 flex-1 truncate text-xs text-slate-800 dark:text-slate-100">{l.name}</span>
                      <div className="w-20 shrink-0">
                        <NumericInput
                          value={l.weight}
                          min={-2}
                          max={2}
                          allowFloat
                          allowNegative
                          ariaLabel={`${l.name} 가중치`}
                          onChange={(n) =>
                            onUpdateSettings({
                              activeLoras: activeLorasList.map((x) => (x.id === l.id ? { ...x, weight: n } : x)),
                            })
                          }
                          className={`${numCls} h-8`}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ activeLoras: activeLorasList.filter((x) => x.id !== l.id) })}
                        className="shrink-0 text-slate-400 hover:text-rose-500"
                        aria-label="LoRA 제거"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CollapsibleBlock>
        </>
      )}

      {/* PC 엔진 상세 설정: 단일 목적 패널(hideConnectionBlock)에서는 중복 탭·아코디언 없이 바로 평탄하게 표시 */}
      {configured && (() => {
        const activeEngineTab = hideConnectionBlock ? mode : engineTab;
        const engineSettingsBody = (
          <div className="space-y-3 pt-1 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className={hintCls}>변경한 값은 PC에 즉시 저장되며 안드로이드 온디바이스 설정과 분리됩니다.</p>
              <button
                type="button"
                disabled={loadingSettings || Boolean(busy)}
                onClick={() => void loadAll().catch(() => undefined)}
                className={`${btnCls} min-h-[32px] px-2.5 text-[12px]`}
              >
                {loadingSettings ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                다시 불러오기
              </button>
            </div>

          {loadingSettings && !engineData && (
            <SkeletonRowList rows={3} className="py-1" />
          )}

          {loadError && !engineData && (
            <div className="rounded-xl px-3 py-2.5 text-[12px] bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="kora-selectable select-text min-w-0 break-words">
                  {isDesktop ? `로컬 엔진 연결 확인 중 · ${loadError}` : loadError}
                </span>
              </div>
              {isDesktop && (
                <button
                  type="button"
                  data-testid="pc-panel-restart-local-engine-btn"
                  disabled={Boolean(busy)}
                  onClick={() =>
                    void run('restart-local', async () => {
                      const res = await restartDesktopLocalServer(onUpdateSettings);
                      if (!res.ok) {
                        throw new Error(res.error || '로컬 엔진 재시작에 실패했습니다.');
                      }
                      await loadAll();
                      setNotice({ kind: 'ok', text: '로컬 엔진을 다시 시작했습니다.' });
                    })
                  }
                  className={`${btnCls} min-h-[38px] px-3 text-[12px] shrink-0`}
                >
                  {busy === 'restart-local' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  로컬 엔진 재시작
                </button>
              )}
            </div>
          )}

          {engineData && (
            <>
              {/* 단일 목적(hideConnectionBlock)에서는 중복 탭 전환 바 숨김 */}
              {!hideConnectionBlock && (
              <div
                role="tablist"
                aria-label="PC 엔진 설정 종류"
                className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.05]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeEngineTab === 'image'}
                  onClick={() => setEngineTab('image')}
                  className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 min-w-0 transition-colors ${
                    activeEngineTab === 'image'
                      ? 'bg-white dark:bg-slate-800 text-[var(--kora-accent-text)] shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">PC 이미지 엔진 설정</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeEngineTab === 'llm'}
                  onClick={() => setEngineTab('llm')}
                  className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 min-w-0 transition-colors ${
                    activeEngineTab === 'llm'
                      ? 'bg-white dark:bg-slate-800 text-[var(--kora-accent-text)] shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Cpu className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">PC LLM 엔진 설정</span>
                </button>
              </div>
              )}

              {/* PC 이미지 엔진 설정 */}
              {activeEngineTab === 'image' && sdDraft && sdFormValues && (
                <div className="space-y-3 pt-1 min-w-0">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white break-words">
                        적용 대상 · {sdScope === 'model' && selectedSdName ? selectedSdName : '전체 기본 설정'}
                      </span>
                    </div>
                    {sdModelId && (
                      <div
                        className={`grid ${
                          sdScope === 'model' && engineData.sd_models?.[sdModelId]
                            ? 'grid-cols-3'
                            : 'grid-cols-2'
                        } gap-1.5 w-full sm:w-auto shrink-0`}
                      >
                        <button
                          type="button"
                          onClick={() => setSdScope('default')}
                          className={`h-8 w-full px-2 rounded-lg text-[12px] font-semibold flex items-center justify-center whitespace-nowrap min-w-0 ${
                            sdScope === 'default'
                              ? 'kora-btn-primary'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <span className="truncate">전체 기본</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSdScope('model')}
                          className={`h-8 w-full px-2 rounded-lg text-[12px] font-semibold flex items-center justify-center whitespace-nowrap min-w-0 ${
                            sdScope === 'model'
                              ? 'kora-btn-primary'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <span className="truncate">선택 모델 전용</span>
                        </button>
                        {sdScope === 'model' && engineData.sd_models?.[sdModelId] && (
                          <button
                            type="button"
                            disabled={Boolean(busy)}
                            onClick={() => void resetSdModelOverride()}
                            className={`${btnCls} h-8 w-full px-2 text-[12px] text-rose-500 justify-center whitespace-nowrap min-w-0`}
                          >
                            <X className="w-3 h-3 shrink-0" />
                            <span className="truncate">전용 삭제</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <PresetForm
                    sections={SD_PRIMARY_SECTIONS}
                    values={sdFormValues}
                    catalog={catalog}
                    rec={rec}
                    onChange={changeSd}
                  />

                  <div className="pt-0.5">
                    <button
                      type="button"
                      onClick={() => setShowAdvancedSd((v) => !v)}
                      className={`${btnCls} w-full justify-between`}
                    >
                      <span>고급 이미지 옵션</span>
                      {showAdvancedSd ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
                    </button>
                    {showAdvancedSd && (
                      <div className="pt-2.5">
                        <PresetForm
                          sections={SD_ADVANCED_SECTIONS}
                          values={sdFormValues}
                          catalog={catalog}
                          rec={rec}
                          onChange={changeSd}
                        />
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      disabled={!engineData.recommended || Boolean(busy)}
                      onClick={() => {
                        if (!engineData.recommended) return;
                        setSdDraft(normalizeSdDraft(engineData.recommended.sd, sdDraft.sd_unload_grace_sec));
                        setNotice({ kind: 'ok', text: '8GB VRAM 추천값을 채웠습니다. 저장 버튼을 눌러 PC에 반영하세요.' });
                      }}
                      className={btnCls}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      8GB VRAM 추천 프리셋
                    </button>
                    <button type="button" disabled={Boolean(busy)} onClick={() => void saveSd()} className={btnPrimaryCls}>
                      {busy === 'save-sd' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                      {busy === 'save-sd' ? '저장 중...' : 'PC에 이미지 설정 저장'}
                    </button>
                  </div>
                </div>
              )}

              {/* PC LLM 엔진 설정 */}
              {activeEngineTab === 'llm' && llmDraft && (
                <div className="space-y-3 pt-1 min-w-0">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white break-words">
                        적용 대상 · {llmScope === 'model' && selectedLlmName ? selectedLlmName : '전체 기본 설정'}
                      </span>
                      {engineData.engine?.llmRunning && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap ${
                              engineData.engine.llmEngineKind === 'bmoe'
                                ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            활성: {engineData.engine.llmActiveBackend || (engineData.engine.llmEngineKind === 'bmoe' ? 'BigMoeOnEdge CUDA' : 'llama.cpp')}
                          </span>
                          <span className={hintCls}>
                            {engineData.engine.llmModelName || '불러옴'}
                            {engineData.engine.llmRoutingReason ? ` · ${engineData.engine.llmRoutingReason}` : ''}
                          </span>
                        </div>
                      )}
                    </div>
                    {llmModelId && (
                      <div
                        className={`grid ${
                          llmScope === 'model' && engineData.llm_models?.[llmModelId]
                            ? 'grid-cols-3'
                            : 'grid-cols-2'
                        } gap-1.5 w-full sm:w-auto shrink-0`}
                      >
                        <button
                          type="button"
                          onClick={() => setLlmScope('default')}
                          className={`h-8 w-full px-2 rounded-lg text-[12px] font-semibold flex items-center justify-center whitespace-nowrap min-w-0 ${
                            llmScope === 'default'
                              ? 'kora-btn-primary'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <span className="truncate">전체 기본</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setLlmScope('model')}
                          className={`h-8 w-full px-2 rounded-lg text-[12px] font-semibold flex items-center justify-center whitespace-nowrap min-w-0 ${
                            llmScope === 'model'
                              ? 'kora-btn-primary'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <span className="truncate">선택 모델 전용</span>
                        </button>
                        {llmScope === 'model' && engineData.llm_models?.[llmModelId] && (
                          <button
                            type="button"
                            disabled={Boolean(busy)}
                            onClick={() => void resetLlmModelOverride()}
                            className={`${btnCls} h-8 w-full px-2 text-[12px] text-rose-500 justify-center whitespace-nowrap min-w-0`}
                          >
                            <X className="w-3 h-3 shrink-0" />
                            <span className="truncate">전용 삭제</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {guardNotes.map((n) => (
                    <div
                      key={n}
                      className="rounded-xl px-3 py-2 text-[12px] bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 break-words"
                    >
                      {n}
                    </div>
                  ))}

                  <PresetForm
                    sections={LLM_SECTIONS}
                    values={llmDraft as unknown as Record<string, unknown>}
                    catalog={catalog}
                    rec={rec}
                    onChange={changeLlm}
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      disabled={!engineData.recommended || Boolean(busy)}
                      onClick={() => {
                        if (!engineData.recommended) return;
                        const g = applyLlmGuards({
                          ...engineData.recommended.llm,
                          llm_idle_timeout_sec: llmDraft.llm_idle_timeout_sec,
                        });
                        setLlmDraft(g.preset);
                        setGuardNotes(g.notes);
                        setNotice({ kind: 'ok', text: '8GB VRAM 추천값을 채웠습니다. 저장 버튼을 눌러 PC에 반영하세요.' });
                      }}
                      className={btnCls}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      8GB VRAM 추천 프리셋
                    </button>
                    <button type="button" disabled={Boolean(busy)} onClick={() => void saveLlm()} className={btnPrimaryCls}>
                      {busy === 'save-llm' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                      {busy === 'save-llm' ? '저장 중...' : 'PC에 LLM 설정 저장'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
          </div>
        );

        if (hideConnectionBlock) {
          return (
            <div className={`rounded-2xl p-3 bg-slate-900/[0.02] dark:bg-white/[0.02] ${nestedCardCls}`}>
              {engineSettingsBody}
            </div>
          );
        }

        return (
          <CollapsibleBlock
            title="PC 엔진 상세 설정"
            subtitle={
              mode === 'image'
                ? `이미지 · ${sdScope === 'model' && selectedSdName ? selectedSdName : '전체 기본'}`
                : `LLM · ${llmScope === 'model' && selectedLlmName ? selectedLlmName : '전체 기본'}`
            }
            defaultOpen={false}
            compact
            className={nestedCardCls}
            headerRight={
              engineData ? (
                <span className="px-2 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                  준비됨
                </span>
              ) : loadingSettings ? (
                <SkeletonPill className="h-5 w-14" label="PC 엔진 설정 불러오는 중" />
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap bg-slate-500/12 text-slate-500 dark:text-slate-400">
                  대기
                </span>
              )
            }
          >
            {engineSettingsBody}
          </CollapsibleBlock>
        );
      })()}

      {/* 데이터 동기화 · 기기 연동 바로가기 */}
      {!hideServerHubShortcut && (
      <div className="rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-slate-900/[0.025] dark:bg-white/[0.025] px-3 py-2.5 flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Server className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
          <span className="text-[12px] text-slate-600 dark:text-slate-300 leading-snug break-words">
            {isDesktop
              ? '데이터 동기화 · PC 서버 · 업데이트는 설정 > 로컬 엔진 · 기기 연동에서 관리합니다.'
              : '데이터 동기화 · PC 서버 · 원격 업데이트는 홈 > 서버 · 기기 연동에서 관리합니다.'}
          </span>
        </div>
        {onOpenServerSection && (
          <button
            type="button"
            onClick={onOpenServerSection}
            className="kora-btn-glass min-h-[38px] px-3 rounded-lg text-[12px] font-semibold text-[var(--kora-accent-text)] shrink-0 whitespace-nowrap"
          >
            {isDesktop ? '로컬 엔진 · 기기 연동 열기' : '홈 > 서버 · 기기 연동 열기'}
          </button>
        )}
      </div>
      )}
    </div>
  );
};

export { describePcServerStatus };
