import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  Layers,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  ComfyPowerLoraSlotOverride,
  ComfySingleLoraOverride,
  ComfyStackLoraSlotOverride,
  ComfyWorkflowOverrides,
  EngineSettings,
} from '../types/studio';
import {
  detectComfyWorkflowControls,
  fetchComfyWorkflowSchemaCatalog,
  getCandidateChoicesForModelField,
  getCandidateLoraChoices,
  loadCachedComfyWorkflowSchema,
  parseComfyWorkflowJson,
  type ComfyModelFieldRole,
  type ComfyPcWorkflowSchemaCache,
  type DetectedComfyLoraNode,
  type DetectedComfyModelNode,
} from '../utils/modelHubAndComfy';

interface CharComfyWorkflowEditorProps {
  workflowJson: string;
  overrides?: ComfyWorkflowOverrides;
  settings: EngineSettings;
  onChangeOverrides: (next: ComfyWorkflowOverrides | undefined) => void;
  onNotice?: (msg: string) => void;
}

const ROLE_LABELS: Record<ComfyModelFieldRole, string> = {
  checkpoint: '체크포인트',
  unet: 'UNET',
  clip: 'CLIP',
  vae: 'VAE',
  model: '모델',
};

const LORA_KIND_LABELS: Record<DetectedComfyLoraNode['kind'], string> = {
  power_lora: '동적 항목',
  single_lora: '단일 LoRA',
  stack_lora: '스택 LoRA',
};

function pruneEmptyOverrides(next: ComfyWorkflowOverrides): ComfyWorkflowOverrides | undefined {
  const modelInputs: NonNullable<ComfyWorkflowOverrides['modelInputs']> = {};
  for (const [nodeId, fields] of Object.entries(next.modelInputs || {})) {
    if (fields && Object.keys(fields).length > 0) {
      modelInputs[nodeId] = fields;
    }
  }
  const powerLoras = next.powerLoras && Object.keys(next.powerLoras).length > 0 ? next.powerLoras : undefined;
  const singleLoras =
    next.singleLoras && Object.keys(next.singleLoras).length > 0 ? next.singleLoras : undefined;
  const stackLoras: NonNullable<ComfyWorkflowOverrides['stackLoras']> = {};
  for (const [nodeId, slots] of Object.entries(next.stackLoras || {})) {
    if (slots && Object.keys(slots).length > 0) {
      stackLoras[nodeId] = slots;
    }
  }

  const out: ComfyWorkflowOverrides = {
    ...(Object.keys(modelInputs).length > 0 ? { modelInputs } : {}),
    ...(powerLoras ? { powerLoras } : {}),
    ...(singleLoras ? { singleLoras } : {}),
    ...(Object.keys(stackLoras).length > 0 ? { stackLoras } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}

interface ComfyFileComboboxProps {
  value: string;
  defaultValue?: string;
  choices: string[];
  placeholder?: string;
  hasSyncedOnline: boolean;
  onChange: (nextVal: string) => void;
}

const ComfyFileCombobox: React.FC<ComfyFileComboboxProps> = ({
  value,
  defaultValue,
  choices,
  placeholder = '파일명 또는 경로 직접 입력...',
  hasSyncedOnline,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [hasTypedSinceOpen, setHasTypedSinceOpen] = useState(false);
  const [dropdownQuery, setDropdownQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setHasTypedSinceOpen(false);
        setDropdownQuery('');
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [open]);

  const filteredChoices = useMemo(() => {
    const activeFilter = dropdownQuery.trim()
      ? dropdownQuery.trim().toLowerCase()
      : hasTypedSinceOpen && value.trim()
        ? value.trim().toLowerCase()
        : '';
    if (!activeFilter) return choices;
    return choices.filter((c) => c.toLowerCase().includes(activeFilter));
  }, [choices, dropdownQuery, hasTypedSinceOpen, value]);

  const isNotInOnlineList =
    hasSyncedOnline && choices.length > 0 && value.length > 0 && !choices.includes(value);
  const isModified = defaultValue !== undefined && value !== defaultValue;

  return (
    <div ref={containerRef} className="relative space-y-1">
      <div className="flex items-center gap-1">
        <div className="relative flex-1 min-w-0">
          <input
            type="text"
            value={value}
            onFocus={() => {
              if (choices.length > 0) {
                setHasTypedSinceOpen(false);
                setOpen(true);
              }
            }}
            onChange={(e) => {
              setHasTypedSinceOpen(true);
              if (choices.length > 0 && !open) {
                setOpen(true);
              }
              onChange(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setOpen(false);
                setHasTypedSinceOpen(false);
                setDropdownQuery('');
              }
            }}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            className="kora-input w-full h-9 pl-2.5 pr-8 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              setOpen((prev) => {
                const next = !prev;
                if (next) {
                  setHasTypedSinceOpen(false);
                  setDropdownQuery('');
                }
                return next;
              });
            }}
            title="설치된 파일 목록 열기"
            aria-label="설치된 파일 목록 열기"
            className="absolute right-1 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {isModified && defaultValue !== undefined && (
          <button
            type="button"
            onClick={() => onChange(defaultValue)}
            title="이 필드만 원본 값으로 되돌리기"
            className="shrink-0 h-9 px-2 rounded-xl text-[12px] font-semibold kora-btn-glass text-slate-600 dark:text-slate-300"
          >
            원복
          </button>
        )}
      </div>

      {isNotInOnlineList && (
        <div className="flex items-center gap-1 text-[12px] text-amber-600 dark:text-amber-300 font-medium">
          <span>PC 목록 외 직접 입력</span>
        </div>
      )}

      {open && (
        <div className="absolute left-0 right-0 z-40 mt-1 rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-xl overflow-hidden">
          {choices.length > 6 && (
            <div className="p-1.5 border-b border-slate-200/70 dark:border-white/10 flex items-center gap-1.5">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-1" />
              <input
                type="text"
                value={dropdownQuery}
                onChange={(e) => setDropdownQuery(e.target.value)}
                placeholder={`목록 내 검색 (${choices.length}개)...`}
                spellCheck={false}
                className="w-full bg-transparent text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none py-1"
              />
            </div>
          )}

          <div className="max-h-52 overflow-y-auto py-1">
            {choices.length === 0 ? (
              <div className="px-3 py-2 text-[12px] text-slate-500 dark:text-slate-400">
                동기화된 목록이 없습니다. 입력창에 파일명을 직접 입력해 주세요.
              </div>
            ) : filteredChoices.length === 0 ? (
              <div className="px-3 py-2 text-[12px] text-slate-500 dark:text-slate-400">
                일치하는 항목이 없습니다. 입력한 텍스트가 그대로 적용됩니다.
              </div>
            ) : (
              filteredChoices.map((choice) => {
                const selected = choice === value;
                return (
                  <button
                    key={choice}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onChange(choice);
                      setOpen(false);
                      setHasTypedSinceOpen(false);
                      setDropdownQuery('');
                    }}
                    className={`w-full text-left px-3 py-1.5 text-[12px] font-mono break-all transition-colors ${
                      selected
                        ? 'bg-[#3B9EFF]/18 text-[#1A7FE8] dark:text-[#7CC4FF] font-semibold'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                  >
                    {choice}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface UnlimitedStrengthControlProps {
  label?: string;
  value: number;
  disabled?: boolean;
  onChange: (next: number) => void;
}

const UnlimitedStrengthControl: React.FC<UnlimitedStrengthControlProps> = ({
  label = '강도',
  value,
  disabled = false,
  onChange,
}) => {
  const safeVal = Number.isFinite(value) ? value : 1;
  const [draft, setDraft] = useState<string>(String(safeVal));
  const [isFocused, setIsFocused] = useState(false);
  const [lockedBounds, setLockedBounds] = useState<{ min: number; max: number } | null>(null);

  useEffect(() => {
    if (!isFocused) {
      setDraft(String(safeVal));
    }
  }, [safeVal, isFocused]);

  const computedBounds = useMemo(() => {
    const min = Math.min(-2, Math.floor(safeVal) - 1);
    const max = Math.max(2, Math.ceil(safeVal) + 1);
    return { min, max };
  }, [safeVal]);

  const activeBounds = lockedBounds || computedBounds;
  const sliderSpan = activeBounds.max - activeBounds.min;
  const sliderStep = sliderSpan > 20 ? 0.1 : 0.05;

  const commitStep = (delta: number) => {
    const next = Math.round((safeVal + delta) * 1000) / 1000;
    setDraft(String(next));
    onChange(next);
  };

  return (
    <div className={`space-y-1 ${disabled ? 'opacity-60' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
            {label}
          </span>
          {disabled && (
            <span className="text-[12px] px-1.5 py-0.5 rounded bg-slate-500/15 text-slate-500 dark:text-slate-400 font-medium">
              전송 시 0 적용
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => commitStep(-0.1)}
            title="-0.1"
            aria-label={`${label} -0.1`}
            className="kora-btn-glass w-7 h-7 rounded-lg flex items-center justify-center text-slate-700 dark:text-slate-200"
          >
            <Minus className="w-3 h-3" />
          </button>
          <input
            type="number"
            step="any"
            value={draft}
            onFocus={() => setIsFocused(true)}
            onBlur={() => {
              setIsFocused(false);
              const parsed = Number(draft);
              if (draft.trim() !== '' && Number.isFinite(parsed)) {
                setDraft(String(parsed));
                onChange(parsed);
              } else {
                setDraft(String(safeVal));
              }
            }}
            onChange={(e) => {
              const raw = e.target.value;
              setDraft(raw);
              if (raw.trim() === '' || raw === '-' || raw === '.' || raw === '-.') return;
              const parsed = Number(raw);
              if (Number.isFinite(parsed)) {
                onChange(parsed);
              }
            }}
            aria-label={label}
            className="kora-input w-20 h-7 px-2 rounded-lg text-xs font-mono text-center text-slate-900 dark:text-slate-100 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => commitStep(0.1)}
            title="+0.1"
            aria-label={`${label} +0.1`}
            className="kora-btn-glass w-7 h-7 rounded-lg flex items-center justify-center text-slate-700 dark:text-slate-200"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className="text-[12px] font-mono text-slate-400 w-7 text-right shrink-0">
          {activeBounds.min}
        </span>
        <input
          type="range"
          min={activeBounds.min}
          max={activeBounds.max}
          step={sliderStep}
          value={safeVal}
          onPointerDown={() => setLockedBounds(computedBounds)}
          onPointerUp={() => setLockedBounds(null)}
          onPointerCancel={() => setLockedBounds(null)}
          onBlur={() => setLockedBounds(null)}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            if (Number.isFinite(parsed)) {
              setDraft(String(parsed));
              onChange(parsed);
            }
          }}
          className="flex-1 accent-[#3B9EFF] cursor-pointer h-1.5"
        />
        <span className="text-[12px] font-mono text-slate-400 w-7 shrink-0">
          {activeBounds.max}
        </span>
      </div>
    </div>
  );
};

export const CharComfyWorkflowEditor: React.FC<CharComfyWorkflowEditorProps> = ({
  workflowJson,
  overrides,
  settings,
  onChangeOverrides,
  onNotice,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [schemaCache, setSchemaCache] = useState<ComfyPcWorkflowSchemaCache | null>(() =>
    loadCachedComfyWorkflowSchema(settings.comfyBaseUrl)
  );
  const [syncing, setSyncing] = useState(false);
  const [syncState, setSyncState] = useState<'online' | 'cache' | 'offline'>(() =>
    loadCachedComfyWorkflowSchema(settings.comfyBaseUrl) ? 'cache' : 'offline'
  );
  const [syncError, setSyncError] = useState<string | null>(null);
  const autoSyncedUrlRef = useRef<string>('');

  const parsedWorkflow = useMemo(() => parseComfyWorkflowJson(workflowJson), [workflowJson]);
  const apiGraph = parsedWorkflow.format === 'api' ? parsedWorkflow.apiGraph : null;

  useEffect(() => {
    const cached = loadCachedComfyWorkflowSchema(settings.comfyBaseUrl);
    if (cached) {
      setSchemaCache(cached);
      setSyncState((prev) => (prev === 'online' ? 'online' : 'cache'));
    }
  }, [settings.comfyBaseUrl]);

  const runSync = async (silent: boolean) => {
    if (!settings.comfyBaseUrl?.trim()) {
      if (!silent) {
        setSyncError('설정에서 ComfyUI 서버 URL을 먼저 입력해 주세요.');
      }
      return;
    }
    setSyncing(true);
    if (!silent) setSyncError(null);
    try {
      const fresh = await fetchComfyWorkflowSchemaCatalog(settings, apiGraph);
      setSchemaCache(fresh);
      setSyncState('online');
      setSyncError(null);
      if (!silent) {
        onNotice?.(`PC ComfyUI 목록 동기화 완료 (LoRA ${fresh.loras.length}개)`);
      }
    } catch (err) {
      const cached = loadCachedComfyWorkflowSchema(settings.comfyBaseUrl);
      if (cached) {
        setSchemaCache(cached);
        setSyncState('cache');
      } else {
        setSyncState('offline');
      }
      if (!silent) {
        setSyncError(
          err instanceof Error
            ? `PC 목록 동기화 실패: ${err.message} (캐시/직접 입력 모드로 계속 사용할 수 있습니다)`
            : 'PC 목록 동기화에 실패했습니다.'
        );
      }
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    if (!expanded || !apiGraph) return;
    const urlKey = (settings.comfyBaseUrl || '').trim();
    if (!urlKey || autoSyncedUrlRef.current === urlKey) return;
    autoSyncedUrlRef.current = urlKey;
    void runSync(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, settings.comfyBaseUrl, Boolean(apiGraph)]);

  const detected = useMemo(() => {
    if (!apiGraph) return { modelNodes: [], loraNodes: [] };
    return detectComfyWorkflowControls(apiGraph, schemaCache);
  }, [apiGraph, schemaCache]);

  const overrideCount = useMemo(() => {
    if (!overrides) return 0;
    let count = 0;
    for (const fields of Object.values(overrides.modelInputs || {})) {
      count += Object.keys(fields).length;
    }
    count += Object.keys(overrides.powerLoras || {}).length;
    count += Object.keys(overrides.singleLoras || {}).length;
    for (const slots of Object.values(overrides.stackLoras || {})) {
      count += Object.keys(slots).length;
    }
    return count;
  }, [overrides]);

  if (!apiGraph) return null;

  const updateModelFieldOverride = (
    node: DetectedComfyModelNode,
    inputKey: string,
    defaultValue: string,
    nextVal: string
  ) => {
    const curNodes = { ...(overrides?.modelInputs || {}) };
    const curFields = { ...(curNodes[node.nodeId] || {}) };
    if (nextVal === defaultValue) {
      delete curFields[inputKey];
    } else {
      curFields[inputKey] = nextVal;
    }
    if (Object.keys(curFields).length === 0) {
      delete curNodes[node.nodeId];
    } else {
      curNodes[node.nodeId] = curFields;
    }
    onChangeOverrides(
      pruneEmptyOverrides({
        ...overrides,
        modelInputs: curNodes,
      })
    );
  };

  const getPowerLoraSlots = (node: Extract<DetectedComfyLoraNode, { kind: 'power_lora' }>): ComfyPowerLoraSlotOverride[] => {
    const existing = overrides?.powerLoras?.[node.nodeId];
    if (existing) return existing;
    return node.slots.map((s, idx) => ({
      id: s.slotKey || `slot-${idx + 1}`,
      on: s.on,
      lora: s.lora,
      strength: s.strength,
      ...(s.strengthTwo !== undefined ? { strengthTwo: s.strengthTwo } : {}),
    }));
  };

  const setPowerLoraSlots = (nodeId: string, nextSlots: ComfyPowerLoraSlotOverride[]) => {
    const curPower = { ...(overrides?.powerLoras || {}), [nodeId]: nextSlots };
    onChangeOverrides(
      pruneEmptyOverrides({
        ...overrides,
        powerLoras: curPower,
      })
    );
  };

  const getSingleLoraState = (
    node: Extract<DetectedComfyLoraNode, { kind: 'single_lora' }>
  ): ComfySingleLoraOverride => {
    return (
      overrides?.singleLoras?.[node.nodeId] || {
        enabled: node.defaultEnabled,
        lora: node.defaultLora,
        strength: node.defaultStrength,
        ...(node.defaultStrengthClip !== undefined ? { strengthClip: node.defaultStrengthClip } : {}),
      }
    );
  };

  const setSingleLoraState = (nodeId: string, nextState: ComfySingleLoraOverride) => {
    const curSingle = { ...(overrides?.singleLoras || {}), [nodeId]: nextState };
    onChangeOverrides(
      pruneEmptyOverrides({
        ...overrides,
        singleLoras: curSingle,
      })
    );
  };

  const getStackSlotState = (
    nodeId: string,
    slot: Extract<DetectedComfyLoraNode, { kind: 'stack_lora' }>['slots'][number]
  ): ComfyStackLoraSlotOverride => {
    return (
      overrides?.stackLoras?.[nodeId]?.[slot.index] || {
        index: slot.index,
        enabled: slot.defaultEnabled,
        lora: slot.defaultLora,
        strength: slot.defaultStrength,
        ...(slot.defaultStrengthClip !== undefined ? { strengthClip: slot.defaultStrengthClip } : {}),
      }
    );
  };

  const setStackSlotState = (
    nodeId: string,
    slotIndex: number,
    nextSlot: ComfyStackLoraSlotOverride
  ) => {
    const curStackNodes = { ...(overrides?.stackLoras || {}) };
    const curNodeSlots = { ...(curStackNodes[nodeId] || {}), [slotIndex]: nextSlot };
    curStackNodes[nodeId] = curNodeSlots;
    onChangeOverrides(
      pruneEmptyOverrides({
        ...overrides,
        stackLoras: curStackNodes,
      })
    );
  };

  const hasDetectedControls = detected.modelNodes.length > 0 || detected.loraNodes.length > 0;

  return (
    <div className="rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-black/[0.03] dark:bg-black/20 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.03] transition-colors"
      >
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <Layers className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
          <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
            모델 · LoRA 설정
          </span>
          <span className="text-[12px] font-medium px-1.5 py-0.5 rounded-full bg-slate-500/12 text-slate-600 dark:text-slate-300">
            모델 {detected.modelNodes.length} · LoRA {detected.loraNodes.length}
          </span>
          {overrideCount > 0 && (
            <span className="text-[12px] font-semibold px-1.5 py-0.5 rounded-full bg-[#3B9EFF]/15 text-[#1A7FE8] dark:text-[#7CC4FF]">
              오버라이드 {overrideCount}
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="px-3 pb-3 pt-1 space-y-3 border-t border-slate-200/60 dark:border-white/[0.06]">
          {/* Sync & Restore Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`text-[12px] font-semibold px-2 py-0.5 rounded-full border ${
                  syncState === 'online'
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : syncState === 'cache'
                      ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/30'
                      : 'bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-300/40 dark:border-white/10'
                }`}
              >
                {syncState === 'online'
                  ? `PC 동기화됨 · LoRA ${schemaCache?.loras.length ?? 0}개`
                  : syncState === 'cache'
                    ? `오프라인 캐시 사용 중 · LoRA ${schemaCache?.loras.length ?? 0}개`
                    : '직접 입력 모드'}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={syncing}
                onClick={() => void runSync(false)}
                className="kora-btn-glass h-8 px-2.5 rounded-xl text-[12px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 disabled:opacity-60"
              >
                {syncing ? (
                  <Loader2 className="w-3 h-3 animate-spin text-[#3B9EFF]" />
                ) : (
                  <RefreshCw className="w-3 h-3 text-[#3B9EFF]" />
                )}
                서버 목록 동기화
              </button>

              {overrideCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onChangeOverrides(undefined);
                    onNotice?.('워크플로우 모델·LoRA 설정을 원본 기본값으로 복원했습니다.');
                  }}
                  className="kora-btn-glass h-8 px-2.5 rounded-xl text-[12px] font-semibold text-rose-600 dark:text-rose-300 flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  워크플로우 기본값 복원
                </button>
              )}
            </div>
          </div>

          {syncError && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[12px] text-amber-700 dark:text-amber-300">
              {syncError}
            </div>
          )}

          {!hasDetectedControls ? (
            <p className="text-[12px] text-slate-500 dark:text-slate-400 leading-relaxed">
              자동 감지된 모델·CLIP·VAE 로더 또는 LoRA 노드가 없습니다. PC ComfyUI 연결 후
              [서버 목록 동기화]를 누르면 커스텀 노드 스키마까지 포함해 다시 판별합니다.
            </p>
          ) : (
            <div className="space-y-3">
              {/* Model / CLIP / VAE Loaders */}
              {detected.modelNodes.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[12px] font-bold text-slate-600 dark:text-slate-300">
                    <Cpu className="w-3.5 h-3.5 text-[#3B9EFF]" />
                    <span>모델 · CLIP · VAE 로더</span>
                  </div>

                  {detected.modelNodes.map((node) => (
                    <div
                      key={node.nodeId}
                      className="rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-white/55 dark:bg-white/[0.03] p-2.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {node.nodeTitle}
                          </span>
                          <span className="text-[12px] font-mono text-slate-400">
                            #{node.nodeId}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="text-[12px] font-medium px-1.5 py-0.5 rounded bg-sky-500/12 text-sky-700 dark:text-sky-300">
                            {ROLE_LABELS[node.primaryRole]}
                          </span>
                          <span className="text-[12px] font-mono text-slate-400 truncate max-w-[140px]">
                            {node.classType}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {node.fields.map((field) => {
                          const currentVal =
                            overrides?.modelInputs?.[node.nodeId]?.[field.inputKey] ??
                            field.defaultValue;
                          const choices = getCandidateChoicesForModelField(
                            { ...field, classType: node.classType },
                            schemaCache
                          );
                          return (
                            <div key={field.inputKey} className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[12px] font-mono text-slate-500 dark:text-slate-400">
                                  {field.inputKey}
                                </span>
                                <span className="text-[12px] text-slate-400">
                                  {ROLE_LABELS[field.role]}
                                </span>
                              </div>
                              <ComfyFileCombobox
                                value={currentVal}
                                defaultValue={field.defaultValue}
                                choices={choices}
                                hasSyncedOnline={syncState === 'online'}
                                onChange={(nextVal) =>
                                  updateModelFieldOverride(
                                    node,
                                    field.inputKey,
                                    field.defaultValue,
                                    nextVal
                                  )
                                }
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* LoRA Nodes (Patterns A, B, C) */}
              {detected.loraNodes.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[12px] font-bold text-slate-600 dark:text-slate-300">
                    <Layers className="w-3.5 h-3.5 text-[#3B9EFF]" />
                    <span>LoRA 노드 ({detected.loraNodes.length})</span>
                  </div>

                  {detected.loraNodes.map((node) => {
                    if (node.kind === 'power_lora') {
                      const slots = getPowerLoraSlots(node);
                      const loraChoices = getCandidateLoraChoices(node, schemaCache);
                      return (
                        <div
                          key={node.nodeId}
                          className="rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-white/55 dark:bg-white/[0.03] p-2.5 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                {node.nodeTitle}
                              </span>
                              <span className="text-[12px] font-mono text-slate-400">
                                #{node.nodeId}
                              </span>
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="text-[12px] font-medium px-1.5 py-0.5 rounded bg-violet-500/12 text-violet-700 dark:text-violet-300">
                                {LORA_KIND_LABELS[node.kind]}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const nextSlot: ComfyPowerLoraSlotOverride = {
                                    id: `slot-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                                    on: true,
                                    lora: '',
                                    strength: 1,
                                  };
                                  setPowerLoraSlots(node.nodeId, [...slots, nextSlot]);
                                }}
                                className="kora-btn-glass h-7 px-2 rounded-lg text-[12px] font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] flex items-center gap-1"
                              >
                                <Plus className="w-3 h-3" />
                                LoRA 추가
                              </button>
                            </div>
                          </div>

                          {slots.length === 0 ? (
                            <p className="text-[12px] text-slate-500 dark:text-slate-400">
                              등록된 LoRA 항목이 없습니다. [+ LoRA 추가]로 항목을 만들 수 있습니다.
                            </p>
                          ) : (
                            <div className="space-y-2">
                              {slots.map((slot, idx) => (
                                <div
                                  key={slot.id}
                                  className="rounded-lg border border-slate-200/60 dark:border-white/[0.06] bg-black/[0.025] dark:bg-black/20 p-2 space-y-2"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[12px] font-mono text-slate-400">
                                        lora_{idx + 1}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const nextSlots = slots.map((s, sIdx) =>
                                            sIdx === idx ? { ...s, on: !s.on } : s
                                          );
                                          setPowerLoraSlots(node.nodeId, nextSlots);
                                        }}
                                        className={`h-6 px-2 rounded-lg text-[12px] font-bold transition-colors ${
                                          slot.on
                                            ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                                            : 'bg-slate-500/15 text-slate-500 dark:text-slate-400 border border-slate-300/40 dark:border-white/10'
                                        }`}
                                      >
                                        {slot.on ? 'ON' : 'OFF'}
                                      </button>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const nextSlots = slots.filter((_, sIdx) => sIdx !== idx);
                                        setPowerLoraSlots(node.nodeId, nextSlots);
                                      }}
                                      title="항목 삭제"
                                      aria-label="항목 삭제"
                                      className="h-6 px-1.5 rounded-lg text-rose-500 hover:bg-rose-500/15 flex items-center justify-center"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>

                                  <ComfyFileCombobox
                                    value={slot.lora}
                                    choices={loraChoices}
                                    hasSyncedOnline={syncState === 'online'}
                                    placeholder="LoRA 파일 선택 또는 직접 입력..."
                                    onChange={(nextLora) => {
                                      const nextSlots = slots.map((s, sIdx) =>
                                        sIdx === idx ? { ...s, lora: nextLora } : s
                                      );
                                      setPowerLoraSlots(node.nodeId, nextSlots);
                                    }}
                                  />

                                  <UnlimitedStrengthControl
                                    label={slot.strengthTwo !== undefined ? '모델 강도' : '강도'}
                                    value={slot.strength}
                                    disabled={!slot.on}
                                    onChange={(nextStr) => {
                                      const nextSlots = slots.map((s, sIdx) =>
                                        sIdx === idx ? { ...s, strength: nextStr } : s
                                      );
                                      setPowerLoraSlots(node.nodeId, nextSlots);
                                    }}
                                  />

                                  {slot.strengthTwo !== undefined && (
                                    <UnlimitedStrengthControl
                                      label="CLIP 강도"
                                      value={slot.strengthTwo}
                                      disabled={!slot.on}
                                      onChange={(nextTwo) => {
                                        const nextSlots = slots.map((s, sIdx) =>
                                          sIdx === idx ? { ...s, strengthTwo: nextTwo } : s
                                        );
                                        setPowerLoraSlots(node.nodeId, nextSlots);
                                      }}
                                    />
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    }

                    if (node.kind === 'single_lora') {
                      const state = getSingleLoraState(node);
                      const loraChoices = getCandidateLoraChoices(node, schemaCache, node.loraKey);
                      return (
                        <div
                          key={node.nodeId}
                          className="rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-white/55 dark:bg-white/[0.03] p-2.5 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                {node.nodeTitle}
                              </span>
                              <span className="text-[12px] font-mono text-slate-400">
                                #{node.nodeId}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[12px] font-medium px-1.5 py-0.5 rounded bg-violet-500/12 text-violet-700 dark:text-violet-300">
                                {LORA_KIND_LABELS[node.kind]}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setSingleLoraState(node.nodeId, {
                                    ...state,
                                    enabled: !state.enabled,
                                  })
                                }
                                className={`h-6 px-2 rounded-lg text-[12px] font-bold transition-colors ${
                                  state.enabled
                                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                                    : 'bg-slate-500/15 text-slate-500 dark:text-slate-400 border border-slate-300/40 dark:border-white/10'
                                }`}
                              >
                                {state.enabled ? 'ON' : 'OFF'}
                              </button>
                            </div>
                          </div>

                          <ComfyFileCombobox
                            value={state.lora}
                            defaultValue={node.defaultLora}
                            choices={loraChoices}
                            hasSyncedOnline={syncState === 'online'}
                            placeholder="LoRA 파일 선택 또는 직접 입력..."
                            onChange={(nextLora) =>
                              setSingleLoraState(node.nodeId, {
                                ...state,
                                lora: nextLora,
                              })
                            }
                          />

                          {node.strengthModelKey && (
                            <UnlimitedStrengthControl
                              label={node.strengthClipKey ? '모델 강도' : '강도'}
                              value={state.strength}
                              disabled={!state.enabled}
                              onChange={(nextStr) =>
                                setSingleLoraState(node.nodeId, {
                                  ...state,
                                  strength: nextStr,
                                })
                              }
                            />
                          )}

                          {node.strengthClipKey && (
                            <UnlimitedStrengthControl
                              label="CLIP 강도"
                              value={state.strengthClip ?? node.defaultStrengthClip ?? 1}
                              disabled={!state.enabled}
                              onChange={(nextClip) =>
                                setSingleLoraState(node.nodeId, {
                                  ...state,
                                  strengthClip: nextClip,
                                })
                              }
                            />
                          )}
                        </div>
                      );
                    }

                    // Pattern (C): stack_lora
                    return (
                      <div
                        key={node.nodeId}
                        className="rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-white/55 dark:bg-white/[0.03] p-2.5 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {node.nodeTitle}
                            </span>
                            <span className="text-[12px] font-mono text-slate-400">
                              #{node.nodeId}
                            </span>
                          </div>
                          <span className="text-[12px] font-medium px-1.5 py-0.5 rounded bg-violet-500/12 text-violet-700 dark:text-violet-300">
                            {LORA_KIND_LABELS[node.kind]} ({node.slots.length})
                          </span>
                        </div>

                        <div className="space-y-2">
                          {node.slots.map((slot) => {
                            const state = getStackSlotState(node.nodeId, slot);
                            const loraChoices = getCandidateLoraChoices(
                              node,
                              schemaCache,
                              slot.loraKey
                            );
                            return (
                              <div
                                key={slot.index}
                                className="rounded-lg border border-slate-200/60 dark:border-white/[0.06] bg-black/[0.025] dark:bg-black/20 p-2 space-y-2"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[12px] font-mono text-slate-500 dark:text-slate-400">
                                    항목 #{slot.index} ({slot.loraKey})
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setStackSlotState(node.nodeId, slot.index, {
                                        ...state,
                                        enabled: !state.enabled,
                                      })
                                    }
                                    className={`h-6 px-2 rounded-lg text-[12px] font-bold transition-colors ${
                                      state.enabled
                                        ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                                        : 'bg-slate-500/15 text-slate-500 dark:text-slate-400 border border-slate-300/40 dark:border-white/10'
                                    }`}
                                  >
                                    {state.enabled ? 'ON' : 'OFF'}
                                  </button>
                                </div>

                                <ComfyFileCombobox
                                  value={state.lora}
                                  defaultValue={slot.defaultLora}
                                  choices={loraChoices}
                                  hasSyncedOnline={syncState === 'online'}
                                  placeholder="LoRA 파일 선택 또는 직접 입력..."
                                  onChange={(nextLora) =>
                                    setStackSlotState(node.nodeId, slot.index, {
                                      ...state,
                                      lora: nextLora,
                                    })
                                  }
                                />

                                {slot.strengthModelKey && (
                                  <UnlimitedStrengthControl
                                    label={slot.strengthClipKey ? '모델 강도' : '강도'}
                                    value={state.strength}
                                    disabled={!state.enabled}
                                    onChange={(nextStr) =>
                                      setStackSlotState(node.nodeId, slot.index, {
                                        ...state,
                                        strength: nextStr,
                                      })
                                    }
                                  />
                                )}

                                {slot.strengthClipKey && (
                                  <UnlimitedStrengthControl
                                    label="CLIP 강도"
                                    value={state.strengthClip ?? slot.defaultStrengthClip ?? 1}
                                    disabled={!state.enabled}
                                    onChange={(nextClip) =>
                                      setStackSlotState(node.nodeId, slot.index, {
                                        ...state,
                                        strengthClip: nextClip,
                                      })
                                    }
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
