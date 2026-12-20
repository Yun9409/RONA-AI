import '../adapters/ronaCoreBootstrap';
import {
  getWebProxyAuthHeaders,
  sanitizeBearerToken,
} from '@rona/core-ai';
import {
  fetchHuggingFaceRepoFiles as baseFetchHuggingFaceRepoFiles,
  searchHuggingFaceModels as baseSearchHuggingFaceModels,
  searchHuggingFaceModelsPage as baseSearchHuggingFaceModelsPage,
  type HuggingFaceRepoFile,
  type HuggingFaceRepoSearchItem as BaseHuggingFaceRepoSearchItem,
  type HuggingFaceSearchFilter as BaseHuggingFaceSearchFilter,
  type HuggingFaceSearchPageResult as BaseHuggingFaceSearchPageResult,
  type HuggingFaceSortOption,
  type ModelHubLaunchContext as BaseModelHubLaunchContext,
} from '@rona/core-image-hub';
import { isNativeAndroidApp } from './nativeBridge';
import {
  hasGgufHint,
  inferVideoTaskBadges,
  isVideoModelRepo,
  RECOMMENDED_VIDEO_MODELS,
  VIDEO_PIPELINE_TAGS,
  type VideoTaskBadge,
} from './videoModelCatalog';

export * from '@rona/core-image-hub';
export * from './videoModelCatalog';

export type HuggingFaceSearchFilter = BaseHuggingFaceSearchFilter | 'video';

export interface ModelHubLaunchContext
  extends Omit<BaseModelHubLaunchContext, 'mode' | 'hfFilter'> {
  mode?: BaseModelHubLaunchContext['mode'] | 'video';
  hfFilter?: HuggingFaceSearchFilter;
}

export interface HuggingFaceRepoSearchItem extends BaseHuggingFaceRepoSearchItem {
  fileCount?: number;
  approxSizeBytes?: number;
  hasGguf?: boolean;
  videoTaskBadges?: VideoTaskBadge[];
}

export interface HuggingFaceSearchPageResult
  extends Omit<BaseHuggingFaceSearchPageResult, 'items'> {
  items: HuggingFaceRepoSearchItem[];
}

const ALLOWED_HF_FILTERS = new Set<HuggingFaceSearchFilter>([
  'all',
  'gguf',
  'litert',
  'sd_dit',
  'video',
  'lora',
  'vae',
  'encoder',
  'onnx_tflite',
]);

export function parseModelHubLaunchParams(
  params: Record<string, unknown>
): ModelHubLaunchContext {
  const tab: ModelHubLaunchContext['tab'] =
    params.tab === 'civitai' || params.tab === 'manage' ? params.tab : 'huggingface';
  const rawMode = params.mode;
  const mode: ModelHubLaunchContext['mode'] =
    rawMode === 'all' ||
    rawMode === 'llm' ||
    rawMode === 'image' ||
    rawMode === 'video' ||
    rawMode === 'lora' ||
    rawMode === 'vae' ||
    rawMode === 'encoder' ||
    rawMode === 'draft'
      ? rawMode
      : 'image';
  const rawFilter = typeof params.hfFilter === 'string' ? params.hfFilter.trim() : '';
  let hfFilter: HuggingFaceSearchFilter | undefined = ALLOWED_HF_FILTERS.has(
    rawFilter as HuggingFaceSearchFilter
  )
    ? (rawFilter as HuggingFaceSearchFilter)
    : undefined;
  if (!hfFilter && mode === 'video') {
    hfFilter = 'video';
  }
  const query = typeof params.query === 'string' ? params.query.trim() : undefined;
  const hfSort: HuggingFaceSortOption | undefined =
    params.hfSort === 'downloads' ||
    params.hfSort === 'likes' ||
    params.hfSort === 'lastModified'
      ? params.hfSort
      : undefined;

  return {
    tab,
    mode,
    ...(hfFilter ? { hfFilter } : {}),
    ...(hfSort ? { hfSort } : {}),
    ...(query !== undefined ? { query } : {}),
  };
}

interface RawHfSibling {
  rfilename?: string;
  size?: number;
  lfs?: { size?: number };
}

interface RawHfModelItem {
  id?: string;
  modelId?: string;
  downloads?: number;
  likes?: number;
  tags?: string[];
  pipeline_tag?: string;
  gated?: boolean | string;
  lastModified?: string;
  siblings?: RawHfSibling[];
}

function extractNextCursorFromLink(linkHeader?: string | null): string | null {
  if (!linkHeader) return null;
  const match = linkHeader.match(/<([^>]+)>\s*;\s*rel=["']?next["']?/i);
  if (!match?.[1]) return null;
  try {
    const parsed = new URL(match[1]);
    return parsed.searchParams.get('cursor') || null;
  } catch {
    return null;
  }
}

function summarizeHfSiblings(siblings?: RawHfSibling[]): {
  fileCount?: number;
  approxSizeBytes?: number;
  hasGgufFile: boolean;
} {
  if (!Array.isArray(siblings) || siblings.length === 0) {
    return { hasGgufFile: false };
  }
  const modelFiles = siblings.filter((s) => {
    const name = (s.rfilename || '').toLowerCase();
    return /\.(gguf|safetensors|sft|ckpt|bin|onnx|tflite|litertlm|task)$/i.test(name);
  });
  const targetFiles = modelFiles.length > 0 ? modelFiles : siblings;
  const hasGgufFile = siblings.some((s) =>
    (s.rfilename || '').toLowerCase().endsWith('.gguf')
  );
  let totalBytes = 0;
  for (const f of targetFiles) {
    const sz = Number(f.size ?? f.lfs?.size ?? 0);
    if (Number.isFinite(sz) && sz > 0) totalBytes += sz;
  }
  return {
    fileCount: modelFiles.length > 0 ? modelFiles.length : siblings.length,
    ...(totalBytes > 0 ? { approxSizeBytes: totalBytes } : {}),
    hasGgufFile,
  };
}

async function fetchHfApiJson(
  targetUrl: string,
  hfToken?: string,
  fetcher?: typeof fetch
): Promise<{ data: unknown; linkHeader?: string | null }> {
  const cleanToken = sanitizeBearerToken(hfToken);
  const useDirect = Boolean(fetcher) || typeof window === 'undefined' || isNativeAndroidApp();
  const activeFetch = fetcher || globalThis.fetch;

  if (useDirect) {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (cleanToken) {
      headers.Authorization = `Bearer ${cleanToken}`;
    }
    const res = await activeFetch(targetUrl, { method: 'GET', headers });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}${errText ? `: ${errText.slice(0, 260)}` : ''}`);
    }
    const data = await res.json();
    return { data, linkHeader: res.headers.get('link') };
  }

  const proxyRes = await activeFetch('/api/image/proxy', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getWebProxyAuthHeaders(),
    },
    body: JSON.stringify({
      targetUrl,
      method: 'GET',
      token: cleanToken,
      extraHeaders: {},
      expectBinary: false,
    }),
  });
  const proxyJson = (await proxyRes.json().catch(() => ({}))) as {
    error?: string;
    data?: unknown;
    linkHeader?: string;
  };
  if (!proxyRes.ok) {
    throw new Error(proxyJson.error || `HTTP ${proxyRes.status}`);
  }
  return {
    data: proxyJson.data,
    linkHeader: typeof proxyJson.linkHeader === 'string' ? proxyJson.linkHeader : null,
  };
}

function buildVideoHfSearchUrl(opts: {
  search?: string;
  pipelineTag?: string;
  sort: HuggingFaceSortOption;
  limit: number;
  cursor?: string | null;
}): string {
  const params = new URLSearchParams({
    sort: opts.sort,
    direction: '-1',
    limit: String(opts.limit),
  });
  if (opts.search) params.set('search', opts.search);
  if (opts.pipelineTag) params.set('pipeline_tag', opts.pipelineTag);
  if (opts.cursor && opts.cursor.trim()) params.set('cursor', opts.cursor.trim());
  for (const field of [
    'downloads',
    'likes',
    'lastModified',
    'pipeline_tag',
    'tags',
    'gated',
    'siblings',
  ]) {
    params.append('expand[]', field);
  }
  return `https://huggingface.co/api/models?${params.toString()}`;
}

function toEnrichedVideoRepoItem(raw: RawHfModelItem): HuggingFaceRepoSearchItem | null {
  const repoId = raw.id || raw.modelId || '';
  if (!repoId) return null;
  const tags = Array.isArray(raw.tags) ? raw.tags : [];
  const sib = summarizeHfSiblings(raw.siblings);
  const hasGguf = sib.hasGgufFile || hasGgufHint({ repoId, tags });
  const videoTaskBadges = inferVideoTaskBadges({
    repoId,
    tags,
    pipelineTag: raw.pipeline_tag,
  });
  return {
    repoId,
    downloads: raw.downloads || 0,
    likes: raw.likes || 0,
    tags,
    pipelineTag: raw.pipeline_tag,
    gated: raw.gated,
    lastModified: (raw.lastModified || '').slice(0, 10),
    ...(sib.fileCount !== undefined ? { fileCount: sib.fileCount } : {}),
    ...(sib.approxSizeBytes !== undefined ? { approxSizeBytes: sib.approxSizeBytes } : {}),
    hasGguf,
    videoTaskBadges,
  };
}

function sortVideoRepos(
  items: HuggingFaceRepoSearchItem[],
  sort: HuggingFaceSortOption
): HuggingFaceRepoSearchItem[] {
  return [...items].sort((a, b) => {
    if (sort === 'likes') return (b.likes || 0) - (a.likes || 0);
    if (sort === 'lastModified') return (b.lastModified || '').localeCompare(a.lastModified || '');
    return (b.downloads || 0) - (a.downloads || 0);
  });
}

function fallbackRecommendedVideoItems(rawQuery: string): HuggingFaceRepoSearchItem[] {
  const q = rawQuery.trim().toLowerCase();
  return RECOMMENDED_VIDEO_MODELS.filter(
    (m) =>
      !q ||
      m.repoId.toLowerCase().includes(q) ||
      m.title.toLowerCase().includes(q) ||
      m.searchQuery.toLowerCase().includes(q)
  ).map((m) => ({
    repoId: m.repoId,
    downloads: 0,
    likes: 0,
    tags: [...m.pipelineTags, ...(m.isGguf ? ['gguf'] : [])],
    pipelineTag: m.pipelineTags[0],
    lastModified: '',
    hasGguf: m.isGguf,
    videoTaskBadges: inferVideoTaskBadges({
      repoId: m.repoId,
      tags: [...m.pipelineTags],
      pipelineTag: m.pipelineTags[0],
    }),
  }));
}

export async function searchHuggingFaceVideoModelsPage(options: {
  query: string;
  hfToken?: string;
  limit?: number;
  sort?: HuggingFaceSortOption;
  cursor?: string | null;
  fetcher?: typeof fetch;
}): Promise<HuggingFaceSearchPageResult> {
  const {
    query,
    hfToken,
    limit = 20,
    sort = 'downloads',
    cursor = null,
    fetcher,
  } = options;
  const rawQuery = query.trim();
  const fetchLimit = Math.min(60, Math.max(limit * 2, 20));

  if (rawQuery) {
    const url = buildVideoHfSearchUrl({
      search: rawQuery,
      sort,
      limit: fetchLimit,
      cursor,
    });
    const res = await fetchHfApiJson(url, hfToken, fetcher);
    const list = Array.isArray(res.data) ? (res.data as RawHfModelItem[]) : [];
    const nextCursor = extractNextCursorFromLink(res.linkHeader);
    const lowerQ = rawQuery.toLowerCase();
    const mapped = list
      .map(toEnrichedVideoRepoItem)
      .filter((item): item is HuggingFaceRepoSearchItem => {
        if (!item) return false;
        if (item.repoId.toLowerCase().includes(lowerQ)) return true;
        if (isVideoModelRepo(item)) return true;
        return (item.pipelineTag || '').toLowerCase() !== 'text-generation';
      })
      .slice(0, limit);

    return {
      items: mapped,
      nextCursor,
      hasMore: Boolean(nextCursor) || list.length >= fetchLimit,
    };
  }

  // Empty query in Video category: aggregate text-to-video, image-to-video, video-to-video + Wan2.2 GGUF + Neodragon
  const perCallLimit = Math.min(30, Math.max(limit, 12));
  const urls = [
    ...VIDEO_PIPELINE_TAGS.map((tag) =>
      buildVideoHfSearchUrl({ pipelineTag: tag, sort, limit: perCallLimit })
    ),
    buildVideoHfSearchUrl({ search: 'Wan2.2 GGUF', sort, limit: perCallLimit }),
    buildVideoHfSearchUrl({ search: 'Neo_Dragon', sort, limit: 8 }),
  ];

  const settled = await Promise.allSettled(
    urls.map((u) => fetchHfApiJson(u, hfToken, fetcher))
  );
  const byRepo = new Map<string, HuggingFaceRepoSearchItem>();
  let anySucceeded = false;

  for (const outcome of settled) {
    if (outcome.status !== 'fulfilled') continue;
    anySucceeded = true;
    const list = Array.isArray(outcome.value.data)
      ? (outcome.value.data as RawHfModelItem[])
      : [];
    for (const raw of list) {
      const item = toEnrichedVideoRepoItem(raw);
      if (!item || !isVideoModelRepo(item)) continue;
      if (!byRepo.has(item.repoId)) {
        byRepo.set(item.repoId, item);
      }
    }
  }

  if (!anySucceeded) {
    const firstRejection = settled.find(
      (s): s is PromiseRejectedResult => s.status === 'rejected'
    );
    if (firstRejection) {
      throw firstRejection.reason;
    }
  }

  const merged = sortVideoRepos(Array.from(byRepo.values()), sort).slice(0, limit);
  const items = merged.length > 0 ? merged : fallbackRecommendedVideoItems(rawQuery);

  return {
    items,
    nextCursor: null,
    hasMore: byRepo.size > limit,
  };
}

export async function searchHuggingFaceModelsPage(options: {
  query: string;
  hfToken?: string;
  limit?: number;
  filter?: HuggingFaceSearchFilter;
  sort?: HuggingFaceSortOption;
  cursor?: string | null;
}): Promise<HuggingFaceSearchPageResult> {
  if (options.filter === 'video') {
    return searchHuggingFaceVideoModelsPage(options);
  }
  const page = await baseSearchHuggingFaceModelsPage({
    ...options,
    filter: options.filter as BaseHuggingFaceSearchFilter | undefined,
  });
  return {
    ...page,
    items: page.items.map((item) => ({
      ...item,
      hasGguf: hasGgufHint(item),
      videoTaskBadges: inferVideoTaskBadges(item),
    })),
  };
}

export async function searchHuggingFaceModels(
  query: string,
  hfToken?: string,
  limit = 20,
  filter: HuggingFaceSearchFilter = 'all',
  sort: HuggingFaceSortOption = 'downloads'
): Promise<HuggingFaceRepoSearchItem[]> {
  if (filter === 'video') {
    const page = await searchHuggingFaceVideoModelsPage({
      query,
      hfToken,
      limit,
      sort,
    });
    return page.items;
  }
  return baseSearchHuggingFaceModels(query, hfToken, limit, filter, sort);
}

export interface NeodragonAssetClassification {
  isCoreVideo: boolean;
  isSsd1bFirstFrame: boolean;
  sdCategory: 'checkpoints' | 'vae' | 'encoders';
  targetRole: 'sd_dit' | 'sd_vae' | 'sd_encoder';
  roleBadge: string;
}

export function isNeodragonLiteRtRepo(repoId: string): boolean {
  const low = (repoId || '').trim().toLowerCase();
  return low === 'litert-community/neo_dragon' || /neo[-_]?dragon/i.test(low);
}

export function classifyNeodragonFile(path: string): NeodragonAssetClassification | null {
  const base = (path.split('/').pop() || path).toLowerCase();
  if (/^dit_stage[0-2].*\.tflite$/i.test(base)) {
    return {
      isCoreVideo: true,
      isSsd1bFirstFrame: false,
      sdCategory: 'checkpoints',
      targetRole: 'sd_dit',
      roleBadge: 'Neodragon DiT',
    };
  }
  if (/^causal_video_vae_(encoder|decoder).*\.tflite$/i.test(base)) {
    return {
      isCoreVideo: true,
      isSsd1bFirstFrame: false,
      sdCategory: 'vae',
      targetRole: 'sd_vae',
      roleBadge: 'Neodragon VAE',
    };
  }
  if (/^(dt5_text_encoder|context_adapter|clip_l_text_encoder|clip_g_text_encoder).*\.tflite$/i.test(base)) {
    return {
      isCoreVideo: true,
      isSsd1bFirstFrame: false,
      sdCategory: 'encoders',
      targetRole: 'sd_encoder',
      roleBadge: 'Neodragon 인코더',
    };
  }
  if (base === 'clip_vocab.json' || base === 'clip_merges.txt' || base === 't5_spiece.model') {
    return {
      isCoreVideo: true,
      isSsd1bFirstFrame: false,
      sdCategory: 'encoders',
      targetRole: 'sd_encoder',
      roleBadge: 'Neodragon 토크나이저',
    };
  }
  if (/^ssd_1b_unet.*\.tflite$/i.test(base)) {
    return {
      isCoreVideo: false,
      isSsd1bFirstFrame: true,
      sdCategory: 'checkpoints',
      targetRole: 'sd_dit',
      roleBadge: 'T2V 첫 프레임 UNet',
    };
  }
  if (/^ssd_1b_vae_decoder.*\.tflite$/i.test(base)) {
    return {
      isCoreVideo: false,
      isSsd1bFirstFrame: true,
      sdCategory: 'vae',
      targetRole: 'sd_vae',
      roleBadge: 'T2V 첫 프레임 VAE',
    };
  }
  if (/^ssd_1b_clip_[lg].*\.tflite$/i.test(base)) {
    return {
      isCoreVideo: false,
      isSsd1bFirstFrame: true,
      sdCategory: 'encoders',
      targetRole: 'sd_encoder',
      roleBadge: 'T2V 첫 프레임 CLIP',
    };
  }
  return null;
}

async function fetchNeodragonLiteRtRepoFiles(
  repoId: string,
  hfToken?: string,
  fetcher?: typeof fetch
): Promise<HuggingFaceRepoFile[]> {
  const treeUrl = `https://huggingface.co/api/models/${encodeURIComponent(repoId).replace(/%2F/gi, '/')}/tree/main`;
  const res = await fetchHfApiJson(treeUrl, hfToken, fetcher);
  const rawList = Array.isArray(res.data)
    ? (res.data as Array<{ type?: string; path?: string; size?: number; lfs?: { size?: number } }>)
    : [];
  const mapped: HuggingFaceRepoFile[] = [];
  for (const entry of rawList) {
    if (entry.type !== 'file' || !entry.path) continue;
    const cls = classifyNeodragonFile(entry.path);
    if (!cls) continue;
    const size = Number(entry.lfs?.size ?? entry.size ?? 0);
    mapped.push({
      path: entry.path,
      size: Number.isFinite(size) ? size : 0,
      downloadUrl: `https://huggingface.co/${repoId}/resolve/main/${entry.path}`,
      targetRole: cls.targetRole,
      targetVault: 'sd_vault',
      sdCategory: cls.sdCategory,
      roleBadge: cls.roleBadge,
    });
  }
  // Order core video files first, then optional T2V SSD1B first-frame files
  mapped.sort((a, b) => {
    const ca = classifyNeodragonFile(a.path);
    const cb = classifyNeodragonFile(b.path);
    const rankA = ca?.isCoreVideo ? 0 : 1;
    const rankB = cb?.isCoreVideo ? 0 : 1;
    if (rankA !== rankB) return rankA - rankB;
    return a.path.localeCompare(b.path);
  });
  return mapped;
}

export async function fetchHuggingFaceRepoFiles(
  repoId: string,
  hfToken?: string,
  filter: HuggingFaceSearchFilter = 'all',
  hintTags: string[] = [],
  fetcher?: typeof fetch
): Promise<HuggingFaceRepoFile[]> {
  if (isNeodragonLiteRtRepo(repoId)) {
    const neoFiles = await fetchNeodragonLiteRtRepoFiles(repoId, hfToken, fetcher).catch(() => []);
    if (neoFiles.length > 0) {
      return neoFiles;
    }
  }
  if (filter !== 'video') {
    return baseFetchHuggingFaceRepoFiles(repoId, hfToken, filter, hintTags);
  }
  const mergedHintTags = Array.from(new Set([...hintTags, 'text-to-video', 'video']));
  const files = await baseFetchHuggingFaceRepoFiles(
    repoId,
    hfToken,
    'sd_dit',
    mergedHintTags
  );
  return files.map((f) => {
    const lower = f.path.toLowerCase();
    if (f.targetRole === 'sd_dit' || f.targetRole === 'sd_checkpoint') {
      return {
        ...f,
        roleBadge: lower.endsWith('.gguf') ? '영상 GGUF' : '영상 모델',
      };
    }
    return f;
  });
}
