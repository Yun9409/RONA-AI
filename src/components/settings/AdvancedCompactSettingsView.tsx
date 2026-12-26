import React, { useState } from 'react';
import { ArrowLeft, HelpCircle, Plus, Share2, Trash2, X } from 'lucide-react';
import type { EngineSettings, KvCacheQuantType } from '../../types/studio';

interface SamplingPresetItem {
  id: string;
  label: string;
  builtin?: boolean;
  values: {
    temperature: number;
    dynatempRange: number;
    topP: number;
    topK: number;
    minP: number;
    repeatPenalty: number;
  };
}

const CUSTOM_SAMPLING_PRESETS_KEY = 'rona_custom_sampling_presets_v1';

const BUILTIN_SAMPLING_PRESETS: SamplingPresetItem[] = [
  {
    id: 'precise',
    label: '정확',
    builtin: true,
    values: { temperature: 0.35, dynatempRange: 0, topP: 0.85, topK: 20, minP: 0.08, repeatPenalty: 1.08 },
  },
  {
    id: 'balanced',
    label: '기본',
    builtin: true,
    values: { temperature: 0.75, dynatempRange: 0, topP: 0.92, topK: 40, minP: 0.05, repeatPenalty: 1.1 },
  },
  {
    id: 'creative',
    label: '창의',
    builtin: true,
    values: { temperature: 1.05, dynatempRange: 0.2, topP: 0.96, topK: 80, minP: 0.03, repeatPenalty: 1.06 },
  },
];

function loadCustomSamplingPresets(): SamplingPresetItem[] {
  try {
    const raw = localStorage.getItem(CUSTOM_SAMPLING_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCustomSamplingPresets(list: SamplingPresetItem[]): void {
  try {
    localStorage.setItem(CUSTOM_SAMPLING_PRESETS_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

const ACCEL_OPTIONS: ReadonlyArray<{ id: EngineSettings['llamaAccelerator']; label: string }> = [
  { id: 'cpu', label: '없음' },
  { id: 'opencl', label: 'OpenCL' },
  { id: 'vulkan', label: 'Vulkan' },
  { id: 'hexagon', label: 'Qualcomm NPU' },
];

const KV_QUANT_OPTIONS: ReadonlyArray<KvCacheQuantType> = ['f16', 'bf16', 'q8_0', 'q4_0', 'iq4_nl'];

const VISION_ACCEL_OPTIONS: ReadonlyArray<{ id: 'auto' | 'gpu' | 'npu' | 'cpu'; label: string }> = [
  { id: 'auto', label: '자동' },
  { id: 'gpu', label: 'GPU' },
  { id: 'npu', label: 'NPU' },
  { id: 'cpu', label: 'CPU' },
];

interface HelpLabelProps {
  id: string;
  label: string;
  helpText: string;
  openHelpId: string | null;
  onToggleHelp: (id: string) => void;
}

const HelpLabel: React.FC<HelpLabelProps> = ({ id, label, helpText, openHelpId, onToggleHelp }) => (
  <div className="relative flex items-center gap-1.5 min-w-0">
    <span className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">{label}</span>
    <button
      type="button"
      onClick={() => onToggleHelp(id)}
      aria-label={`${label} 도움말`}
      className="w-6 h-6 rounded-full flex items-center justify-center text-[var(--kora-text-muted)] hover:text-[var(--kora-accent-text)] shrink-0"
    >
      <HelpCircle className="w-3.5 h-3.5" />
    </button>
    {openHelpId === id && (
      <div
        role="tooltip"
        className="absolute left-0 top-7 z-30 w-60 max-w-[75vw] rounded-xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-3 text-xs text-[var(--kora-text-secondary)] shadow-xl leading-relaxed"
      >
        <div className="flex items-start justify-between gap-2">
          <span>{helpText}</span>
          <button
            type="button"
            onClick={() => onToggleHelp(id)}
            className="text-[var(--kora-text-muted)] hover:text-[var(--kora-text)] shrink-0"
            aria-label="도움말 닫기"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    )}
  </div>
);

interface CompactNumberRowProps {
  id: string;
  label: string;
  help: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  openHelpId: string | null;
  onToggleHelp: (id: string) => void;
  onChange: (next: number) => void;
}

const CompactNumberRow: React.FC<CompactNumberRowProps> = ({
  id,
  label,
  help,
  value,
  step = 0.05,
  min,
  max,
  openHelpId,
  onToggleHelp,
  onChange,
}) => (
  <div className="min-h-[48px] px-4 py-2 flex items-center justify-between gap-3">
    <HelpLabel id={id} label={label} helpText={help} openHelpId={openHelpId} onToggleHelp={onToggleHelp} />
    <input
      type="number"
      step={step}
      min={min}
      max={max}
      value={Number.isFinite(value) ? value : 0}
      onChange={(e) => {
        const num = Number(e.target.value);
        if (Number.isFinite(num)) onChange(num);
      }}
      className="w-24 min-h-[36px] px-2.5 rounded-xl border border-[var(--kora-border-strong)] bg-[var(--kora-bg)] text-right text-xs font-semibold tabular-nums text-[var(--kora-text)] shrink-0"
    />
  </div>
);

interface CompactToggleRowProps {
  id: string;
  label: string;
  help: string;
  checked: boolean;
  openHelpId: string | null;
  onToggleHelp: (id: string) => void;
  onChange: (next: boolean) => void;
}

const CompactToggleRow: React.FC<CompactToggleRowProps> = ({
  id,
  label,
  help,
  checked,
  openHelpId,
  onToggleHelp,
  onChange,
}) => (
  <div className="min-h-[48px] px-4 py-2 flex items-center justify-between gap-3">
    <HelpLabel id={id} label={label} helpText={help} openHelpId={openHelpId} onToggleHelp={onToggleHelp} />
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
        checked ? 'bg-[var(--kora-accent)]' : 'bg-slate-300 dark:bg-zinc-700'
      }`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
          checked ? 'translate-x-[22px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  </div>
);

interface AdvancedCompactSettingsViewProps {
  settings: EngineSettings;
  modelCount: number;
  messageCount: number;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onBack: () => void;
}

export const AdvancedCompactSettingsView: React.FC<AdvancedCompactSettingsViewProps> = ({
  settings,
  modelCount,
  messageCount,
  onUpdateSettings,
  onBack,
}) => {
  const [openHelpId, setOpenHelpId] = useState<string | null>(null);
  const [customPresets, setCustomPresets] = useState<SamplingPresetItem[]>(loadCustomSamplingPresets);
  const [newPresetOpen, setNewPresetOpen] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [shareToast, setShareToast] = useState<string | null>(null);

  const toggleHelp = (id: string) => {
    setOpenHelpId((prev) => (prev === id ? null : id));
  };

  const allPresets = [...BUILTIN_SAMPLING_PRESETS, ...customPresets];

  const applyPreset = (preset: SamplingPresetItem) => {
    onUpdateSettings({
      temperature: preset.values.temperature,
      dynatempRange: preset.values.dynatempRange,
      topP: preset.values.topP,
      topK: preset.values.topK,
      minP: preset.values.minP,
      repeatPenalty: preset.values.repeatPenalty,
    });
  };

  const handleSaveCustomPreset = () => {
    const clean = newPresetName.trim();
    if (!clean) return;
    const created: SamplingPresetItem = {
      id: `custom-${Date.now()}`,
      label: clean,
      values: {
        temperature: settings.temperature,
        dynatempRange: settings.dynatempRange,
        topP: settings.topP,
        topK: settings.topK,
        minP: settings.minP,
        repeatPenalty: settings.repeatPenalty,
      },
    };
    const next = [...customPresets, created];
    setCustomPresets(next);
    saveCustomSamplingPresets(next);
    setNewPresetName('');
    setNewPresetOpen(false);
  };

  const handleDeleteCustomPreset = (id: string) => {
    const next = customPresets.filter((p) => p.id !== id);
    setCustomPresets(next);
    saveCustomSamplingPresets(next);
  };

  const handleShareDiagnostics = async () => {
    const payload = {
      timestamp: new Date().toISOString(),
      runtime: settings.activeLlmRuntime,
      pcServerLlmActive: Boolean(settings.pcServerLlmActive),
      accelerator: settings.llamaAccelerator,
      nGpuLayers: settings.nGpuLayers,
      kvCache: `${settings.kvCacheTypeK}/${settings.kvCacheTypeV}`,
      contextSize: settings.contextSize,
      maxTokens: settings.maxTokens,
      batchSize: settings.batchSize,
      threads: settings.llamaThreads ?? settings.nThreads,
      flashAttn: settings.flashAttn,
      useMmap: settings.useMmap,
      visionAccelerator: settings.visionAccelerator || 'auto',
      visionMaxImagePx: settings.visionMaxImagePx || 1024,
      voiceProvider: settings.voiceRouting?.ttsProvider || 'auto_korean_best',
      modelCount,
      messageCount,
    };
    const text = JSON.stringify(payload, null, 2);
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: 'RONA 진단 로그', text });
      } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      setShareToast('민감 키가 제외된 진단 로그를 공유 준비했습니다.');
    } catch {
      setShareToast('진단 로그를 클립보드에 복사했습니다.');
    }
    window.setTimeout(() => setShareToast(null), 2600);
  };

  const currentAccel = settings.llamaAccelerator === 'auto' ? 'vulkan' : settings.llamaAccelerator;

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 pt-3 pb-28 space-y-5">
        <header className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] min-w-[44px] -ml-2 rounded-xl flex items-center justify-center text-[var(--kora-text)] hover:bg-[var(--kora-surface-2)]"
            aria-label="설정으로 돌아가기"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[18px] font-bold text-[var(--kora-text)]">고급 설정</h1>
        </header>

        {/* Sampling Preset Chips */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {allPresets.map((preset) => {
              const active =
                Math.abs(settings.temperature - preset.values.temperature) < 0.01 &&
                Math.abs(settings.topP - preset.values.topP) < 0.01;
              return (
                <div key={preset.id} className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className={`min-h-[38px] px-3.5 rounded-full text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[var(--kora-accent)] text-white'
                        : 'bg-[var(--kora-surface-1)] border border-[var(--kora-border)] text-[var(--kora-text-secondary)]'
                    }`}
                  >
                    {preset.label}
                  </button>
                  {!preset.builtin && (
                    <button
                      type="button"
                      onClick={() => handleDeleteCustomPreset(preset.id)}
                      aria-label={`${preset.label} 삭제`}
                      className="w-7 h-7 rounded-full flex items-center justify-center text-rose-500 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => setNewPresetOpen((v) => !v)}
              className="min-h-[38px] px-3 rounded-full bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-xs font-semibold inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>새로 만들기</span>
            </button>
          </div>
          {newPresetOpen && (
            <div className="flex gap-2">
              <input
                type="text"
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                placeholder="현재 수치로 저장할 프리셋 이름"
                className="flex-1 min-w-0 min-h-[40px] px-3 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] text-xs text-[var(--kora-text)]"
              />
              <button
                type="button"
                onClick={handleSaveCustomPreset}
                className="min-h-[40px] px-3.5 rounded-xl bg-[var(--kora-accent)] text-white text-xs font-semibold"
              >
                저장
              </button>
            </div>
          )}
        </section>

        {/* Sampling */}
        <section className="space-y-2">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">샘플링</h2>
          <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)]">
            <CompactNumberRow
              id="temp"
              label="Temperature"
              help="값이 높을수록 답변 표현이 다양해지고, 낮을수록 일관되고 정확해집니다."
              value={settings.temperature}
              step={0.05}
              min={0}
              max={2}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ temperature: v })}
            />
            <CompactNumberRow
              id="dynatemp"
              label="동적 온도 범위"
              help="문맥 불확실성에 따라 온도를 자동으로 조절하는 변동 폭입니다."
              value={settings.dynatempRange}
              step={0.05}
              min={0}
              max={2}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ dynatempRange: v })}
            />
            <CompactNumberRow
              id="topP"
              label="Top P"
              help="누적 확률 상위 구간 안의 후보 단어만 선택하도록 제한합니다."
              value={settings.topP}
              step={0.02}
              min={0}
              max={1}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ topP: v })}
            />
            <CompactNumberRow
              id="topK"
              label="Top K"
              help="매 단계에서 확률이 가장 높은 K개 단어만 후보로 남깁니다."
              value={settings.topK}
              step={1}
              min={0}
              max={200}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ topK: Math.round(v) })}
            />
            <CompactNumberRow
              id="minP"
              label="Min P"
              help="최고 확률 단어 대비 최소 비율 미만인 엉뚱한 단어를 걸러냅니다."
              value={settings.minP}
              step={0.01}
              min={0}
              max={1}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ minP: v })}
            />
            <CompactNumberRow
              id="ctx"
              label="컨텍스트 길이"
              help="모델이 한 번에 기억할 수 있는 최대 대화 토큰 길이입니다."
              value={settings.contextSize}
              step={1024}
              min={1024}
              max={131072}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ contextSize: Math.round(v) })}
            />
            <CompactNumberRow
              id="maxTok"
              label="최대 응답 길이"
              help="한 번의 응답에서 생성할 최대 토큰 수이며 -1은 제한 없음입니다."
              value={settings.maxTokens}
              step={128}
              min={-1}
              max={32768}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ maxTokens: Math.round(v) })}
            />
            <CompactNumberRow
              id="xtcProb"
              label="XTC 확률"
              help="진부한 상위 표현을 일정 확률로 제외해 문체를 신선하게 만듭니다."
              value={settings.xtcProbability}
              step={0.05}
              min={0}
              max={1}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ xtcProbability: v })}
            />
            <CompactNumberRow
              id="xtcThresh"
              label="XTC 임계값"
              help="XTC 제외 대상이 되는 최소 단어 확률 기준선입니다."
              value={settings.xtcThreshold}
              step={0.05}
              min={0}
              max={0.5}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ xtcThreshold: v })}
            />
          </div>
        </section>

        {/* Repetition Control */}
        <section className="space-y-2">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">반복 제어</h2>
          <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)]">
            <CompactNumberRow
              id="repPen"
              label="반복 페널티"
              help="최근 등장한 단어를 다시 쓰지 않도록 억제하는 강도입니다."
              value={settings.repeatPenalty}
              step={0.02}
              min={1}
              max={2}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ repeatPenalty: v })}
            />
            <CompactNumberRow
              id="dryMult"
              label="DRY 배수"
              help="같은 문장 패턴이 반복될 때 감점을 부여하는 강도이며 0이면 꺼집니다."
              value={settings.dryMultiplier}
              step={0.1}
              min={0}
              max={3}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ dryMultiplier: v })}
            />
            <CompactNumberRow
              id="dryBase"
              label="DRY 기본값"
              help="연속 반복 길이가 길어질수록 감점을 키우는 지수 밑값입니다."
              value={settings.dryBase}
              step={0.05}
              min={1}
              max={3}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ dryBase: v })}
            />
            <CompactNumberRow
              id="dryAllow"
              label="DRY 허용 길이"
              help="감점을 적용하지 않고 허용할 짧은 구절 반복 길이입니다."
              value={settings.dryAllowedLength}
              step={1}
              min={1}
              max={16}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ dryAllowedLength: Math.round(v) })}
            />
            <CompactNumberRow
              id="repRange"
              label="반복 페널티 범위"
              help="반복 검사를 수행할 최근 토큰 길이입니다."
              value={settings.repeatPenaltyRange}
              step={16}
              min={0}
              max={2048}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ repeatPenaltyRange: Math.round(v) })}
            />
          </div>
        </section>

        {/* Hardware Acceleration & CPU */}
        <section className="space-y-2">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">하드웨어 가속 · CPU</h2>
          <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)]">
            <div className="min-h-[52px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <HelpLabel
                id="accel"
                label="하드웨어 가속"
                helpText="로컬 모델 연산에 사용할 GPU 또는 NPU 백엔드를 선택합니다."
                openHelpId={openHelpId}
                onToggleHelp={toggleHelp}
              />
              <div className="flex flex-wrap gap-1">
                {ACCEL_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ llamaAccelerator: opt.id })}
                    className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold ${
                      currentAccel === opt.id
                        ? 'bg-[var(--kora-accent)] text-white'
                        : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <CompactNumberRow
              id="ngl"
              label="오프로딩 레이어 수"
              help="가속기에 올릴 모델 레이어 수이며 -1은 가능한 모든 레이어를 올립니다."
              value={settings.nGpuLayers}
              step={1}
              min={-1}
              max={200}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ nGpuLayers: Math.round(v) })}
            />

            <div className="min-h-[52px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <HelpLabel
                id="kv"
                label="KV 캐시 양자화"
                helpText="낮은 정밀도를 선택하면 긴 대화에서 메모리 사용량을 크게 줄입니다."
                openHelpId={openHelpId}
                onToggleHelp={toggleHelp}
              />
              <div className="flex flex-wrap gap-1">
                {KV_QUANT_OPTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => onUpdateSettings({ kvCacheTypeK: q, kvCacheTypeV: q })}
                    className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold ${
                      settings.kvCacheTypeK === q
                        ? 'bg-[var(--kora-accent)] text-white'
                        : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]'
                    }`}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            <CompactNumberRow
              id="threads"
              label="스레드 수"
              help="CPU 연산에 사용할 스레드 수이며 0은 기기에 맞춰 자동 설정됩니다."
              value={settings.llamaThreads ?? settings.nThreads}
              step={1}
              min={0}
              max={32}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => {
                const n = Math.max(0, Math.round(v));
                onUpdateSettings({ llamaThreads: n, nThreads: n || settings.nThreads });
              }}
            />

            <CompactNumberRow
              id="batch"
              label="배치 크기"
              help="입력 프롬프트를 한 번에 처리하는 토큰 묶음 크기입니다."
              value={settings.batchSize}
              step={64}
              min={64}
              max={4096}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ batchSize: Math.round(v) })}
            />

            <CompactToggleRow
              id="flash"
              label="Flash Attention"
              help="긴 문맥에서 메모리 효율과 처리 속도를 높이는 최적화를 사용합니다."
              checked={settings.flashAttn !== 'off'}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(next) => onUpdateSettings({ flashAttn: next ? 'on' : 'off' })}
            />

            <CompactToggleRow
              id="nommap"
              label="MMap 사용 안 함"
              help="메모리 매핑 대신 직접 읽기를 사용해 일부 기기의 충돌을 방지합니다."
              checked={!settings.useMmap}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(noMmap) => onUpdateSettings({ useMmap: !noMmap })}
            />

            <div className="min-h-[52px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <HelpLabel
                id="visAccel"
                label="비전 가속"
                helpText="이미지 분석 모델에 우선 사용할 연산 장치입니다."
                openHelpId={openHelpId}
                onToggleHelp={toggleHelp}
              />
              <div className="flex flex-wrap gap-1">
                {VISION_ACCEL_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ visionAccelerator: opt.id })}
                    className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold ${
                      (settings.visionAccelerator || 'auto') === opt.id
                        ? 'bg-[var(--kora-accent)] text-white'
                        : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <CompactNumberRow
              id="visMax"
              label="전송 이미지 축소 크기"
              help="이미지를 모델에 전달하기 전 긴 변을 이 픽셀 이하로 자동 축소합니다."
              value={settings.visionMaxImagePx ?? 1024}
              step={128}
              min={256}
              max={2048}
              openHelpId={openHelpId}
              onToggleHelp={toggleHelp}
              onChange={(v) => onUpdateSettings({ visionMaxImagePx: Math.round(v) })}
            />
          </div>
        </section>

        {/* Diagnostic Log Share */}
        <section>
          <button
            type="button"
            onClick={() => void handleShareDiagnostics()}
            className="w-full min-h-[48px] px-4 rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] hover:border-[var(--kora-accent)] text-sm font-semibold text-[var(--kora-text)] flex items-center justify-center gap-2"
          >
            <Share2 className="w-4 h-4 text-[var(--kora-accent-text)]" />
            <span>진단 로그 공유</span>
          </button>
        </section>

        {shareToast && (
          <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold shadow-lg">
            {shareToast}
          </div>
        )}
      </div>
    </div>
  );
};
