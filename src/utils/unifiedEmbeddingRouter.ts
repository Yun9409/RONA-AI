import {
  embedWithMlKit,
  getNativeWebViewFetch,
  isMlKitFeatureUsable,
  sanitizeBearerToken,
} from '@rona/core-ai';
import { DEFAULT_EMBEDDING_ROUTING } from '../data/defaults';
import type {
  EmbeddingProviderChoice,
  EmbeddingRoutingConfig,
  EngineSettings,
} from '../types/studio';
import { requestPcEmbeddings } from './mobileNodeClient';
import { KoraOnDevice, isNativeAndroidApp } from './nativeBridge';
import { hasPcServerConfigured, isPcServerLlm } from './pcServerClient';
import { isExternalCloudApiLlm } from './pcServerRouting';

export type EmbeddingRole = 'query' | 'document';

export interface UnifiedEmbedBatchResult {
  vectors: number[][];
  provider: EmbeddingProviderChoice;
  cacheHits: number;
  computedCount: number;
}

export interface EmbeddingRouterEnvSnapshot {
  isNativeAndroid?: boolean;
  embeddingGemmaAvailable?: boolean;
}

const VALID_PROVIDERS = new Set<EmbeddingProviderChoice>([
  'auto_korean_best',
  'pc_bge_m3',
  'ondevice_embedding_gemma',
  'mlkit_embedding',
  'openai_compatible_embedding',
  'lexical_only',
]);

export function sanitizeEmbeddingRoutingConfig(
  input?: Partial<EmbeddingRoutingConfig> | null
): EmbeddingRoutingConfig {
  const src = input && typeof input === 'object' ? input : {};
  const provider: EmbeddingProviderChoice =
    typeof src.provider === 'string' && VALID_PROVIDERS.has(src.provider as EmbeddingProviderChoice)
      ? (src.provider as EmbeddingProviderChoice)
      : DEFAULT_EMBEDDING_ROUTING.provider;
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_EMBEDDING_ROUTING.enabled,
    provider,
    pcModelId: typeof src.pcModelId === 'string' ? src.pcModelId.trim() : '',
    customEndpointUrl:
      typeof src.customEndpointUrl === 'string'
        ? src.customEndpointUrl.trim().replace(/\/+$/, '')
        : '',
    customModelName: typeof src.customModelName === 'string' ? src.customModelName.trim() : '',
    customApiKey: typeof src.customApiKey === 'string' ? src.customApiKey.trim() : '',
  };
}

export function getEffectiveEmbeddingRouting(
  settings?: EngineSettings | null
): EmbeddingRoutingConfig {
  return sanitizeEmbeddingRoutingConfig(settings?.embeddingRouting ?? DEFAULT_EMBEDDING_ROUTING);
}

/**
 * 외부 클라우드 API 격리 규칙:
 * isExternalCloudApiLlm(settings) === true일 때는 로컬 PC 서버(127.0.0.1:48720 등)로
 * 자동 임베딩 또는 문서 파싱 요청이 절대 나가지 않도록 차단합니다.
 */
export function canUsePcEmbeddingServer(settings?: EngineSettings | null): boolean {
  if (!settings || !hasPcServerConfigured(settings)) return false;
  if (isExternalCloudApiLlm(settings)) return false;
  return isPcServerLlm(settings) || settings.pcServerEnabled !== false;
}

// ───────────────────── IndexedDB 영구 임베딩 벡터 캐시 (rona_embedding_cache_v1) ─────────────────────

const EMBEDDING_CACHE_DB = 'rona_embedding_cache_v1';
const EMBEDDING_CACHE_STORE = 'vectors';
const MAX_MEM_CACHE_ENTRIES = 3000;
const MAX_IDB_CACHE_ENTRIES = 6000;

interface CachedVectorEntry {
  key: string;
  vector: number[];
  updatedAt: number;
}

const memoryVectorCache = new Map<string, number[]>();
let idbPromise: Promise<IDBDatabase | null> | null = null;

function hashTextFnv1a(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${(h >>> 0).toString(36)}_${text.length}`;
}

function makeCacheKey(providerTag: string, role: EmbeddingRole, nfcText: string): string {
  return `${providerTag}|${role}|${hashTextFnv1a(nfcText)}`;
}

function openEmbeddingCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (idbPromise) return idbPromise;
  const openPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(EMBEDDING_CACHE_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(EMBEDDING_CACHE_STORE)) {
          const store = db.createObjectStore(EMBEDDING_CACHE_STORE, { keyPath: 'key' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          if (idbPromise === openPromise) idbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          if (idbPromise === openPromise) idbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        if (idbPromise === openPromise) idbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        if (idbPromise === openPromise) idbPromise = null;
        resolve(null);
      };
    } catch {
      if (idbPromise === openPromise) idbPromise = null;
      resolve(null);
    }
  });
  idbPromise = openPromise;
  return openPromise;
}

async function readCachedVectors(keys: string[]): Promise<Map<string, number[]>> {
  const hits = new Map<string, number[]>();
  const missing: string[] = [];

  for (const key of keys) {
    const mem = memoryVectorCache.get(key);
    if (mem && mem.length > 0) {
      hits.set(key, mem);
    } else {
      missing.push(key);
    }
  }
  if (missing.length === 0) return hits;

  const db = await openEmbeddingCacheDb();
  if (!db) return hits;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(EMBEDDING_CACHE_STORE, 'readonly');
      const store = tx.objectStore(EMBEDDING_CACHE_STORE);
      let remaining = missing.length;
      for (const key of missing) {
        const req = store.get(key);
        req.onsuccess = () => {
          const rec = req.result as CachedVectorEntry | undefined;
          if (rec && Array.isArray(rec.vector) && rec.vector.length > 0) {
            setMemoryVector(key, rec.vector);
            hits.set(key, rec.vector);
          }
          remaining -= 1;
          if (remaining <= 0) resolve();
        };
        req.onerror = () => {
          remaining -= 1;
          if (remaining <= 0) resolve();
        };
      }
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  return hits;
}

function setMemoryVector(key: string, vector: number[]): void {
  if (memoryVectorCache.size >= MAX_MEM_CACHE_ENTRIES) {
    const first = memoryVectorCache.keys().next().value;
    if (first) memoryVectorCache.delete(first);
  }
  memoryVectorCache.set(key, vector);
}

async function writeCachedVectors(entries: Array<{ key: string; vector: number[] }>): Promise<void> {
  if (entries.length === 0) return;
  const now = Date.now();
  for (const e of entries) {
    if (e.vector.length > 0) setMemoryVector(e.key, e.vector);
  }

  const db = await openEmbeddingCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(EMBEDDING_CACHE_STORE, 'readwrite');
      const store = tx.objectStore(EMBEDDING_CACHE_STORE);
      for (const e of entries) {
        if (e.vector.length > 0) {
          store.put({ key: e.key, vector: e.vector, updatedAt: now } satisfies CachedVectorEntry);
        }
      }
      const countReq = store.count();
      countReq.onsuccess = () => {
        const excess = countReq.result - MAX_IDB_CACHE_ENTRIES;
        if (excess > 0) {
          const idx = store.index('updatedAt');
          let toDelete = excess;
          const curReq = idx.openCursor();
          curReq.onsuccess = () => {
            const cursor = curReq.result;
            if (cursor && toDelete > 0) {
              cursor.delete();
              toDelete -= 1;
              cursor.continue();
            }
          };
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearPersistentEmbeddingCache(): Promise<void> {
  memoryVectorCache.clear();
  const db = await openEmbeddingCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(EMBEDDING_CACHE_STORE, 'readwrite');
      tx.objectStore(EMBEDDING_CACHE_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ───────────────────── 모바일 온디바이스 EmbeddingGemma 상태 캐시 & 접두사 ─────────────────────

let cachedGemmaStatus: { checkedAt: number; available: boolean; modelName: string } | null = null;
const GEMMA_STATUS_TTL_MS = 30_000;

export function resetEmbeddingRouterProbeCache(): void {
  cachedGemmaStatus = null;
}

export function formatEmbeddingGemmaKoreanText(text: string, role: EmbeddingRole): string {
  const nfc = String(text ?? '').normalize('NFC').trim();
  if (role === 'query') {
    if (/^task:\s*search result\s*\|\s*query:/i.test(nfc)) return nfc;
    return `task: search result | query: ${nfc}`;
  }
  if (/^title:\s*[^|]+\|\s*text:/i.test(nfc)) return nfc;
  return `title: none | text: ${nfc}`;
}

async function probeEmbeddingGemmaReady(env?: EmbeddingRouterEnvSnapshot): Promise<boolean> {
  if (typeof env?.embeddingGemmaAvailable === 'boolean') {
    return env.embeddingGemmaAvailable;
  }
  const nativeAndroid = env?.isNativeAndroid ?? isNativeAndroidApp();
  if (!nativeAndroid) return false;
  if (cachedGemmaStatus && Date.now() - cachedGemmaStatus.checkedAt < GEMMA_STATUS_TTL_MS) {
    return cachedGemmaStatus.available;
  }
  try {
    const st = await KoraOnDevice.getEmbeddingGemmaStatus();
    const available = Boolean(st?.available);
    cachedGemmaStatus = {
      checkedAt: Date.now(),
      available,
      modelName: st?.loadedModel || st?.models?.[0]?.name || 'embeddinggemma',
    };
    return available;
  } catch {
    cachedGemmaStatus = { checkedAt: Date.now(), available: false, modelName: '' };
    return false;
  }
}

export function resolveEffectiveEmbeddingProvider(
  settings?: EngineSettings | null,
  env: EmbeddingRouterEnvSnapshot = {}
): EmbeddingProviderChoice {
  const cfg = getEffectiveEmbeddingRouting(settings);
  if (!cfg.enabled || cfg.provider === 'lexical_only') return 'lexical_only';

  const allowPc = canUsePcEmbeddingServer(settings);
  const nativeAndroid = env.isNativeAndroid ?? isNativeAndroidApp();
  const mlKitOk = Boolean(settings && isMlKitFeatureUsable('embedding', settings));

  if (cfg.provider === 'openai_compatible_embedding') {
    return cfg.customEndpointUrl ? 'openai_compatible_embedding' : 'lexical_only';
  }
  if (cfg.provider === 'pc_bge_m3') {
    if (allowPc) return 'pc_bge_m3';
    if (nativeAndroid && env.embeddingGemmaAvailable !== false) return 'ondevice_embedding_gemma';
    if (cfg.customEndpointUrl) return 'openai_compatible_embedding';
    return mlKitOk ? 'mlkit_embedding' : 'lexical_only';
  }
  if (cfg.provider === 'ondevice_embedding_gemma') {
    if (nativeAndroid && env.embeddingGemmaAvailable !== false) return 'ondevice_embedding_gemma';
    if (cfg.customEndpointUrl) return 'openai_compatible_embedding';
    return mlKitOk ? 'mlkit_embedding' : 'lexical_only';
  }
  if (cfg.provider === 'mlkit_embedding') {
    return mlKitOk ? 'mlkit_embedding' : 'lexical_only';
  }

  // auto_korean_best fallback order (works with AI Core & MLKit completely OFF):
  // 1) PC BGE-M3 (when PC server enabled & not isolated external cloud LLM)
  if (allowPc) return 'pc_bge_m3';
  // 2) On-device EmbeddingGemma
  if (nativeAndroid && env.embeddingGemmaAvailable !== false) return 'ondevice_embedding_gemma';
  // 3) OpenAI-compatible embedding API (when endpoint configured)
  if (cfg.customEndpointUrl) return 'openai_compatible_embedding';
  // 4) ML Kit embedding (only when explicitly enabled)
  if (mlKitOk) return 'mlkit_embedding';
  // 5) Lexical fallback
  return 'lexical_only';
}

/**
 * ML Kit(보조 모델) ON/OFF와 독립된 통합 시맨틱 임베딩 사용 가능 판정.
 */
export function isUnifiedSemanticEmbeddingUsable(
  settings?: EngineSettings | null,
  env: EmbeddingRouterEnvSnapshot = {}
): boolean {
  const provider = resolveEffectiveEmbeddingProvider(settings, env);
  return provider !== 'lexical_only';
}

async function embedViaOpenAiCompatibleEndpoint(
  cfg: EmbeddingRoutingConfig,
  texts: string[],
  signal?: AbortSignal
): Promise<number[][]> {
  const base = (cfg.customEndpointUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('커스텀 임베딩 API 주소가 비어 있습니다.');
  const url = base.endsWith('/embeddings') ? base : `${base}/embeddings`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = sanitizeBearerToken(cfg.customApiKey);
  if (token) headers.Authorization = `Bearer ${token}`;
  const doFetch: typeof fetch = getNativeWebViewFetch() || fetch;
  const res = await doFetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: cfg.customModelName || 'text-embedding-3-small',
      input: texts.length === 1 ? texts[0] : texts,
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`커스텀 임베딩 요청 실패 (${res.status})`);
  }
  const json = (await res.json()) as { data?: Array<{ index?: number; embedding?: number[] }> };
  const sorted = [...(json.data || [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return sorted.map((item) => (Array.isArray(item.embedding) ? item.embedding.map(Number) : []));
}

async function computeVectorsForRoute(
  route: EmbeddingProviderChoice,
  texts: string[],
  role: EmbeddingRole,
  settings?: EngineSettings | null,
  signal?: AbortSignal,
  env?: EmbeddingRouterEnvSnapshot
): Promise<{ vectors: number[][]; provider: EmbeddingProviderChoice } | null> {
  if (route === 'pc_bge_m3' && settings && canUsePcEmbeddingServer(settings)) {
    const cfg = getEffectiveEmbeddingRouting(settings);
    const res = await requestPcEmbeddings(settings, {
      input: texts,
      model: cfg.pcModelId || undefined,
      inputRole: role,
      signal,
    });
    const sorted = [...(res.data || [])].sort((a, b) => a.index - b.index);
    const vectors = sorted.map((d) => (Array.isArray(d.embedding) ? d.embedding : []));
    if (vectors.length === texts.length && vectors.every((v) => v.length > 0)) {
      return { vectors, provider: 'pc_bge_m3' };
    }
    return null;
  }

  if (route === 'ondevice_embedding_gemma') {
    const ready = await probeEmbeddingGemmaReady(env);
    if (!ready) return null;
    const vectors: number[][] = [];
    for (const raw of texts) {
      if (signal?.aborted) break;
      const formatted = formatEmbeddingGemmaKoreanText(raw, role);
      const out = await KoraOnDevice.embedWithEmbeddingGemma({
        text: formatted,
        isQuery: role === 'query',
      });
      if (!out?.ok || !Array.isArray(out.embedding) || out.embedding.length === 0) {
        return null;
      }
      vectors.push(out.embedding);
    }
    return vectors.length === texts.length ? { vectors, provider: 'ondevice_embedding_gemma' } : null;
  }

  if (route === 'openai_compatible_embedding') {
    const cfg = getEffectiveEmbeddingRouting(settings);
    const vectors = await embedViaOpenAiCompatibleEndpoint(cfg, texts, signal);
    return vectors.length === texts.length && vectors.every((v) => v.length > 0)
      ? { vectors, provider: 'openai_compatible_embedding' }
      : null;
  }

  if (route === 'mlkit_embedding' && settings && isMlKitFeatureUsable('embedding', settings)) {
    const vectors: number[][] = [];
    for (const raw of texts) {
      if (signal?.aborted) break;
      const res = await embedWithMlKit({
        text: raw,
        taskType: role === 'query' ? 'retrieval_query' : 'retrieval_document',
        settings,
        isBackground: true,
      });
      if (!Array.isArray(res?.vector) || res.vector.length === 0) return null;
      vectors.push(res.vector);
    }
    return vectors.length === texts.length ? { vectors, provider: 'mlkit_embedding' } : null;
  }

  return null;
}

/**
 * 통합 한국어 배치 임베딩 진입점.
 * - 한글 자모 NFC 정규화
 * - IndexedDB(rona_embedding_cache_v1) + 메모리 2단계 영구 캐시 (히트 시 0ms)
 * - 외부 클라우드 API 활성 시 로컬 PC 서버 호출 완전 차단
 * - PC BGE-M3 실패 시 모바일 EmbeddingGemma -> ML Kit(ON일 때만) -> 어휘 폴백
 */
export async function embedTextsUnified(
  texts: string[],
  opts?: {
    role?: EmbeddingRole;
    settings?: EngineSettings | null;
    signal?: AbortSignal;
    env?: EmbeddingRouterEnvSnapshot;
  }
): Promise<UnifiedEmbedBatchResult> {
  const role: EmbeddingRole = opts?.role === 'query' ? 'query' : 'document';
  const settings = opts?.settings;
  const nfcTexts = (texts || []).map((t) => String(t ?? '').normalize('NFC'));
  if (nfcTexts.length === 0) {
    return { vectors: [], provider: 'lexical_only', cacheHits: 0, computedCount: 0 };
  }

  const primary = resolveEffectiveEmbeddingProvider(settings, opts?.env);
  if (primary === 'lexical_only') {
    return { vectors: [], provider: 'lexical_only', cacheHits: 0, computedCount: 0 };
  }

  const cfg = getEffectiveEmbeddingRouting(settings);
  const candidateRoutes: EmbeddingProviderChoice[] = [primary];
  const nativeAndroid = opts?.env?.isNativeAndroid ?? isNativeAndroidApp();
  const mlKitOk = Boolean(settings && isMlKitFeatureUsable('embedding', settings));
  if (cfg.provider === 'auto_korean_best') {
    if (
      primary === 'pc_bge_m3' &&
      nativeAndroid &&
      opts?.env?.embeddingGemmaAvailable !== false &&
      !candidateRoutes.includes('ondevice_embedding_gemma')
    ) {
      candidateRoutes.push('ondevice_embedding_gemma');
    }
    if (cfg.customEndpointUrl && !candidateRoutes.includes('openai_compatible_embedding')) {
      candidateRoutes.push('openai_compatible_embedding');
    }
    if (mlKitOk && !candidateRoutes.includes('mlkit_embedding')) {
      candidateRoutes.push('mlkit_embedding');
    }
  }

  for (const route of candidateRoutes) {
    const providerTag =
      route === 'pc_bge_m3'
        ? `pc_bge_m3:${cfg.pcModelId || 'default'}`
        : route === 'openai_compatible_embedding'
          ? `oai:${cfg.customModelName || 'default'}`
          : route;
    const keys = nfcTexts.map((t) => makeCacheKey(providerTag, role, t));
    const cachedMap = await readCachedVectors(keys);

    const missIndices: number[] = [];
    const missTexts: string[] = [];
    for (let i = 0; i < nfcTexts.length; i++) {
      if (!cachedMap.has(keys[i])) {
        missIndices.push(i);
        missTexts.push(nfcTexts[i]);
      }
    }

    if (missIndices.length === 0) {
      return {
        vectors: keys.map((k) => cachedMap.get(k) || []),
        provider: route,
        cacheHits: nfcTexts.length,
        computedCount: 0,
      };
    }

    try {
      const computed = await computeVectorsForRoute(
        route,
        missTexts,
        role,
        settings,
        opts?.signal,
        opts?.env
      );
      if (computed && computed.vectors.length === missTexts.length) {
        const toPersist: Array<{ key: string; vector: number[] }> = [];
        for (let m = 0; m < missIndices.length; m++) {
          const origIdx = missIndices[m];
          const vec = computed.vectors[m];
          cachedMap.set(keys[origIdx], vec);
          toPersist.push({ key: keys[origIdx], vector: vec });
        }
        await writeCachedVectors(toPersist);
        return {
          vectors: keys.map((k) => cachedMap.get(k) || []),
          provider: computed.provider,
          cacheHits: nfcTexts.length - missIndices.length,
          computedCount: missIndices.length,
        };
      }
    } catch {
      /* 다음 후보 경로로 폴백 */
    }
  }

  return { vectors: [], provider: 'lexical_only', cacheHits: 0, computedCount: 0 };
}
