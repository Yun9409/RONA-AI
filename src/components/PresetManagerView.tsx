import React, { useMemo, useRef, useState } from 'react';
import { CountUpNumber, MarqueeText } from './MotionPrimitives';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  FileText,
  Layers,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sliders,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  EngineSettings,
  PresetToggle,
  RisuModule,
  RisuPreset,
  RisuPromptBlock,
} from '../types/studio';
import {
  exportRisuModuleJson,
  parseRisuModuleFile,
} from '../utils/risuModuleStore';
import { parseRisuPresetFile } from '../utils/fileParsers';
import { encodeRisupContainer } from '../utils/risupCodec';
import { downloadBlobCrossPlatform } from '../utils/nativeFileDownload';
import { resolveActivePreset } from '../utils/presetUtils';
import { NumericInput } from './NumericInput';
import { BottomSheetSelect, SegmentedControl } from './ui/RonaPrimitives';
import { formatSamplingSummary, PresetSamplingEditor } from './PresetSamplingEditor';
import {
  PresetRegexControlList,
  PresetToggleControlList,
} from './PresetToggleControlList';

interface PresetManagerViewProps {
  presets: RisuPreset[];
  activePresetId: string;
  onSelectPreset: (id: string) => void;
  onAddPreset: (preset: RisuPreset) => void;
  onUpdatePreset: (preset: RisuPreset) => void;
  onDeletePreset: (id: string) => void;
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  risuModules?: RisuModule[];
  onAddRisuModule?: (mod: RisuModule) => void;
  onUpdateRisuModule?: (mod: RisuModule) => void;
  onDeleteRisuModule?: (id: string) => void;
}

type PresetManagerTab = 'sampling' | 'toggles' | 'blocks' | 'regex' | 'rules' | 'modules';

export const PresetManagerView: React.FC<PresetManagerViewProps> = ({
  presets,
  activePresetId,
  onSelectPreset,
  onAddPreset,
  onUpdatePreset,
  onDeletePreset,
  settings,
  onUpdateSettings,
  risuModules = [],
  onAddRisuModule,
  onUpdateRisuModule,
  onDeleteRisuModule,
}) => {
  const [activeTab, setActiveTab] = useState<PresetManagerTab>('sampling');
  const [presetSheetOpen, setPresetSheetOpen] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');
  const [expandedModuleIds, setExpandedModuleIds] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const moduleFileInputRef = useRef<HTMLInputElement | null>(null);

  const handleImportModuleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onAddRisuModule) return;
    if (!/\.(risum|json)$/i.test(file.name)) {
      setError('지원하지 않는 파일 형식입니다. .risum 또는 .json 파일만 선택해 주세요.');
      setNotice(null);
      return;
    }
    try {
      const parsed = await parseRisuModuleFile(file);
      onAddRisuModule(parsed);
      setExpandedModuleIds((prev) => ({ ...prev, [parsed.id]: true }));
      showNotice(`"${parsed.name}" 모듈을 가져왔습니다.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : '모듈(.risum / JSON) 파일을 읽지 못했습니다.'
      );
      setNotice(null);
    }
  };

  const handleExportModule = async (mod: RisuModule) => {
    const json = exportRisuModuleJson(mod);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const safeName = (mod.name || 'risu-module').replace(/[\\/:*?"<>|]+/g, '_');
    await downloadBlobCrossPlatform(blob, `${safeName}.risu-module.json`);
    showNotice(`"${mod.name}" 모듈을 JSON으로 내보냈습니다.`);
  };

  const activePreset = useMemo(
    () => resolveActivePreset(presets, activePresetId),
    [presets, activePresetId]
  );

  const interactiveToggleCount = useMemo(
    () =>
      (activePreset?.toggles || []).filter(
        (t) => t.kind !== 'divider' && t.kind !== 'group' && t.kind !== 'caption'
      ).length,
    [activePreset]
  );

  const activeRegexCount = useMemo(
    () => (activePreset?.regexScripts || []).filter((r) => r.enabled).length,
    [activePreset]
  );

  const showNotice = (msg: string) => {
    setNotice(msg);
    setError(null);
  };

  const handleImportPreset = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.(risup|risupreset|json)$/i.test(file.name)) {
      setError('지원하지 않는 파일 형식입니다. .risup, .risupreset 또는 .json 파일만 선택해 주세요.');
      setNotice(null);
      return;
    }
    try {
      const parsed = await parseRisuPresetFile(file);
      onAddPreset(parsed);
      onSelectPreset(parsed.id);
      showNotice(`"${parsed.name}" 프리셋을 가져와 활성화했습니다.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : '프리셋(.risup / JSON) 파일을 읽지 못했습니다.'
      );
      setNotice(null);
    }
  };

  const handleCreatePreset = () => {
    const fresh: RisuPreset = {
      id: `preset-${Date.now()}`,
      name: `사용자 프리셋 ${presets.length + 1}`,
      sourceFormat: 'json',
      description: '대화·그룹 채팅·캐릭터 공방 공용 프리셋',
      systemTemplate: '',
      postHistory: '',
      toggles: [],
      promptBlocks: [],
      regexScripts: [],
    };
    onAddPreset(fresh);
    onSelectPreset(fresh.id);
    showNotice(`새 프리셋 "${fresh.name}"을 만들었습니다.`);
  };

  const handleDuplicatePreset = () => {
    if (!activePreset) return;
    const cloned: RisuPreset = {
      ...activePreset,
      id: `preset-${Date.now()}-copy`,
      name: `${activePreset.name} (복제)`,
      toggles: activePreset.toggles.map((t) => ({ ...t })),
      toggleValues: activePreset.toggleValues ? { ...activePreset.toggleValues } : undefined,
      promptBlocks: activePreset.promptBlocks?.map((b) => ({ ...b })),
      regexScripts: activePreset.regexScripts.map((r) => ({ ...r })),
      samplingOverrides: activePreset.samplingOverrides
        ? { ...activePreset.samplingOverrides }
        : undefined,
      originalSamplingOverrides: activePreset.originalSamplingOverrides
        ? { ...activePreset.originalSamplingOverrides }
        : undefined,
    };
    onAddPreset(cloned);
    onSelectPreset(cloned.id);
    showNotice(`"${cloned.name}" 프리셋으로 복제했습니다.`);
  };

  const handleExportPresetJson = () => {
    if (!activePreset) return;
    const safeName = activePreset.name.replace(/[^\w\uAC00-\uD7A3.-]+/g, '_') || 'preset';
    const blob = new Blob([JSON.stringify(activePreset, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    void downloadBlobCrossPlatform(blob, `${safeName}.json`);
    showNotice(`"${activePreset.name}.json" 파일로 내보냈습니다.`);
  };

  const handleExportPresetRisup = async () => {
    if (!activePreset) return;
    try {
      const encoded = await encodeRisupContainer(activePreset);
      const copy = new Uint8Array(encoded.byteLength);
      copy.set(encoded);
      const safeName = activePreset.name.replace(/[^\w\uAC00-\uD7A3.-]+/g, '_') || 'preset';
      const blob = new Blob([copy.buffer as ArrayBuffer], { type: 'application/octet-stream' });
      await downloadBlobCrossPlatform(blob, `${safeName}.risup`);
      showNotice(`"${activePreset.name}.risup" 파일로 내보냈습니다.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '프리셋 내보내기에 실패했습니다.');
      setNotice(null);
    }
  };

  const handleMoveModule = (modId: string, delta: -1 | 1) => {
    if (!onUpdateRisuModule) return;
    const ordered = risuModules
      .map((m, idx) => ({ m, idx }))
      .sort((a, b) => (a.m.priority ?? a.idx * 10) - (b.m.priority ?? b.idx * 10));
    const pos = ordered.findIndex((item) => item.m.id === modId);
    const nextPos = pos + delta;
    if (pos < 0 || nextPos < 0 || nextPos >= ordered.length) return;
    const swapped = [...ordered];
    const [moved] = swapped.splice(pos, 1);
    swapped.splice(nextPos, 0, moved);
    swapped.forEach((item, idx) => {
      const nextPriority = (idx + 1) * 10;
      if (item.m.priority !== nextPriority) {
        onUpdateRisuModule({ ...item.m, priority: nextPriority });
      }
    });
  };

  const handleUpdateToggle = (
    toggleId: string,
    patch: Partial<RisuPreset['toggles'][number]>
  ) => {
    if (!activePreset) return;
    const nextList = activePreset.toggles.map((item) =>
      item.id === toggleId ? { ...item, ...patch } : item
    );
    const nextVals: Record<string, string> = {
      ...(activePreset.toggleValues || {}),
    };
    const changed = nextList.find((item) => item.id === toggleId);
    if (changed) {
      if (
        changed.kind === 'select' ||
        changed.kind === 'text' ||
        changed.kind === 'number'
      ) {
        nextVals[changed.key] = changed.value ?? '0';
      } else {
        nextVals[changed.key] = changed.enabled ? '1' : '0';
      }
    }
    let nextBlocks = activePreset.promptBlocks;
    if (changed && Array.isArray(activePreset.promptBlocks)) {
      const targetBlockId = changed.promptBlockId;
      const targetLabel = changed.label;
      const canMatchByLabel = !activePreset.customToggleSpec;
      nextBlocks = activePreset.promptBlocks.map((b) => {
        if (targetBlockId && b.id === targetBlockId) {
          return { ...b, enabled: Boolean(changed.enabled) };
        }
        if (!targetBlockId && canMatchByLabel && b.name === targetLabel) {
          return { ...b, enabled: Boolean(changed.enabled) };
        }
        return b;
      });
    }
    onUpdatePreset({
      ...activePreset,
      toggles: nextList,
      toggleValues: nextVals,
      ...(nextBlocks ? { promptBlocks: nextBlocks } : {}),
    });
  };

  const handleSyncBlockEnabled = (block: RisuPromptBlock, nextEnabled: boolean) => {
    if (!activePreset) return;
    const blocks = activePreset.promptBlocks || [];
    const nextBlocks = blocks.map((b) =>
      b.id === block.id ? { ...b, enabled: nextEnabled } : b
    );
    const nextVals = { ...(activePreset.toggleValues || {}) };
    const canMatchByLabel = !activePreset.customToggleSpec;
    const nextToggles = (activePreset.toggles || []).map((t) => {
      const match =
        t.promptBlockId === block.id ||
        (!t.promptBlockId && canMatchByLabel && t.label === block.name);
      if (match) {
        nextVals[t.key] = nextEnabled ? '1' : '0';
        return { ...t, enabled: nextEnabled };
      }
      return t;
    });
    onUpdatePreset({
      ...activePreset,
      promptBlocks: nextBlocks,
      toggles: nextToggles,
      toggleValues: nextVals,
    });
  };

  const handleMoveBlock = (index: number, delta: -1 | 1) => {
    if (!activePreset?.promptBlocks) return;
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= activePreset.promptBlocks.length) return;
    const copy = [...activePreset.promptBlocks];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    onUpdatePreset({ ...activePreset, promptBlocks: copy });
  };

  const handleAddPromptBlock = () => {
    if (!activePreset) return;
    const prev = activePreset.promptBlocks || [];
    const nextBlock: RisuPromptBlock = {
      id: `block-${Date.now()}`,
      name: `프롬프트 블록 ${prev.length + 1}`,
      role: 'system',
      type: 'plain',
      content: '',
      enabled: true,
    };
    onUpdatePreset({
      ...activePreset,
      promptBlocks: [...prev, nextBlock],
    });
  };

  const handleApplySamplingGlobally = () => {
    const ov = activePreset?.samplingOverrides;
    if (!ov) return;
    onUpdateSettings({
      ...(ov.temperature !== undefined ? { temperature: ov.temperature } : {}),
      ...(ov.topP !== undefined ? { topP: ov.topP } : {}),
      ...(ov.topK !== undefined ? { topK: ov.topK } : {}),
      ...(ov.minP !== undefined ? { minP: ov.minP } : {}),
      ...(ov.repeatPenalty !== undefined && ov.repeatPenalty > 0
        ? { repeatPenalty: ov.repeatPenalty }
        : {}),
      ...(ov.frequencyPenalty !== undefined
        ? { frequencyPenalty: ov.frequencyPenalty }
        : {}),
      ...(ov.presencePenalty !== undefined
        ? { presencePenalty: ov.presencePenalty }
        : {}),
      ...(ov.maxTokens !== undefined ? { maxTokens: ov.maxTokens } : {}),
    });
    showNotice('프리셋 샘플링 값을 전역 샘플링 설정에 반영했습니다.');
  };

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      <div className="max-w-6xl xl:max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-12 space-y-5">
        {/* Header Card */}
        <section className="rona-glass-card rounded-[22px] p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div
                className="w-10 h-10 rounded-[14px] flex items-center justify-center shrink-0 border"
                style={{
                  backgroundColor: 'var(--kora-accent-soft)',
                  borderColor: 'var(--kora-accent-border)',
                  color: 'var(--kora-accent-text)',
                }}
              >
                <SlidersHorizontal className="w-4.5 h-4.5" strokeWidth={1.75} />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-base sm:text-lg font-semibold text-[var(--kora-text)]">
                    프리셋 스튜디오
                  </h1>
                  <span
                    className={`px-2 py-0.5 rounded-lg text-[12px] font-medium tabular-nums max-w-[240px] inline-flex items-center ${
                      activePreset
                        ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                        : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-muted)]'
                    }`}
                  >
                    {activePreset ? (
                      <MarqueeText text={`활성: ${activePreset.name}`} />
                    ) : (
                      <>
                        사용 안 함 · 보유 <CountUpNumber value={presets.length} suffix="개" className="ml-1" />
                      </>
                    )}
                  </span>
                </div>
                <p className="text-xs text-[var(--kora-text-secondary)]">
                  1:1 채팅 · 그룹 채팅 · 캐릭터 공방에 공용 적용되는 프롬프트 블록, 샘플링, 정규식, 출력 규칙을 관리합니다.
                </p>
              </div>
            </div>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".risup,.risupreset,.json,application/json,application/octet-stream,*/*"
            onChange={(e) => void handleImportPreset(e)}
            className="hidden"
          />

          {/* Vertical Dropdown Selector + Slim Single-Row Action Bar */}
          <div className="space-y-2">
            <button
              type="button"
              data-testid="preset-selector-dropdown"
              onClick={() => setPresetSheetOpen(true)}
              aria-label="활성 프리셋 선택"
              className="kora-input w-full h-10 px-3.5 rounded-xl text-sm text-left text-[var(--kora-text)] flex items-center justify-between gap-2 transition-colors hover:border-[var(--kora-border-strong)]"
            >
              <span className="min-w-0 flex-1 font-medium">
                <MarqueeText
                  text={
                    activePreset
                      ? activePreset.sourceFormat
                        ? `${activePreset.name} · ${activePreset.sourceFormat}`
                        : activePreset.name
                      : '프리셋 사용 안 함 · 컨텍스트 절약'
                  }
                />
              </span>
              <ChevronDown className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
            </button>

            <BottomSheetSelect<string>
              open={presetSheetOpen}
              title="활성 프리셋 선택"
              subtitle={`보유 프리셋 ${presets.length}개`}
              value={activePreset?.id || ''}
              onSelect={(nextId) => {
                onSelectPreset(nextId);
                showNotice(
                  nextId
                    ? '활성 프리셋을 변경했습니다.'
                    : '프리셋 적용을 해제했습니다.'
                );
              }}
              onClose={() => setPresetSheetOpen(false)}
              options={[
                {
                  value: '',
                  label: '프리셋 사용 안 함',
                  description: '컨텍스트 절약을 위해 프리셋 적용을 끕니다',
                },
                ...presets.map((p) => ({
                  value: p.id,
                  label: p.name,
                  meta: p.sourceFormat,
                  description: `블록 ${(p.promptBlocks || []).length}개 · 정규식 ${(p.regexScripts || []).length}개`,
                })),
              ]}
            />

            <div
              data-testid="preset-action-row"
              className={`grid ${activePreset ? 'grid-cols-3 sm:grid-cols-7' : 'grid-cols-2'} gap-1.5 w-full`}
            >
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="kora-btn-primary min-h-[42px] w-full px-2.5 sm:px-3 rounded-xl text-[12.5px] sm:text-[13px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">가져오기</span>
              </button>
              <button
                type="button"
                onClick={handleCreatePreset}
                className="kora-btn-glass min-h-[42px] w-full px-2.5 sm:px-3 rounded-xl text-[12.5px] sm:text-[13px] font-semibold text-[var(--kora-text)] flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
              >
                <Plus className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                <span className="truncate">새로</span>
              </button>
              {activePreset && (
                <>
                  <button
                    type="button"
                    onClick={handleDuplicatePreset}
                    title="프리셋 복제"
                    className="kora-btn-glass min-h-[42px] w-full px-2.5 sm:px-3 rounded-xl text-[12.5px] sm:text-[13px] font-semibold text-[var(--kora-text)] flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                  >
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                    <span>복제</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPresetJson}
                    title="JSON 내보내기"
                    className="kora-btn-glass min-h-[42px] w-full px-2.5 sm:px-3 rounded-xl text-[12.5px] sm:text-[13px] font-semibold text-[var(--kora-text)] flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportPresetRisup()}
                    title="RISUP 내보내기"
                    className="kora-btn-glass min-h-[42px] w-full px-2.5 sm:px-3 rounded-xl text-[12.5px] sm:text-[13px] font-semibold text-[var(--kora-text)] flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>RISUP</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectPreset('');
                      showNotice('프리셋 적용을 껐습니다.');
                    }}
                    title="프리셋 적용 끄기"
                    className="kora-btn-glass min-h-[42px] w-full px-2.5 sm:px-3 rounded-xl text-[12.5px] sm:text-[13px] font-semibold text-amber-600 dark:text-amber-300 flex items-center justify-center whitespace-nowrap min-w-0"
                  >
                    <span>끄기</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDeletePreset(activePreset.id);
                      showNotice(`"${activePreset.name}" 프리셋을 삭제했습니다.`);
                    }}
                    aria-label="프리셋 삭제"
                    title="프리셋 삭제"
                    className="kora-btn-glass min-h-[42px] w-full px-2.5 sm:px-3 rounded-xl text-[12.5px] sm:text-[13px] font-semibold text-rose-500 flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>삭제</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {notice && (
            <div className="px-3.5 py-2 rounded-xl bg-emerald-500/12 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}
          {error && (
            <div className="px-3.5 py-2 rounded-xl bg-rose-500/12 border border-rose-500/25 text-xs text-rose-600 dark:text-rose-300">
              {error}
            </div>
          )}
        </section>

        {/* Global Context & Sampling Card (Flat Hairline Rows, No Nested Boxes) */}
        <section className="rona-glass-card rounded-[22px] p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[var(--kora-text)]">
                컨텍스트 한도 · 전역 출력 길이
              </h2>
              <p className="text-xs text-[var(--kora-text-muted)] tabular-nums">
                현재 컨텍스트 {settings.contextSize.toLocaleString()} 토큰 · 최대 출력{' '}
                {settings.maxTokens.toLocaleString()} 토큰
              </p>
            </div>
            {activePreset?.samplingOverrides && (
              <button
                type="button"
                onClick={handleApplySamplingGlobally}
                className="kora-btn-tonal kora-press min-h-[42px] w-full sm:w-auto px-3 rounded-xl text-[12.5px] sm:text-[13px] font-medium flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span>프리셋 샘플링 전역 반영</span>
              </button>
            )}
          </div>

          <div className="divide-y divide-[var(--kora-border)] border-t border-[var(--kora-border)]">
            <div className="py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--kora-text)]">
                  컨텍스트 한도
                </p>
                <p className="text-[12px] text-[var(--kora-text-muted)] tabular-nums">
                  1024 ~ 131072 토큰
                </p>
              </div>
              <NumericInput
                value={settings.contextSize}
                min={1024}
                max={131072}
                onChange={(val) => onUpdateSettings({ contextSize: val })}
                className="kora-input w-24 h-9 px-2.5 rounded-xl text-xs font-mono tabular-nums text-right text-[var(--kora-text)]"
              />
            </div>

            <div className="pt-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--kora-text)]">
                  기본 최대 출력 토큰
                </p>
                <p className="text-[12px] text-[var(--kora-text-muted)] tabular-nums">
                  64 ~ 32768 토큰
                </p>
              </div>
              <NumericInput
                value={settings.maxTokens}
                min={64}
                max={32768}
                onChange={(val) => onUpdateSettings({ maxTokens: val })}
                className="kora-input w-24 h-9 px-2.5 rounded-xl text-xs font-mono tabular-nums text-right text-[var(--kora-text)]"
              />
            </div>
          </div>
        </section>

        {/* Active Preset Detail Workspace */}
        {!activePreset ? (
          <section className="rona-glass-card rounded-[22px] p-6 text-center space-y-2">
            <Sliders className="w-6 h-6 mx-auto text-[var(--kora-text-muted)]" strokeWidth={1.75} />
            <p className="text-sm font-semibold text-[var(--kora-text)]">
              선택된 활성 프리셋이 없습니다
            </p>
            <p className="text-xs text-[var(--kora-text-muted)]">
              위 드롭다운에서 프리셋을 고르거나 .risup / JSON 파일을 가져와 세부 편집을 시작하세요.
            </p>
          </section>
        ) : (
          <section className="rona-glass-card rounded-[22px] overflow-hidden">
            {/* Preset Title + Subtabs */}
            <div className="p-4 sm:p-5 space-y-3 border-b border-[var(--kora-border)]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[var(--kora-text-secondary)] mb-1">
                    프리셋 이름
                  </label>
                  <input
                    type="text"
                    value={activePreset.name}
                    onChange={(e) =>
                      onUpdatePreset({ ...activePreset, name: e.target.value })
                    }
                    className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm text-[var(--kora-text)]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--kora-text-secondary)] mb-1">
                    요약 정보
                  </label>
                  <div className="kora-glass-tile min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center text-[12px] font-mono tabular-nums text-[var(--kora-text-secondary)] truncate">
                    {activePreset.samplingOverrides
                      ? formatSamplingSummary(activePreset.samplingOverrides)
                      : `블록 ${(activePreset.promptBlocks || []).length}개 · 토글 ${interactiveToggleCount}개 · 정규식 ${activeRegexCount}개`}
                  </div>
                </div>
              </div>

              <div className="pt-1">
                <SegmentedControl<typeof activeTab>
                  value={activeTab}
                  layoutId="preset-studio-subtab"
                  ariaLabel="프리셋 편집 탭"
                  fullWidth
                  responsiveGridClass="grid-cols-3 md:grid-cols-6"
                  onChange={setActiveTab}
                  options={[
                    {
                      value: 'sampling',
                      label: '샘플링',
                      icon: <Sliders className="w-3.5 h-3.5" strokeWidth={1.75} />,
                    },
                    {
                      value: 'toggles',
                      label: '토글',
                      count: interactiveToggleCount,
                      icon: <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />,
                    },
                    {
                      value: 'blocks',
                      label: '블록',
                      count: (activePreset.promptBlocks || []).length,
                      icon: <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />,
                    },
                    {
                      value: 'regex',
                      label: '정규식',
                      count: activeRegexCount,
                      icon: <FileText className="w-3.5 h-3.5" strokeWidth={1.75} />,
                    },
                    {
                      value: 'rules',
                      label: '출력 규칙',
                      icon: <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.75} />,
                    },
                    {
                      value: 'modules',
                      label: '모듈',
                      count: risuModules.length,
                      icon: <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />,
                    },
                  ]}
                />
              </div>
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              {(activeTab === 'toggles' || activeTab === 'regex' || activeTab === 'modules') && (
                <input
                  type="text"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder="이름, 설명, 옵션, 정규식 패턴, 키로 필터링..."
                  className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px] text-slate-900 dark:text-slate-100"
                />
              )}

              {activeTab === 'modules' && (
                <div className="space-y-3" data-testid="preset-modules-panel">
                  <input
                    ref={moduleFileInputRef}
                    type="file"
                    accept=".risum,.json,application/json,application/octet-stream,*/*"
                    onChange={(e) => void handleImportModuleFile(e)}
                    className="hidden"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[12px] text-[var(--kora-text-muted)] leading-relaxed">
                      RisuAI 모듈(.risum / JSON)을 전역 적용하거나 캐릭터·채팅별로 켜고 끌 수 있습니다.
                    </p>
                    <button
                      type="button"
                      disabled={!onAddRisuModule}
                      onClick={() => moduleFileInputRef.current?.click()}
                      className="kora-btn-primary min-h-[44px] px-4 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45 shrink-0"
                    >
                      <Upload className="w-4 h-4" />
                      <span>.risum / JSON 가져오기</span>
                    </button>
                  </div>

                  {(() => {
                    const q = filterQuery.trim().toLowerCase();
                    const filteredMods = q
                      ? risuModules.filter((m) =>
                          `${m.name} ${m.description} ${m.namespace || ''} ${(m.toggles || [])
                            .map((t) => `${t.label} ${t.description || ''}`)
                            .join(' ')}`
                            .toLowerCase()
                            .includes(q)
                        )
                      : risuModules;

                    if (filteredMods.length === 0) {
                      return (
                        <div className="kora-glass-tile rounded-xl p-6 text-center text-[13px] text-slate-500 dark:text-slate-400 border-dashed">
                          {q
                            ? '검색 결과와 일치하는 모듈이 없습니다.'
                            : '등록된 RisuAI 모듈이 없습니다. 위 버튼으로 .risum 또는 JSON 파일을 추가해 보세요.'}
                        </div>
                      );
                    }

                    return filteredMods.map((mod) => {
                      const isExpanded = Boolean(expandedModuleIds[mod.id]);
                      const toggleCount = (mod.toggles || []).filter(
                        (t) => t.kind !== 'divider' && t.kind !== 'group' && t.kind !== 'caption'
                      ).length;
                      return (
                        <div
                          key={mod.id}
                          className="kora-glass-tile rounded-2xl p-3.5 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {mod.name}
                                </h3>
                                {mod.enabledGlobally && (
                                  <span className="px-2 py-0.5 rounded-full bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-semibold whitespace-nowrap">
                                    전역 적용
                                  </span>
                                )}
                              </div>
                              {mod.description && (
                                <p className="text-[12px] leading-relaxed text-slate-600 dark:text-slate-400 whitespace-pre-line">
                                  {mod.description}
                                </p>
                              )}
                              <p className="text-[12px] text-slate-500 dark:text-slate-400 font-mono">
                                로어북 {mod.lorebook.length} · 정규식 {mod.regexScripts.length} · 토글 {toggleCount}
                                {mod.backgroundHTML ? ' · 상태창 스타일' : ''}
                              </p>
                            </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              aria-label={`${mod.name} 우선순위 올리기`}
                              disabled={!onUpdateRisuModule}
                              onClick={() => handleMoveModule(mod.id, -1)}
                              className="kora-btn-glass h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 disabled:opacity-35"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={`${mod.name} 우선순위 내리기`}
                              disabled={!onUpdateRisuModule}
                              onClick={() => handleMoveModule(mod.id, 1)}
                              className="kora-btn-glass h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 disabled:opacity-35"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              role="switch"
                              aria-label={`${mod.name} 전역 적용`}
                              aria-checked={mod.enabledGlobally}
                              disabled={!onUpdateRisuModule}
                              onClick={() =>
                                onUpdateRisuModule?.({
                                  ...mod,
                                  enabledGlobally: !mod.enabledGlobally,
                                })
                              }
                              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                                mod.enabledGlobally
                                  ? 'bg-[var(--kora-accent)]'
                                  : 'bg-slate-300/80 dark:bg-white/15'
                              }`}
                            >
                              <span
                                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                                  mod.enabledGlobally ? 'translate-x-6' : 'translate-x-1'
                                }`}
                              />
                            </button>
                          </div>
                          </div>

                          <div className={`grid gap-2 ${toggleCount > 0 ? 'grid-cols-3' : 'grid-cols-2'}`}>
                            {toggleCount > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedModuleIds((prev) => ({
                                    ...prev,
                                    [mod.id]: !prev[mod.id],
                                  }))
                                }
                                className="kora-btn-glass min-h-[42px] min-w-0 overflow-hidden px-3 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap"
                              >
                                <ChevronDown
                                  className={`w-4 h-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                                />
                                <span>토글 설정</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleExportModule(mod)}
                              className="kora-btn-glass min-h-[42px] px-3 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                            >
                              <Download className="w-4 h-4" />
                              <span>내보내기</span>
                            </button>
                            <button
                              type="button"
                              disabled={!onDeleteRisuModule}
                              onClick={() => {
                                onDeleteRisuModule?.(mod.id);
                                showNotice(`"${mod.name}" 모듈을 삭제했습니다.`);
                              }}
                              className="min-h-[42px] px-3 rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45"
                            >
                              <Trash2 className="w-4 h-4" />
                              <span>삭제</span>
                            </button>
                          </div>

                          {isExpanded && mod.toggles && mod.toggles.length > 0 && (
                            <div className="pt-2 border-t border-[var(--kora-border)] space-y-2">
                              <PresetToggleControlList
                                toggles={mod.toggles}
                                filterQuery={filterQuery}
                                onUpdateToggle={(toggleId, patch: Partial<PresetToggle>) => {
                                  if (!onUpdateRisuModule) return;
                                  const nextToggles = (mod.toggles || []).map((t) =>
                                    t.id === toggleId ? { ...t, ...patch } : t
                                  );
                                  const nextVals = { ...(mod.toggleValues || {}) };
                                  const changed = nextToggles.find((t) => t.id === toggleId);
                                  if (changed && changed.key) {
                                    nextVals[changed.key] =
                                      changed.value !== undefined
                                        ? String(changed.value)
                                        : changed.enabled
                                          ? '1'
                                          : '0';
                                  }
                                  onUpdateRisuModule({
                                    ...mod,
                                    toggles: nextToggles,
                                    toggleValues: nextVals,
                                  });
                                }}
                              />
                            </div>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              )}

              {activeTab === 'sampling' && (
                <PresetSamplingEditor
                  preset={activePreset}
                  settings={settings}
                  onUpdatePreset={onUpdatePreset}
                  defaultExpanded
                  onNotice={showNotice}
                />
              )}

              {activeTab === 'blocks' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      블록 순서·활성 여부·역할·내용을 편집합니다. (동일 이름/ID 토글과 자동 동기화)
                    </p>
                    <button
                      type="button"
                      onClick={handleAddPromptBlock}
                      className="kora-btn-primary h-8 px-3 rounded-xl text-xs font-semibold flex items-center gap-1 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      블록 추가
                    </button>
                  </div>

                  {(activePreset.promptBlocks || []).length === 0 ? (
                    <div className="kora-glass-tile rounded-xl p-4 text-xs text-slate-500 dark:text-slate-400 text-center">
                      등록된 프롬프트 블록이 없습니다. [블록 추가]로 직접 구성해 보세요.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {(activePreset.promptBlocks || []).map((block, idx) => (
                        <div
                          key={block.id}
                          className="kora-glass-tile rounded-2xl p-3 space-y-2"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded-md bg-slate-900/[0.06] dark:bg-white/[0.08] text-[12px] font-mono text-slate-500 dark:text-slate-400">
                              #{idx + 1}
                            </span>
                            <input
                              type="text"
                              value={block.name}
                              onChange={(e) => {
                                const nextBlocks = (activePreset.promptBlocks || []).map((b) =>
                                  b.id === block.id ? { ...b, name: e.target.value } : b
                                );
                                onUpdatePreset({ ...activePreset, promptBlocks: nextBlocks });
                              }}
                              className="kora-input flex-1 min-w-[140px] min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-semibold text-slate-900 dark:text-white"
                            />
                            <select
                              value={block.role || 'system'}
                              onChange={(e) => {
                                const nextBlocks = (activePreset.promptBlocks || []).map((b) =>
                                  b.id === block.id ? { ...b, role: e.target.value } : b
                                );
                                onUpdatePreset({ ...activePreset, promptBlocks: nextBlocks });
                              }}
                              aria-label="블록 역할"
                              className="kora-input min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-mono text-slate-800 dark:text-slate-100"
                            >
                              <option value="system">system</option>
                              <option value="user">user</option>
                              <option value="assistant">assistant</option>
                            </select>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveBlock(idx, -1)}
                                className="kora-btn-glass h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 disabled:opacity-30"
                                aria-label="위로 이동"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === (activePreset.promptBlocks || []).length - 1}
                                onClick={() => handleMoveBlock(idx, 1)}
                                className="kora-btn-glass h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 disabled:opacity-30"
                                aria-label="아래로 이동"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={block.enabled}
                                data-checked={block.enabled ? 'true' : 'false'}
                                onClick={() => handleSyncBlockEnabled(block, !block.enabled)}
                                className="kora-toggle shrink-0"
                                aria-label={`${block.name} 활성화`}
                              >
                                <span
                                  className={`inline-block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                                    block.enabled ? 'translate-x-5' : 'translate-x-1'
                                  }`}
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const nextBlocks = (activePreset.promptBlocks || []).filter(
                                    (b) => b.id !== block.id
                                  );
                                  onUpdatePreset({ ...activePreset, promptBlocks: nextBlocks });
                                }}
                                className="h-8 w-8 rounded-lg text-slate-400 hover:text-rose-500 flex items-center justify-center"
                                aria-label="블록 삭제"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <textarea
                            rows={3}
                            value={block.content}
                            onChange={(e) => {
                              const nextBlocks = (activePreset.promptBlocks || []).map((b) =>
                                b.id === block.id ? { ...b, content: e.target.value } : b
                              );
                              onUpdatePreset({ ...activePreset, promptBlocks: nextBlocks });
                            }}
                            placeholder="프롬프트 블록 본문..."
                            className="kora-input w-full p-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 leading-relaxed"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'toggles' && (
                <PresetToggleControlList
                  toggles={activePreset.toggles || []}
                  filterQuery={filterQuery}
                  onUpdateToggle={handleUpdateToggle}
                />
              )}

              {activeTab === 'regex' && (
                <PresetRegexControlList
                  scripts={activePreset.regexScripts || []}
                  filterQuery={filterQuery}
                  onToggleScript={(scriptId) =>
                    onUpdatePreset({
                      ...activePreset,
                      regexScripts: (activePreset.regexScripts || []).map((r) =>
                        r.id === scriptId ? { ...r, enabled: !r.enabled } : r
                      ),
                    })
                  }
                />
              )}

              {activeTab === 'rules' && (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      시스템 템플릿
                    </label>
                    <textarea
                      rows={5}
                      value={activePreset.systemTemplate}
                      onChange={(e) => {
                        const nextTpl = e.target.value;
                        const nextBlocks = Array.isArray(activePreset.promptBlocks)
                          ? (() => {
                              let replaced = false;
                              return activePreset.promptBlocks.map((b) => {
                                if (
                                  !replaced &&
                                  (b.content.trim() ===
                                    (activePreset.systemTemplate || '').trim() ||
                                    b.type === 'plain' ||
                                    b.type === 'main')
                                ) {
                                  replaced = true;
                                  return { ...b, content: nextTpl };
                                }
                                return b;
                              });
                            })()
                          : undefined;
                        onUpdatePreset({
                          ...activePreset,
                          systemTemplate: nextTpl,
                          ...(nextBlocks ? { promptBlocks: nextBlocks } : {}),
                        });
                      }}
                      placeholder="비워두면 프리셋 프롬프트 블록이나 기본 지침을 사용합니다."
                      className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100 leading-relaxed"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      글로벌 노트 · 대화 후 지시
                    </label>
                    <textarea
                      rows={3}
                      value={activePreset.postHistory}
                      onChange={(e) =>
                        onUpdatePreset({
                          ...activePreset,
                          postHistory: e.target.value,
                        })
                      }
                      placeholder="대화 및 생성 지시 끝에 덧붙일 공통 규칙을 입력하세요."
                      className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100 leading-relaxed"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      탈옥 지시문
                    </label>
                    <textarea
                      rows={3}
                      value={activePreset.jailbreakPrompt || ''}
                      onChange={(e) =>
                        onUpdatePreset({
                          ...activePreset,
                          jailbreakPrompt: e.target.value,
                        })
                      }
                      placeholder="대화 후반부에 추가할 탈옥 지시문을 입력하세요."
                      className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100 leading-relaxed"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      응답 시작 문구
                    </label>
                    <textarea
                      rows={2}
                      value={activePreset.prefill || ''}
                      onChange={(e) =>
                        onUpdatePreset({
                          ...activePreset,
                          prefill: e.target.value,
                        })
                      }
                      placeholder="모델 응답 첫 머리에 미리 넣을 문구를 입력하세요."
                      className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100 leading-relaxed"
                    />
                  </div>

                  <div className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        프리셋 컨텍스트 한도
                      </p>
                      <p className="text-[12px] text-slate-500 dark:text-slate-400">
                        이 프리셋 사용 시 적용할 최대 컨텍스트 토큰 수입니다.
                      </p>
                    </div>
                    <NumericInput
                      value={activePreset.samplingOverrides?.maxContext ?? settings.contextSize}
                      min={512}
                      max={200000}
                      onChange={(val) =>
                        onUpdatePreset({
                          ...activePreset,
                          samplingOverrides: {
                            ...(activePreset.samplingOverrides || {}),
                            maxContext: val,
                          },
                        })
                      }
                      className="kora-input w-28 min-h-[44px] px-3 rounded-xl text-xs font-mono tabular-nums text-right text-[var(--kora-text)]"
                    />
                  </div>

                  {/* Global Output & Formatting Rules */}
                  <div className="pt-2 space-y-2 border-t border-slate-200/70 dark:border-white/[0.08]">
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      공통 출력 규칙 (전역 채팅 적용)
                    </p>

                    <div className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          USER 사칭 방지 지시 자동 주입
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-slate-400">
                          AI가 사용자의 행동·대사를 대신 서술하지 않도록 시스템 지침을 추가합니다
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.preventUserImpersonation !== false}
                        data-checked={settings.preventUserImpersonation !== false ? 'true' : 'false'}
                        onClick={() =>
                          onUpdateSettings({
                            preventUserImpersonation: settings.preventUserImpersonation === false,
                          })
                        }
                        className="kora-toggle shrink-0"
                      >
                        <span
                          className={`inline-block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                            settings.preventUserImpersonation !== false
                              ? 'translate-x-5'
                              : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          Risu 카드 커스텀 HTML/CSS 출력 서식
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-slate-400">
                          상태창·정규식 HTML 템플릿을 말풍선 안에 렌더링합니다
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.renderRisuCustomUi}
                        data-checked={settings.renderRisuCustomUi ? 'true' : 'false'}
                        onClick={() =>
                          onUpdateSettings({
                            renderRisuCustomUi: !settings.renderRisuCustomUi,
                          })
                        }
                        className="kora-toggle shrink-0"
                      >
                        <span
                          className={`inline-block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                            settings.renderRisuCustomUi ? 'translate-x-5' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          추론 과정(Thinking) 활성화
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-slate-400">
                          추론 지원 모델에서 `&lt;think&gt;` 사고 과정을 생성합니다
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.enableThinking !== false}
                        data-checked={settings.enableThinking !== false ? 'true' : 'false'}
                        onClick={() =>
                          onUpdateSettings({
                            enableThinking: settings.enableThinking === false,
                          })
                        }
                        className="kora-toggle shrink-0"
                      >
                        <span
                          className={`inline-block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                            settings.enableThinking !== false ? 'translate-x-5' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
