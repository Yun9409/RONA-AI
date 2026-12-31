import React, { useEffect, useRef, useState } from 'react';
import {
  Cpu,
  FileUp,
  FolderSearch,
  Loader2,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AuxiliaryEngineChoice,
  AuxiliaryModelRouting,
  AuxiliaryRouteSlot,
  EngineSettings,
  LocalModel,
  MlKitCustomSlotModel,
  MlKitGenAiFeatureId,
} from '../types/studio';
import { DEFAULT_AUXILIARY_MODEL_ROUTING } from '../data/defaults';
import {
  isDesktopApp,
  isNativeAndroidApp,
  KoraOnDevice,
  type ScannedLocalFile,
} from '../utils/nativeBridge';

export const MLKIT_SLOT_MODEL_EXTENSIONS = ['.task', '.tflite', '.litertlm', '.gguf', '.onnx'] as const;

export function extractModelExt(fileName: string): string {
  const lower = (fileName || '').trim().toLowerCase();
  for (const ext of MLKIT_SLOT_MODEL_EXTENSIONS) {
    if (lower.endsWith(ext)) return ext;
  }
  return '';
}

function formatSlotFileSize(sizeBytes?: number): string {
  if (!sizeBytes || !Number.isFinite(sizeBytes) || sizeBytes <= 0) return '';
  if (sizeBytes >= 1024 * 1024 * 1024) {
    return `${(sizeBytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (sizeBytes >= 1024 * 1024) {
    return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
}

export interface MlKitSlotModelPickerModalProps {
  featureId: MlKitGenAiFeatureId | null;
  featureLabel: string;
  currentModel?: MlKitCustomSlotModel | null;
  onRegister: (featureId: MlKitGenAiFeatureId, model: MlKitCustomSlotModel) => void;
  onClear: (featureId: MlKitGenAiFeatureId) => void;
  onClose: () => void;
  onNotice?: (msg: string) => void;
}

export const MlKitSlotModelPickerModal: React.FC<MlKitSlotModelPickerModalProps> = ({
  featureId,
  featureLabel,
  currentModel,
  onRegister,
  onClear,
  onClose,
  onNotice,
}) => {
  const isAndroid = isNativeAndroidApp();
  const webFileInputRef = useRef<HTMLInputElement | null>(null);
  const [picking, setPicking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scannedFiles, setScannedFiles] = useState<ScannedLocalFile[] | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    setScannedFiles(null);
    setModalError(null);
  }, [featureId]);

  if (!featureId) return null;

  const commitSlotModel = async (model: MlKitCustomSlotModel) => {
    if (isAndroid && typeof KoraOnDevice.setMlKitFeatureModelSlot === 'function') {
      await KoraOnDevice.setMlKitFeatureModelSlot({
        feature: featureId,
        path: model.path,
        name: model.name,
        sizeBytes: model.sizeBytes,
      }).catch(() => undefined);
    }
    onRegister(featureId, model);
    onNotice?.(`[${featureLabel}] 기능에 로컬 모델(${model.name})을 등록했습니다.`);
    onClose();
  };

  const handleClearSlot = async () => {
    if (isAndroid && typeof KoraOnDevice.setMlKitFeatureModelSlot === 'function') {
      await KoraOnDevice.setMlKitFeatureModelSlot({
        feature: featureId,
        path: '',
      }).catch(() => undefined);
    }
    onClear(featureId);
    onNotice?.(`[${featureLabel}] 기능의 로컬 모델 연결을 해제했습니다.`);
    onClose();
  };

  const handlePickFromDevice = async () => {
    setModalError(null);
    if (!isAndroid) {
      webFileInputRef.current?.click();
      return;
    }
    setPicking(true);
    try {
      const picked = await KoraOnDevice.pickModelFile({ strictModelExt: true });
      const ext = extractModelExt(picked.name || picked.path);
      if (!ext) {
        setModalError('지원하는 모델 형식(.task, .tflite, .litertlm, .gguf, .onnx)만 등록할 수 있습니다.');
        return;
      }
      await commitSlotModel({
        name: picked.name || picked.path.split(/[/\\]/).pop() || 'custom_model',
        path: picked.path,
        sizeBytes: picked.sizeBytes,
        format: ext,
        registeredAt: Date.now(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '파일 선택에 실패했습니다.');
      if (!msg.includes('취소')) {
        setModalError(msg);
      }
    } finally {
      setPicking(false);
    }
  };

  const handleWebFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const ext = extractModelExt(file.name);
    if (!ext) {
      setModalError('지원하는 모델 형식(.task, .tflite, .litertlm, .gguf, .onnx)만 등록할 수 있습니다.');
      return;
    }
    await commitSlotModel({
      name: file.name,
      path: `local://${file.name}`,
      sizeBytes: file.size,
      format: ext,
      registeredAt: Date.now(),
    });
  };

  const handleScanKoraModels = async () => {
    setModalError(null);
    if (!isAndroid) {
      setScannedFiles([]);
      setModalError('앱 보관함 스캔은 Android 앱에서 지원됩니다. 웹에서는 [기기 파일 선택]을 사용해 주세요.');
      return;
    }
    setScanning(true);
    try {
      const res = await KoraOnDevice.scanLocalModels();
      const filtered = (res.files || [])
        .filter((f) => Boolean(extractModelExt(f.name || f.path)))
        .sort((a, b) => {
          const aLower = (a.folder || a.path || '').toLowerCase();
          const bLower = (b.folder || b.path || '').toLowerCase();
          const aInVault = aLower.includes('llm_models') || aLower.includes('koramodels') ? 0 : 1;
          const bInVault = bLower.includes('llm_models') || bLower.includes('koramodels') ? 0 : 1;
          if (aInVault !== bInVault) return aInVault - bInVault;
          return (a.name || '').localeCompare(b.name || '');
        });
      setScannedFiles(filtered);
      if (filtered.length === 0) {
        setModalError('모델 보관함에서 등록 가능한 모델 파일을 찾지 못했습니다.');
      }
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '로컬 보관함 스캔에 실패했습니다.');
    } finally {
      setScanning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${featureLabel} 로컬 모델 등록`}
    >
      <div
        className="kora-sheet w-full max-w-md rounded-3xl p-4 sm:p-5 space-y-3.5 max-h-[82vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={webFileInputRef}
          type="file"
          accept=".task,.tflite,.litertlm,.gguf,.onnx"
          className="hidden"
          onChange={(e) => void handleWebFileSelected(e)}
        />

        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
              로컬 모델 등록 · {featureLabel}
            </h3>
            <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6] leading-snug">
              직접 준비한 <span className="font-mono">.task · .tflite · .litertlm · .gguf · .onnx</span> 파일을 이 기능에 영구 연결합니다.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-500 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            aria-label="닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {currentModel && (
          <div className="rounded-2xl border border-teal-500/30 bg-teal-500/10 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-teal-700 dark:text-teal-300">
                  현재 등록된 로컬 모델
                </div>
                <div className="text-xs font-mono font-semibold text-slate-900 dark:text-white truncate mt-0.5">
                  {currentModel.name}
                </div>
                <div className="text-[12px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {currentModel.path}
                  {currentModel.sizeBytes ? ` · ${formatSlotFileSize(currentModel.sizeBytes)}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleClearSlot()}
                className="min-h-[34px] px-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300 text-[12px] font-semibold leading-none whitespace-nowrap inline-flex items-center justify-center gap-1 shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>연결 해제</span>
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void handlePickFromDevice()}
            disabled={picking}
            className="kora-btn-primary kora-press min-h-[38px] min-w-0 overflow-hidden px-3 rounded-xl text-xs font-semibold leading-none whitespace-nowrap inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {picking ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <FileUp className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>기기 파일 선택</span>
          </button>

          <button
            type="button"
            onClick={() => void handleScanKoraModels()}
            disabled={scanning}
            className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold leading-none whitespace-nowrap text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {scanning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <FolderSearch className="w-3.5 h-3.5 text-sky-500 shrink-0" />
            )}
            <span>보관함 스캔</span>
          </button>
        </div>

        {modalError && (
          <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-600 dark:text-rose-300 leading-snug">
            {modalError}
          </div>
        )}

        {scannedFiles && scannedFiles.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
              발견된 로컬 모델 ({scannedFiles.length}개) · 탭하여 연결
            </div>
            <div className="max-h-52 overflow-y-auto space-y-1.5 pr-0.5">
              {scannedFiles.map((file) => {
                const ext = extractModelExt(file.name || file.path);
                const isSelected = currentModel?.path === file.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() =>
                      void commitSlotModel({
                        name: file.name,
                        path: file.path,
                        sizeBytes: file.sizeBytes,
                        format: ext,
                        registeredAt: Date.now(),
                      })
                    }
                    className={`w-full rounded-xl border px-3 py-2 text-left flex items-center justify-between gap-2 transition ${
                      isSelected
                        ? 'border-teal-500/45 bg-teal-500/12'
                        : 'border-black/[0.06] dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.04] hover:border-sky-500/40'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {file.name}
                      </div>
                      <div className="text-[12px] text-slate-500 dark:text-slate-400 truncate">
                        {file.folder || file.path}
                      </div>
                    </div>
                    <span className="text-[12px] font-mono font-semibold px-2 py-0.5 rounded-full bg-sky-500/12 text-sky-700 dark:text-sky-300 whitespace-nowrap shrink-0">
                      {formatSlotFileSize(file.sizeBytes) || ext}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

interface AuxiliaryRoutingSettingsCardProps {
  settings: EngineSettings;
  models: LocalModel[];
  onUpdateRouting: (next: AuxiliaryModelRouting) => void;
}

const ENGINE_CHOICE_OPTIONS: Array<{ value: AuxiliaryEngineChoice; label: string }> = [
  { value: 'main', label: '메인 엔진 그대로' },
  { value: 'aicore', label: 'Android AICore (Gemini Nano)' },
  { value: 'local_model', label: '지정 온디바이스 모델' },
  { value: 'api', label: '원격 API' },
];

const LTM_ENGINE_CHOICE_OPTIONS: Array<{ value: AuxiliaryEngineChoice; label: string }> = [
  ...ENGINE_CHOICE_OPTIONS,
  { value: 'mlkit_summarization', label: 'ML Kit 요약 전용 API (Summarization)' },
];

const DESKTOP_ENGINE_CHOICE_OPTIONS: Array<{ value: AuxiliaryEngineChoice; label: string }> = [
  { value: 'main', label: '메인 엔진 그대로' },
  { value: 'local_model', label: '지정 온디바이스 모델' },
  { value: 'api', label: '원격 API' },
];

export const AuxiliaryRoutingSettingsCard: React.FC<AuxiliaryRoutingSettingsCardProps> = ({
  settings,
  models,
  onUpdateRouting,
}) => {
  const isDesktop = isDesktopApp();
  const routing: AuxiliaryModelRouting =
    settings.auxiliaryModelRouting ?? DEFAULT_AUXILIARY_MODEL_ROUTING;
  const localLlms = models.filter((m) => m.category === 'llm' && Boolean(m.filePath));

  const updateSlot = (
    key: 'ltm' | 'scenePrompt' | 'utility',
    patch: Partial<AuxiliaryRouteSlot>
  ) => {
    const current = routing[key] || { engine: 'main' as const };
    const nextEngine = patch.engine ?? current.engine;
    const fallbackModelId = localLlms[0]?.id || '';
    const nextSlot: AuxiliaryRouteSlot = {
      engine: nextEngine,
      localModelId:
        nextEngine === 'local_model'
          ? patch.localModelId !== undefined
            ? patch.localModelId
            : current.localModelId || fallbackModelId
          : undefined,
    };
    onUpdateRouting({
      ...routing,
      [key]: nextSlot,
    });
  };

  const renderSlotRow = (
    key: 'ltm' | 'scenePrompt' | 'utility',
    title: string,
    hint: string
  ) => {
    const slot = routing[key] || { engine: 'main' as const };
    return (
      <div className="rounded-xl bg-black/[0.025] dark:bg-white/[0.03] border border-black/[0.04] dark:border-white/[0.06] p-3 space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <div className="text-[12.5px] font-semibold text-zinc-900 dark:text-zinc-100">
              {title}
            </div>
            <div className="text-[12px] text-zinc-500 dark:text-zinc-400">{hint}</div>
          </div>
          <select
            value={slot.engine}
            onChange={(e) =>
              updateSlot(key, { engine: e.target.value as AuxiliaryEngineChoice })
            }
            className="text-[12px] font-medium rounded-xl px-2.5 py-1.5 bg-white/80 dark:bg-zinc-800/90 border border-black/[0.08] dark:border-white/[0.1] text-zinc-900 dark:text-zinc-100 outline-none"
          >
            {(isDesktop
              ? DESKTOP_ENGINE_CHOICE_OPTIONS
              : key === 'ltm'
                ? LTM_ENGINE_CHOICE_OPTIONS
                : ENGINE_CHOICE_OPTIONS
            ).map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {slot.engine === 'local_model' && (
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[12px] text-zinc-500 dark:text-zinc-400 shrink-0">
              사용할 로컬 모델:
            </span>
            {localLlms.length > 0 ? (
              <select
                value={slot.localModelId || localLlms[0]?.id || ''}
                onChange={(e) => updateSlot(key, { localModelId: e.target.value })}
                className="min-w-0 flex-1 max-w-[260px] text-[12px] rounded-lg px-2 py-1 bg-white/80 dark:bg-zinc-800/90 border border-black/[0.08] dark:border-white/[0.1] text-zinc-800 dark:text-zinc-100 outline-none"
              >
                {localLlms.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fileName} ({m.format === 'LITERT' ? 'LiteRT' : 'GGUF'})
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-[12px] text-amber-600 dark:text-amber-300">
                스캔된 로컬 LLM 없음 (자동 폴백됨)
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-white/60 dark:bg-zinc-900/50 backdrop-blur-md p-4 space-y-3.5">
      <div className="flex items-start gap-2.5">
        <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/20 flex items-center justify-center shrink-0">
          <Cpu className="w-4 h-4 text-amber-600 dark:text-amber-300" />
        </div>
        <div>
          <h4 className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
            용도별 보조 모델 &amp; RAM 자동 전환
          </h4>
          <p className="text-[12px] text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
            {isDesktop
              ? 'LTM 요약·이미지 장면 프롬프트·번역 등 보조 작업에 경량 모델을 배정합니다. 메모리 부족 시 메인 모델을 안전하게 내린 뒤 보조 작업을 실행하고 자동 복귀합니다.'
              : 'LTM 요약·이미지 장면 프롬프트·번역 등 보조 작업에 가벼운 모델(Gemini Nano 등)을 배정합니다. 모바일 RAM 부족 시 메인 모델을 안전하게 내린 뒤 보조 작업을 실행하고 자동 복귀합니다.'}
          </p>
        </div>
      </div>

      <div className="space-y-2">
        {renderSlotRow('ltm', '장기기억 자동 요약', '3~5턴 누적 시 백그라운드 기억 그래프 추출')}
        {renderSlotRow('scenePrompt', '이미지 프롬프트 작성', '장면 설명 → 영문 이미지 생성 태그 변환')}
        {renderSlotRow('utility', '일반 번역 / 보조 작업', '메시지 번역 및 경량 보조 작업')}
      </div>

      <div className="pt-1 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-[12px] font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              자동 로드/언로드 (RAM 보호)
            </div>
            <div className="text-[12px] text-zinc-500 dark:text-zinc-400">
              여유 RAM이 임계치 미만이거나 로컬 모델 교체 시 메인 모델을 먼저 안전 해제해 OOM을 방지합니다.
            </div>
          </div>
          <input
            type="checkbox"
            checked={routing.autoRamGuard !== false}
            onChange={(e) =>
              onUpdateRouting({
                ...routing,
                autoRamGuard: e.target.checked,
              })
            }
            className="w-4 h-4 accent-[var(--kora-accent)] rounded shrink-0"
          />
        </label>

        {!isDesktop && (
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-[12px] font-medium text-zinc-800 dark:text-zinc-200">
              여유 RAM 충분 시 AICore 동시 유지
            </div>
            <div className="text-[12px] text-zinc-500 dark:text-zinc-400">
              여유 RAM이 안전 임계치 이상일 때만 메인 모델을 내리지 않고 시스템 AICore를 즉시 호출합니다.
            </div>
          </div>
          <input
            type="checkbox"
            checked={routing.allowAiCoreCoexistWhenRamHigh !== false}
            onChange={(e) =>
              onUpdateRouting({
                ...routing,
                allowAiCoreCoexistWhenRamHigh: e.target.checked,
              })
            }
            className="w-4 h-4 accent-[var(--kora-accent)] rounded shrink-0"
          />
        </label>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <div className="flex items-center justify-between gap-2 rounded-xl bg-black/[0.025] dark:bg-white/[0.03] px-3 py-2">
            <span className="text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
              여유 RAM 임계치
            </span>
            <select
              value={String(routing.ramThresholdGB ?? 3.5)}
              onChange={(e) =>
                onUpdateRouting({
                  ...routing,
                  ramThresholdGB: Number(e.target.value) || 3.5,
                })
              }
              className="text-[12px] font-semibold rounded-lg px-2 py-1 bg-white/80 dark:bg-zinc-800/90 border border-black/[0.08] dark:border-white/[0.1] text-zinc-800 dark:text-zinc-100 outline-none"
            >
              <option value="2.5">2.5 GB</option>
              <option value="3">3.0 GB</option>
              <option value="3.5">3.5 GB · 권장</option>
              <option value="4">4.0 GB</option>
              <option value="5">5.0 GB</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl bg-black/[0.025] dark:bg-white/[0.03] px-3 py-2">
            <span className="text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
              보조 모델 유휴 해제
            </span>
            <select
              value={String(routing.auxIdleUnloadSec ?? 15)}
              onChange={(e) =>
                onUpdateRouting({
                  ...routing,
                  auxIdleUnloadSec: Number(e.target.value),
                })
              }
              className="text-[12px] font-semibold rounded-lg px-2 py-1 bg-white/80 dark:bg-zinc-800/90 border border-black/[0.08] dark:border-white/[0.1] text-zinc-800 dark:text-zinc-100 outline-none"
            >
              <option value="0">완료 즉시</option>
              <option value="10">10초 후</option>
              <option value="15">15초 후 · 권장</option>
              <option value="30">30초 후</option>
              <option value="60">60초 후</option>
            </select>
          </div>
        </div>
      </div>
    </div>
  );
};
