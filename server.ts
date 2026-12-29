import express from 'express';
import { createServer as createViteServer } from 'vite';
import dns from 'node:dns/promises';
import net from 'node:net';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

app.use(express.json({ limit: '25mb' }));

function requireServerTokenIfConfigured(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const expected = (process.env.KORA_SERVER_TOKEN || '').trim();
  if (!expected) {
    return next();
  }
  const hdrToken =
    typeof req.headers['x-kora-token'] === 'string'
      ? req.headers['x-kora-token'].trim()
      : '';
  const authHeader =
    typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  if (hdrToken === expected || bearer === expected) {
    return next();
  }
  return res.status(401).json({ error: '서버 인증 토큰이 필요합니다.' });
}

app.use('/api/llm', requireServerTokenIfConfigured);
app.use('/api/image', requireServerTokenIfConfigured);
app.use('/api/chat', requireServerTokenIfConfigured);
app.use('/api/prompt', requireServerTokenIfConfigured);
app.use('/api/ota-module-zip', requireServerTokenIfConfigured);

const aiRouteHits = new Map<string, { count: number; resetAt: number }>();

function rateLimitBuiltInAi(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const key = req.ip || 'local';
  const now = Date.now();
  const windowMs = 60_000;
  const maxReqs = 30;
  if (aiRouteHits.size >= 128) {
    for (const [k, v] of aiRouteHits.entries()) {
      if (now >= v.resetAt) {
        aiRouteHits.delete(k);
      }
    }
    if (aiRouteHits.size >= 512) {
      const oldestKey = aiRouteHits.keys().next().value;
      if (oldestKey !== undefined) {
        aiRouteHits.delete(oldestKey);
      }
    }
  }
  const entry = aiRouteHits.get(key);
  if (!entry || now >= entry.resetAt) {
    aiRouteHits.set(key, { count: 1, resetAt: now + windowMs });
    return next();
  }
  if (entry.count >= maxReqs) {
    return res.status(429).json({
      error: '요청 횟수 제한을 초과했습니다. 잠시 후 다시 시도해 주세요.',
    });
  }
  entry.count += 1;
  return next();
}

app.use('/api/chat', rateLimitBuiltInAi);
app.use('/api/prompt', rateLimitBuiltInAi);

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    freeChatAvailable: Boolean(
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    ),
  });
});

// Trusted GitHub Release OTA module .zip proxy for Web/Desktop runtime (prevents 302 CORS blocks)
app.get('/api/ota-module-zip', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const isTrustedGithubOta = (u: string): boolean => {
    try {
      const parsed = new URL(u);
      if (parsed.protocol !== 'https:') return false;
      const h = parsed.hostname.toLowerCase();
      return (
        h === 'github.com' ||
        h === 'api.github.com' ||
        h === 'raw.githubusercontent.com' ||
        h === 'objects.githubusercontent.com' ||
        h === 'release-assets.githubusercontent.com' ||
        h.endsWith('.githubusercontent.com')
      );
    } catch {
      return false;
    }
  };
  if (!isTrustedGithubOta(rawUrl)) {
    return res.status(400).json({ error: '신뢰된 GitHub HTTPS 릴리스 URL만 허용됩니다.' });
  }
  try {
    let currentUrl = rawUrl;
    let upstream: Response | null = null;
    for (let hop = 0; hop < 5; hop++) {
      const r = await fetch(currentUrl, {
        redirect: 'manual',
        headers: { 'User-Agent': 'RONA-Module-OTA/1.0' },
      });
      if (r.status >= 300 && r.status < 400) {
        const loc = r.headers.get('location') || '';
        const nextUrl = new URL(loc, currentUrl).toString();
        if (!isTrustedGithubOta(nextUrl)) {
          return res.status(403).json({ error: '허용되지 않은 리다이렉트 호스트입니다.' });
        }
        currentUrl = nextUrl;
        continue;
      }
      upstream = r;
      break;
    }
    if (!upstream || !upstream.ok) {
      return res.status(upstream?.status || 502).json({ error: '원격 모듈 ZIP 다운로드 실패' });
    }
    const maxZipBytes = 128 * 1024 * 1024;
    const contentLen = Number(upstream.headers.get('content-length') || '0');
    if (Number.isFinite(contentLen) && contentLen > maxZipBytes) {
      try {
        await upstream.body?.cancel();
      } catch {
        /* ignore */
      }
      return res.status(413).json({ error: '모듈 ZIP 크기가 허용 상한(128MB)을 초과했습니다.' });
    }
    let buf: Buffer;
    if (upstream.body) {
      const reader = upstream.body.getReader();
      const chunks: Buffer[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          total += value.byteLength;
          if (total > maxZipBytes) {
            try {
              await reader.cancel();
            } catch {
              /* ignore */
            }
            return res.status(413).json({ error: '모듈 ZIP 크기가 허용 상한(128MB)을 초과했습니다.' });
          }
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          /* ignore */
        }
      }
      buf = Buffer.concat(chunks, total);
    } else {
      buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.byteLength > maxZipBytes) {
        return res.status(413).json({ error: '모듈 ZIP 크기가 허용 상한(128MB)을 초과했습니다.' });
      }
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(buf);
  } catch (err) {
    return res.status(502).json({
      error: err instanceof Error ? err.message : 'OTA 모듈 프록시 오류',
    });
  }
});

// Live HuggingFace LLM Model Hub search proxy (LLM-only: .gguf / .litertlm / .task)
app.get('/api/hub/huggingface', async (req, res) => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const format = typeof req.query.format === 'string' ? req.query.format.trim() : '';
    const mirror = typeof req.query.mirror === 'string' ? req.query.mirror : 'huggingface';
    const limit = Math.min(Math.max(Number(req.query.limit) || 18, 1), 30);

    const allowedFormat =
      format && /^(gguf|litert|litertlm|task)$/i.test(format) ? format : '';
    const searchTerms = [query, allowedFormat]
      .filter(Boolean)
      .join(' ')
      .trim() || 'gguf';

    const params = new URLSearchParams({
      pipeline_tag: 'text-generation',
      sort: 'downloads',
      direction: '-1',
      limit: String(Math.min(40, limit * 2)),
      full: 'true',
      search: searchTerms,
    });

    const headerToken =
      typeof req.headers['x-hub-token'] === 'string' ? req.headers['x-hub-token'].trim() : '';
    const isMirror = mirror === 'hf-mirror';
    const hfToken = isMirror ? headerToken : headerToken || process.env.HF_TOKEN || '';

    const upstreamBase =
      isMirror ? 'https://hf-mirror.com' : 'https://huggingface.co';
    const hfHeaders: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'KoraStudio-ModelHub/1.0',
    };
    if (hfToken && !isMirror) {
      hfHeaders.Authorization = `Bearer ${hfToken}`;
    }
    const response = await fetch(
      `${upstreamBase}/api/models?${params.toString()}`,
      {
        headers: hfHeaders,
        signal: AbortSignal.timeout(12000),
      }
    );

    if (!response.ok) {
      return res.status(response.status).json({
        error: `HuggingFace API 오류 (${response.status})`,
      });
    }

    const rawModels = (await response.json()) as Array<{
      id?: string;
      modelId?: string;
      author?: string;
      downloads?: number;
      likes?: number;
      tags?: string[];
      pipeline_tag?: string;
      lastModified?: string;
      siblings?: Array<{ rfilename?: string; size?: number }>;
    }>;

    const isDiffusionText = (text: string) =>
      /(stable[-_ ]?diffusion|diffusers|text-to-image|text-to-video|moss[-_ ]?image|z[-_ ]?image|qwen[-_ ]?image|flux|sdxl|sd3|illustrious|noobai|pony|chroma|controlnet|wan2|t5xxl|clip_l|clip_g)/i.test(
        text
      );

    const items = rawModels
      .filter((m) => {
        const repoId = m.id || m.modelId || '';
        const tags = (m.tags || []).join(' ');
        return Boolean(repoId) && !isDiffusionText(`${repoId} ${tags}`);
      })
      .map((m) => {
        const repoId = m.id || m.modelId || '';
        const files = (m.siblings || [])
          .filter((f) => {
            const name = (f.rfilename || '').toLowerCase();
            return (
              (name.endsWith('.gguf') ||
                name.endsWith('.litertlm') ||
                name.endsWith('.task')) &&
              !isDiffusionText(name)
            );
          })
          .slice(0, 8)
          .map((f) => ({
            filename: f.rfilename || '',
            sizeBytes: typeof f.size === 'number' ? f.size : null,
            downloadUrl: `${upstreamBase}/${repoId}/resolve/main/${encodeURIComponent(
              f.rfilename || ''
            ).replace(/%2F/g, '/')}`,
          }));

        const tags = m.tags || [];
        const lowerRepo = `${repoId} ${tags.join(' ')}`.toLowerCase();
        const detectedFormat: 'gguf' | 'litert' =
          lowerRepo.includes('litert') ||
          files.some((f) => /\.(litertlm|task)$/i.test(f.filename))
            ? 'litert'
            : 'gguf';

        return {
          id: repoId,
          source: 'huggingface' as const,
          name: repoId.split('/').pop() || repoId,
          author: m.author || repoId.split('/')[0] || 'unknown',
          downloads: m.downloads ?? 0,
          likes: m.likes ?? 0,
          pipelineTag: m.pipeline_tag || 'text-generation',
          detectedFormat,
          tags: tags.slice(0, 6),
          updatedAt: m.lastModified || null,
          repoUrl: `${upstreamBase}/${repoId}`,
          files,
        };
      })
      .slice(0, limit);

    res.json({ items, mirror: upstreamBase });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'HuggingFace LLM 검색에 실패했습니다.';
    res.status(502).json({ error: message });
  }
});

// CivitAI image model search removed — on-device hub is strictly LLM-only
app.get('/api/hub/civitai', (_req, res) => {
  res.status(410).json({
    error: '로컬 모델 검색은 언어 모델(LLM) 전용입니다. 이미지 모델은 SD 스튜디오 또는 ComfyUI/Forge에서 관리해 주세요.',
    items: [],
  });
});

// Optional built-in free-tier Gemini chat route (gemini-4-hydrogen only, server-side)
app.post('/api/chat/gemini', async (req, res) => {
  try {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error:
          '내장 무료 채팅 백엔드가 구성되지 않았습니다. 설정에서 로컬 llama.cpp / Ollama 엔드포인트를 연결해 주세요.',
      });
    }

    const { systemInstruction, messages, jsonMode } = req.body as {
      systemInstruction?: unknown;
      messages?: unknown;
      jsonMode?: unknown;
    };

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: '전송할 메시지가 비어 있습니다.' });
    }
    if (systemInstruction !== undefined && typeof systemInstruction !== 'string') {
      return res.status(400).json({ error: 'systemInstruction 형식이 올바르지 않습니다.' });
    }

    const contents: Array<{ role: 'model' | 'user'; parts: Array<{ text: string }> }> = [];
    for (const rawMsg of messages) {
      if (!rawMsg || typeof rawMsg !== 'object') continue;
      const m = rawMsg as { role?: unknown; content?: unknown };
      if (typeof m.content !== 'string') {
        return res.status(400).json({ error: '메시지 content는 문자열이어야 합니다.' });
      }
      if (m.role !== 'system' && m.content.trim().length > 0) {
        contents.push({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        });
      }
    }
    if (contents.length === 0) {
      return res.status(400).json({ error: '전송할 유효한 메시지 내용이 비어 있습니다.' });
    }

    const config: Record<string, unknown> = {};
    if (systemInstruction) config.systemInstruction = systemInstruction;
    if (jsonMode === true) config.responseMimeType = 'application/json';

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: Object.keys(config).length > 0 ? config : undefined,
    });

    res.json({
      text: response.text ?? '',
      model: 'gemini-4-hydrogen',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '응답 생성 중 오류가 발생했습니다.';
    res.status(500).json({ error: message });
  }
});

// Optional prompt enhancement / Korean -> Danbooru tag translation using free-tier gemini-4-hydrogen
app.post('/api/prompt/enhance', async (req, res) => {
  try {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: '프롬프트 자동 보정을 위해 로컬 LLM 엔드포인트 또는 내장 무료 엔진이 필요합니다.',
      });
    }
    const { prompt, style } = req.body as { prompt?: unknown; style?: unknown };
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ error: '프롬프트를 입력해 주세요.' });
    }
    if (prompt.length > 8000) {
      return res.status(400).json({ error: '프롬프트 길이가 허용 상한(8000자)을 초과했습니다.' });
    }
    if (style !== undefined && typeof style !== 'string') {
      return res.status(400).json({ error: 'style 파라미터 형식이 올바르지 않습니다.' });
    }

    const modeHint =
      style === 'danbooru'
        ? 'Convert the user prompt into clean comma-separated Danbooru / SDXL / MOSS English tags. Return ONLY the tag list without explanation.'
        : 'Expand and refine the user prompt into a vivid English diffusion prompt suitable for Flux, Krea, MOSS, or Wan 2.2. Return ONLY the refined English prompt without explanation.';

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction: modeHint,
      },
    });

    res.json({ enhanced: (response.text ?? '').trim() });
  } catch (err) {
    const message = err instanceof Error ? err.message : '프롬프트 변환 오류';
    res.status(500).json({ error: message });
  }
});

function isBlockedIpAddress(rawIp: string): boolean {
  const clean = rawIp.trim().toLowerCase().split('%')[0];
  const ipVer = net.isIP(clean);
  if (ipVer === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b, c] = parts;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (ipVer === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true;
    if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true;
    }
    if (clean.startsWith('ff')) return true;
    if (clean.startsWith('::ffff:')) {
      return isBlockedIpAddress(clean.slice('::ffff:'.length));
    }
    return false;
  }
  return true;
}

function isAllowedOpenRouterHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase().replace(/\.+$/, '');
  return clean === 'openrouter.ai' || clean.endsWith('.openrouter.ai');
}

// Strict URL validation for remote HTTPS OpenAI-compatible API proxy (blocks loopback, private & metadata ranges)
function validatePublicHttpsUrl(rawUrl: string): URL {
  let candidate = (rawUrl || '').trim();
  if (candidate && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('올바른 엔드포인트 주소를 입력해 주세요.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('원격 프록시는 HTTPS 주소만 허용됩니다. 로컬 주소는 기기에서 직접 연결됩니다.');
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host.startsWith('[') ||
    host.includes(':')
  ) {
    throw new Error('허용되지 않는 호스트 주소입니다.');
  }
  if (net.isIP(host) !== 0 && isBlockedIpAddress(host)) {
    throw new Error('내부/사설 IP 주소는 원격 프록시로 호출할 수 없습니다.');
  }
  return parsed;
}

async function validatePublicHttpsUrlWithDns(rawUrl: string): Promise<URL> {
  const parsed = validatePublicHttpsUrl(rawUrl);
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (net.isIP(host) !== 0) {
    if (isBlockedIpAddress(host)) {
      throw new Error('내부/사설 IP 주소는 원격 프록시로 호출할 수 없습니다.');
    }
    return parsed;
  }
  let resolved: Array<{ address: string }>;
  try {
    resolved = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error('원격 호스트의 DNS 주소를 확인할 수 없습니다.');
  }
  if (!resolved || resolved.length === 0) {
    throw new Error('원격 호스트의 DNS 주소를 확인할 수 없습니다.');
  }
  for (const entry of resolved) {
    if (isBlockedIpAddress(entry.address)) {
      throw new Error('내부/사설 IP 주소로 해석되는 호스트는 호출할 수 없습니다.');
    }
  }
  return parsed;
}

function sanitizeSafeExtraHeaders(raw?: Record<string, unknown>): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const blocked = new Set(['host', 'content-length', 'connection', 'transfer-encoding']);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const cleanK = k.trim();
    if (!cleanK || blocked.has(cleanK.toLowerCase())) continue;
    if (typeof v === 'string' && !/[\r\n]/.test(v)) {
      out[cleanK] = v;
    }
  }
  return out;
}

function buildRemoteHeaders(
  parsedUrl: URL,
  token?: string,
  extraHeaders?: Record<string, unknown>
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': 'KoraStudio/1.0',
  };
  const isOpenRouter = isAllowedOpenRouterHost(parsedUrl.hostname);
  const resolvedToken =
    token?.trim() || (isOpenRouter ? process.env.OPENROUTER_API_KEY || '' : '');
  if (resolvedToken) {
    headers.Authorization = `Bearer ${resolvedToken}`;
  }
  if (isOpenRouter) {
    headers['HTTP-Referer'] = process.env.APP_URL || 'https://kora-studio.local';
    headers['X-Title'] = 'Kora Studio';
  }
  Object.assign(headers, sanitizeSafeExtraHeaders(extraHeaders));
  return headers;
}

function stripSensitiveHeadersForCrossOrigin(headers?: HeadersInit): HeadersInit | undefined {
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) {
    return headers;
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers as Record<string, string>)) {
    const lower = k.toLowerCase();
    if (
      lower === 'authorization' ||
      lower === 'cookie' ||
      lower === 'x-api-key' ||
      lower === 'x-goog-api-key'
    ) {
      continue;
    }
    out[k] = v;
  }
  return out;
}

async function fetchValidatedHttpsWithRedirects(
  initialUrl: URL,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  let currentUrl = await validatePublicHttpsUrlWithDns(initialUrl.toString());
  let currentInit = init;
  for (let hop = 0; hop < 4; hop++) {
    const response = await fetch(currentUrl.toString(), {
      ...currentInit,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => undefined);
      if (!location) {
        throw new Error(`리다이렉트 위치가 비어 있습니다 (HTTP ${response.status}).`);
      }
      const nextRaw = new URL(location, currentUrl).toString();
      const nextUrl = await validatePublicHttpsUrlWithDns(nextRaw);
      const prevMethod = (currentInit.method || 'GET').toUpperCase();
      const shouldSwitchToGet =
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) && prevMethod === 'POST');
      let nextHeaders = currentInit.headers;
      if (nextUrl.origin !== currentUrl.origin) {
        nextHeaders = stripSensitiveHeadersForCrossOrigin(nextHeaders);
      }
      if (shouldSwitchToGet) {
        const cleanHeaders: Record<string, string> = {};
        if (nextHeaders && !Array.isArray(nextHeaders) && !(nextHeaders instanceof Headers)) {
          for (const [hk, hv] of Object.entries(nextHeaders)) {
            const lowerHk = hk.toLowerCase();
            if (lowerHk !== 'content-type' && lowerHk !== 'content-length') {
              cleanHeaders[hk] = String(hv);
            }
          }
        }
        const { body: _droppedBody, ...restInit } = currentInit;
        void _droppedBody;
        currentInit = {
          ...restInit,
          method: 'GET',
          headers: cleanHeaders,
        };
      } else if (nextUrl.origin !== currentUrl.origin) {
        currentInit = {
          ...currentInit,
          headers: nextHeaders,
        };
      }
      currentUrl = nextUrl;
      continue;
    }
    return response;
  }
  throw new Error('원격 API 리다이렉트 횟수가 초과되었습니다.');
}

// Remote OpenAI-compatible / OpenRouter model list fetcher
app.post('/api/llm/models', async (req, res) => {
  try {
    const { modelsUrl, token, extraHeaders } = req.body as {
      modelsUrl?: string;
      token?: string;
      extraHeaders?: Record<string, unknown>;
    };
    if (!modelsUrl || typeof modelsUrl !== 'string') {
      return res.status(400).json({ error: '모델 목록 조회 URL이 필요합니다.' });
    }
    const parsed = validatePublicHttpsUrl(modelsUrl);
    const response = await fetchValidatedHttpsWithRedirects(
      parsed,
      {
        method: 'GET',
        headers: buildRemoteHeaders(parsed, token, extraHeaders),
      },
      15000
    );
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return res.status(response.status).json({
        error: `원격 API 오류 (${response.status}): ${errText.slice(0, 180)}`,
      });
    }
    const data = (await response.json()) as {
      data?: Array<{
        id?: string;
        name?: string;
        architecture?: { output_modalities?: string[] };
      }>;
      models?: Array<string | { id?: string; name?: string }>;
    };
    const rawList = Array.isArray(data.data)
      ? data.data
      : Array.isArray(data.models)
        ? data.models.map((m) => (typeof m === 'string' ? { id: m } : m))
        : [];
    const models = rawList.map((m) => m.id || m.name || '').filter(Boolean);
    res.json({ models, rawData: rawList });
  } catch (err) {
    const message = err instanceof Error ? err.message : '원격 모델 목록 조회에 실패했습니다.';
    res.status(502).json({ error: message });
  }
});

// Remote OpenAI-compatible / OpenRouter chat completions proxy
app.post('/api/llm/chat', async (req, res) => {
  try {
    const { completionsUrl, token, extraHeaders, payload } = req.body as {
      completionsUrl?: string;
      token?: string;
      extraHeaders?: Record<string, unknown>;
      payload?: Record<string, unknown>;
    };
    if (!completionsUrl || typeof completionsUrl !== 'string' || !payload) {
      return res.status(400).json({ error: '엔드포인트 URL과 요청 본문이 필요합니다.' });
    }
    const parsed = validatePublicHttpsUrl(completionsUrl);
    const response = await fetchValidatedHttpsWithRedirects(
      parsed,
      {
        method: 'POST',
        headers: buildRemoteHeaders(parsed, token, extraHeaders),
        body: JSON.stringify(payload),
      },
      180000
    );
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return res.status(response.status).json({
        error: `원격 채팅 API 오류 (${response.status}): ${errText.slice(0, 220)}`,
      });
    }
    const data = (await response.json()) as {
      model?: string;
      choices?: Array<{
        message?: { content?: string; reasoning_content?: string; reasoning?: string };
        text?: string;
      }>;
    };
    const msg = data.choices?.[0]?.message;
    const reasoning = (msg?.reasoning_content || msg?.reasoning || '').trim();
    res.json({
      text: msg?.content ?? data.choices?.[0]?.text ?? '',
      reasoning,
      model: data.model || String(payload.model || 'remote-llm'),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '원격 채팅 호출 중 오류가 발생했습니다.';
    res.status(502).json({ error: message });
  }
});

const MAX_IMAGE_PROXY_BYTES = 50 * 1024 * 1024;
const MAX_IMAGE_PROXY_TEXT_BYTES = 10 * 1024 * 1024;

async function readResponseBytesBounded(response: globalThis.Response, maxBytes: number): Promise<Buffer> {
  const clHeader = response.headers.get('content-length');
  if (clHeader) {
    const clNum = Number(clHeader);
    if (Number.isFinite(clNum) && clNum > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`응답 크기가 제한(${Math.round(maxBytes / (1024 * 1024))}MB)을 초과했습니다.`);
    }
  }
  const body = response.body;
  if (!body) {
    return Buffer.alloc(0);
  }
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error(`응답 크기가 제한(${Math.round(maxBytes / (1024 * 1024))}MB)을 초과했습니다.`);
        }
        chunks.push(Buffer.from(value));
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

// Remote HTTPS Image Generation Proxy (supports OpenRouter, NovelAI V5/V4.5 binary ZIP, OpenAI Images, Gemini REST, Custom HTTPS APIs)
app.post('/api/image/proxy', async (req, res) => {
  try {
    const {
      targetUrl,
      method = 'POST',
      token,
      extraHeaders,
      payload,
      expectBinary,
    } = req.body as {
      targetUrl?: string;
      method?: 'GET' | 'POST';
      token?: string;
      extraHeaders?: Record<string, unknown>;
      payload?: Record<string, unknown>;
      expectBinary?: boolean;
    };
    if (!targetUrl || typeof targetUrl !== 'string') {
      return res.status(400).json({ error: '이미지 API 엔드포인트 URL이 필요합니다.' });
    }
    const parsed = validatePublicHttpsUrl(targetUrl);
    const headers = buildRemoteHeaders(parsed, token, extraHeaders);
    if (expectBinary) {
      headers.Accept = '*/*';
    }
    const upperMethod = method === 'GET' ? 'GET' : 'POST';
    const response = await fetchValidatedHttpsWithRedirects(
      parsed,
      {
        method: upperMethod,
        headers,
        body: upperMethod === 'POST' && payload ? JSON.stringify(payload) : undefined,
      },
      300_000
    );
    if (!response.ok) {
      const errBuf = await readResponseBytesBounded(response, 64 * 1024).catch(() => Buffer.alloc(0));
      const errText = errBuf.toString('utf8');
      return res.status(response.status).json({
        error: `이미지 API 오류 (HTTP ${response.status}): ${errText.slice(0, 240)}`,
      });
    }
    const contentType = response.headers.get('content-type') || '';
    if (
      expectBinary ||
      contentType.includes('zip') ||
      contentType.includes('octet-stream') ||
      contentType.startsWith('image/')
    ) {
      const rawBuf = await readResponseBytesBounded(response, MAX_IMAGE_PROXY_BYTES);
      const base64 = rawBuf.toString('base64');
      return res.json({
        isBinary: true,
        contentType,
        base64,
      });
    }
    const textBuf = await readResponseBytesBounded(response, MAX_IMAGE_PROXY_TEXT_BYTES);
    const rawText = textBuf.toString('utf8');
    let parsedData: unknown = rawText;
    try {
      parsedData = rawText ? JSON.parse(rawText) : {};
    } catch {
      parsedData = rawText;
    }
    const linkHeader = response.headers.get('link') || undefined;
    res.json({
      isBinary: false,
      contentType,
      data: parsedData,
      ...(linkHeader ? { linkHeader } : {}),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : '원격 이미지 API 호출 중 오류가 발생했습니다.';
    const status = message.includes('제한') ? 413 : 502;
    res.status(status).json({ error: message });
  }
});

// Direct Android APK status & download route (served from /releases/KoraStudio-debug.apk outside dist/public)
const APK_RELEASE_PATH = path.resolve(__dirname, 'releases', 'KoraStudio-debug.apk');

app.get('/api/apk/status', (_req, res) => {
  try {
    if (!fs.existsSync(APK_RELEASE_PATH)) {
      return res.json({ available: false, sizeBytes: 0, updatedAt: null });
    }
    const stat = fs.statSync(APK_RELEASE_PATH);
    res.json({
      available: true,
      filename: 'KoraStudio.apk',
      sizeBytes: stat.size,
      updatedAt: stat.mtime.toISOString(),
    });
  } catch {
    res.json({ available: false, sizeBytes: 0, updatedAt: null });
  }
});

app.get('/api/apk/download', (_req, res) => {
  if (!fs.existsSync(APK_RELEASE_PATH)) {
    return res.status(404).json({ error: '아직 빌드된 APK 파일이 없습니다.' });
  }
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="KoraStudio.apk"');
  res.sendFile(APK_RELEASE_PATH);
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`Kora Studio server running on http://${HOST}:${PORT}`);
  });
}

startServer();
