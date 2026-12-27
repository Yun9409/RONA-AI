import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import {
  HF_MIRROR_PRESETS,
  normalizeHuggingFaceMirrorBaseUrl,
  verifyCivitaiApiKey,
  verifyHuggingFaceToken,
} from '../utils/modelHubAndComfy';

interface ModelHubTokenCardProps {
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  compact?: boolean;
}

export const ModelHubTokenCard: React.FC<ModelHubTokenCardProps> = ({
  settings,
  onUpdateSettings,
  compact = false,
}) => {
  const [hfDraft, setHfDraft] = useState(settings.hfToken || '');
  const [hfMirrorDraft, setHfMirrorDraft] = useState(settings.hfMirrorBaseUrl || '');
  const [civitaiDraft, setCivitaiDraft] = useState(settings.civitaiToken || '');
  const [showHf, setShowHf] = useState(false);
  const [showCivitai, setShowCivitai] = useState(false);

  const [verifyingHf, setVerifyingHf] = useState(false);
  const [hfFeedback, setHfFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [hfMirrorFeedback, setHfMirrorFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const [verifyingCivitai, setVerifyingCivitai] = useState(false);
  const [civitaiFeedback, setCivitaiFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  useEffect(() => {
    setHfDraft(settings.hfToken || '');
  }, [settings.hfToken]);

  useEffect(() => {
    setHfMirrorDraft(settings.hfMirrorBaseUrl || '');
  }, [settings.hfMirrorBaseUrl]);

  useEffect(() => {
    setCivitaiDraft(settings.civitaiToken || '');
  }, [settings.civitaiToken]);

  const cleanSavedHf = (settings.hfToken || '').trim();
  const cleanSavedHfMirror = normalizeHuggingFaceMirrorBaseUrl(settings.hfMirrorBaseUrl);
  const cleanSavedCivitai = (settings.civitaiToken || '').trim();

  const handleApplyHfMirror = (rawValue: string) => {
    const trimmed = rawValue.trim();
    if (!trimmed || /^https:\/\/(www\.)?huggingface\.co\/?$/i.test(trimmed)) {
      setHfMirrorDraft('');
      onUpdateSettings({ hfMirrorBaseUrl: '' });
      setHfMirrorFeedback({
        ok: true,
        text: '기본 HuggingFace 도메인(https://huggingface.co)을 사용합니다.',
      });
      return;
    }
    const normalized = normalizeHuggingFaceMirrorBaseUrl(trimmed);
    if (!normalized) {
      setHfMirrorFeedback({
        ok: false,
        text: '미러 주소는 https:// 형식의 유효한 도메인만 사용할 수 있습니다 (예: https://hf-mirror.com).',
      });
      return;
    }
    setHfMirrorDraft(normalized);
    onUpdateSettings({ hfMirrorBaseUrl: normalized });
    setHfMirrorFeedback({
      ok: true,
      text: `HuggingFace 미러 적용됨: ${normalized}`,
    });
  };

  const handleSaveHf = () => {
    const clean = hfDraft.trim().replace(/^Bearer\s+/i, '').trim();
    setHfDraft(clean);
    onUpdateSettings({
      hfToken: clean,
      ...(clean ? { rememberTokens: true } : {}),
    });
    setHfFeedback({
      ok: true,
      text: clean
        ? 'HuggingFace Access Token을 기기 보안 저장소에 영구 저장했습니다.'
        : 'HuggingFace Access Token을 비웠습니다.',
    });
  };

  const handleDeleteHf = () => {
    setHfDraft('');
    onUpdateSettings({ hfToken: '' });
    setHfFeedback({
      ok: true,
      text: '저장된 HuggingFace Access Token을 삭제했습니다.',
    });
  };

  const handleVerifyHf = async () => {
    const clean = (hfDraft || settings.hfToken || '')
      .trim()
      .replace(/^Bearer\s+/i, '')
      .trim();
    if (!clean) {
      setHfFeedback({
        ok: false,
        text: '검증할 HuggingFace Access Token(hf_...)을 입력해 주세요.',
      });
      return;
    }
    setVerifyingHf(true);
    setHfFeedback(null);
    try {
      const res = await verifyHuggingFaceToken(clean, cleanSavedHfMirror);
      if (res.ok && clean !== cleanSavedHf) {
        onUpdateSettings({ hfToken: clean, rememberTokens: true });
      }
      setHfFeedback({ ok: res.ok, text: res.message });
    } finally {
      setVerifyingHf(false);
    }
  };

  const handleSaveCivitai = () => {
    const clean = civitaiDraft.trim().replace(/^Bearer\s+/i, '').trim();
    setCivitaiDraft(clean);
    onUpdateSettings({
      civitaiToken: clean,
      ...(clean ? { rememberTokens: true } : {}),
    });
    setCivitaiFeedback({
      ok: true,
      text: clean
        ? 'Civitai API Key를 기기 보안 저장소에 영구 저장했습니다.'
        : 'Civitai API Key를 비웠습니다.',
    });
  };

  const handleDeleteCivitai = () => {
    setCivitaiDraft('');
    onUpdateSettings({ civitaiToken: '' });
    setCivitaiFeedback({
      ok: true,
      text: '저장된 Civitai API Key를 삭제했습니다.',
    });
  };

  const handleVerifyCivitai = async () => {
    const clean = (civitaiDraft || settings.civitaiToken || '')
      .trim()
      .replace(/^Bearer\s+/i, '')
      .trim();
    if (!clean) {
      setCivitaiFeedback({
        ok: false,
        text: '검증할 Civitai API Key를 입력해 주세요.',
      });
      return;
    }
    setVerifyingCivitai(true);
    setCivitaiFeedback(null);
    try {
      const res = await verifyCivitaiApiKey(clean);
      if (res.ok && clean !== cleanSavedCivitai) {
        onUpdateSettings({ civitaiToken: clean, rememberTokens: true });
      }
      setCivitaiFeedback({ ok: res.ok, text: res.message });
    } finally {
      setVerifyingCivitai(false);
    }
  };

  const inputCls =
    'kora-input flex-1 min-w-0 h-10 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none';

  return (
    <div className={compact ? 'space-y-3' : 'space-y-3.5'}>
      <p className="text-[11.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
        HuggingFace 요청에는 HF 토큰만, Civitai 요청에는 Civitai 키만 엄격히 분리 전송되며 기기 암호화 저장소에 영구 보관됩니다 (백업 JSON 내보내기 시 자동 제외).
      </p>

      {/* 1. HuggingFace Access Token */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-900/[0.03] dark:bg-white/[0.03] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <KeyRound className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span className="text-xs font-bold text-slate-900 dark:text-white">
              HuggingFace Access Token
            </span>
            <span className="text-[10.5px] text-slate-400 font-mono hidden sm:inline">
              (hf_...)
            </span>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
              cleanSavedHf
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-500/12 text-slate-500 dark:text-slate-400'
            }`}
          >
            {cleanSavedHf ? '저장됨' : '미등록'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <input
            type={showHf ? 'text' : 'password'}
            value={hfDraft}
            onChange={(e) => setHfDraft(e.target.value)}
            onInput={(e) => setHfDraft(e.currentTarget.value)}
            placeholder="hf_xxxxxxxxxxxxxxxxxxxxxxxx"
            autoComplete="off"
            spellCheck={false}
            aria-label="HuggingFace Access Token"
            className={inputCls}
          />
          <button
            type="button"
            onClick={() => setShowHf((v) => !v)}
            className="kora-btn-glass h-10 w-10 rounded-xl flex items-center justify-center text-slate-500 hover:text-[#3B9EFF] shrink-0"
            aria-label={showHf ? 'HuggingFace 토큰 숨기기' : 'HuggingFace 토큰 보기'}
            title={showHf ? '숨기기' : '보기'}
          >
            {showHf ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        <div
          className={`grid ${
            cleanSavedHf || hfDraft.trim() ? 'grid-cols-3' : 'grid-cols-2'
          } gap-1.5`}
        >
          <button
            type="button"
            onClick={handleSaveHf}
            className="kora-btn-primary h-8 w-full px-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
          >
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">저장</span>
          </button>
          <button
            type="button"
            disabled={verifyingHf}
            onClick={() => void handleVerifyHf()}
            className="kora-btn-glass h-8 w-full px-2 rounded-xl text-[11px] font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1 whitespace-nowrap min-w-0 disabled:opacity-50"
          >
            {verifyingHf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B9EFF] shrink-0" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
            )}
            <span className="truncate">{verifyingHf ? '검증 중…' : '토큰 검증'}</span>
          </button>
          {(cleanSavedHf || hfDraft.trim()) && (
            <button
              type="button"
              onClick={handleDeleteHf}
              className="h-8 w-full px-2 rounded-xl bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
            >
              <Trash2 className="w-3 h-3 shrink-0" />
              <span className="truncate">삭제</span>
            </button>
          )}
        </div>

        {hfFeedback && (
          <div
            className={`px-3 py-2 rounded-xl border text-[11.5px] flex items-center gap-2 ${
              hfFeedback.ok
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
            }`}
          >
            {hfFeedback.ok ? (
              <Check className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="min-w-0 break-words">{hfFeedback.text}</span>
          </div>
        )}

        {/* 1B. HuggingFace Mirror Domain */}
        <div className="pt-2.5 border-t border-slate-200/70 dark:border-white/[0.07] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Globe className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
              <span className="text-[11.5px] font-bold text-slate-900 dark:text-white">
                HuggingFace 미러 도메인
              </span>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-500/12 text-slate-600 dark:text-slate-300">
              {cleanSavedHfMirror ? '미러 활성' : '기본 (huggingface.co)'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {HF_MIRROR_PRESETS.map((preset) => {
              const selected = cleanSavedHfMirror === preset.value;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => handleApplyHfMirror(preset.value)}
                  className={`h-8 px-2.5 rounded-xl text-[11px] font-semibold border transition-colors truncate ${
                    selected
                      ? 'border-[#3B9EFF]/60 bg-[#3B9EFF]/14 text-slate-900 dark:text-white'
                      : 'border-slate-200/80 dark:border-white/[0.08] bg-white/50 dark:bg-white/[0.02] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="url"
              value={hfMirrorDraft}
              onChange={(e) => setHfMirrorDraft(e.target.value)}
              placeholder="사용자 지정 HTTPS 미러 (예: https://hf-mirror.com)"
              autoComplete="off"
              spellCheck={false}
              aria-label="HuggingFace 미러 주소"
              className={inputCls}
            />
            <button
              type="button"
              onClick={() => handleApplyHfMirror(hfMirrorDraft)}
              className="kora-btn-primary h-10 px-3 rounded-xl text-[11px] font-semibold shrink-0"
            >
              적용
            </button>
          </div>

          <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug">
            다운로드 연결이 느리거나 시간 초과가 발생하면 미러로 전환할 수 있습니다. 인증 토큰은 huggingface.co 및 직접 지정한 HTTPS 미러 호스트에만 전송됩니다.
          </p>

          {hfMirrorFeedback && (
            <div
              className={`px-3 py-2 rounded-xl border text-[11px] flex items-center gap-2 ${
                hfMirrorFeedback.ok
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
              }`}
            >
              {hfMirrorFeedback.ok ? (
                <Check className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="min-w-0 break-words">{hfMirrorFeedback.text}</span>
            </div>
          )}
        </div>
      </div>

      {/* 2. Civitai API Key */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-900/[0.03] dark:bg-white/[0.03] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <KeyRound className="w-3.5 h-3.5 text-sky-500 shrink-0" />
            <span className="text-xs font-bold text-slate-900 dark:text-white">
              Civitai API Key
            </span>
            <span className="text-[10.5px] text-slate-400 hidden sm:inline">
              (civitai.com 계정 API 키)
            </span>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
              cleanSavedCivitai
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-500/12 text-slate-500 dark:text-slate-400'
            }`}
          >
            {cleanSavedCivitai ? '저장됨' : '미등록'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <input
            type={showCivitai ? 'text' : 'password'}
            value={civitaiDraft}
            onChange={(e) => setCivitaiDraft(e.target.value)}
            onInput={(e) => setCivitaiDraft(e.currentTarget.value)}
            placeholder="Civitai API Key 입력"
            autoComplete="off"
            spellCheck={false}
            aria-label="Civitai API Key"
            className={inputCls}
          />
          <button
            type="button"
            onClick={() => setShowCivitai((v) => !v)}
            className="kora-btn-glass h-10 w-10 rounded-xl flex items-center justify-center text-slate-500 hover:text-[#3B9EFF] shrink-0"
            aria-label={showCivitai ? 'Civitai 키 숨기기' : 'Civitai 키 보기'}
            title={showCivitai ? '숨기기' : '보기'}
          >
            {showCivitai ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        <div
          className={`grid ${
            cleanSavedCivitai || civitaiDraft.trim() ? 'grid-cols-3' : 'grid-cols-2'
          } gap-1.5`}
        >
          <button
            type="button"
            onClick={handleSaveCivitai}
            className="kora-btn-primary h-8 w-full px-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
          >
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">저장</span>
          </button>
          <button
            type="button"
            disabled={verifyingCivitai}
            onClick={() => void handleVerifyCivitai()}
            className="kora-btn-glass h-8 w-full px-2 rounded-xl text-[11px] font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1 whitespace-nowrap min-w-0 disabled:opacity-50"
          >
            {verifyingCivitai ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B9EFF] shrink-0" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
            )}
            <span className="truncate">{verifyingCivitai ? '검증 중…' : '키 검증'}</span>
          </button>
          {(cleanSavedCivitai || civitaiDraft.trim()) && (
            <button
              type="button"
              onClick={handleDeleteCivitai}
              className="h-8 w-full px-2 rounded-xl bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
            >
              <Trash2 className="w-3 h-3 shrink-0" />
              <span className="truncate">삭제</span>
            </button>
          )}
        </div>

        {civitaiFeedback && (
          <div
            className={`px-3 py-2 rounded-xl border text-[11.5px] flex items-center gap-2 ${
              civitaiFeedback.ok
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
            }`}
          >
            {civitaiFeedback.ok ? (
              <Check className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="min-w-0 break-words">{civitaiFeedback.text}</span>
          </div>
        )}
      </div>
    </div>
  );
};
