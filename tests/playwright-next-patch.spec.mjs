import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ronaAiRoot = path.resolve(import.meta.dirname, '..');
const workspaceRoot = path.resolve(ronaAiRoot, '..');
const ronaDist = path.join(ronaAiRoot, 'dist');
const lanaDist = path.join(workspaceRoot, 'rona-mod-lana', 'dist');
const voiceDist = path.join(workspaceRoot, 'rona-mod-voice-studio', 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }
      let filePath = path.join(rootDir, urlPath === '/' ? 'index.html' : urlPath);
      if (!filePath.startsWith(rootDir)) {
        res.writeHead(403);
        res.end();
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(rootDir, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function main() {
  const servers = [];
  let browser;
  try {
    const homeSrv = await startStaticServer(ronaDist);
    const lanaSrv = await startStaticServer(lanaDist);
    const voiceSrv = await startStaticServer(voiceDist);
    servers.push(homeSrv.server, lanaSrv.server, voiceSrv.server);

    try {
      browser = await chromium.launch({ headless: true });
    } catch {
      const localAppData = process.env.LOCALAPPDATA || '';
      const fallbackShell = path.join(
        localAppData,
        'ms-playwright',
        'chromium_headless_shell-1260',
        'chrome-headless-shell-win64',
        'chrome-headless-shell.exe'
      );
      if (fs.existsSync(fallbackShell)) {
        browser = await chromium.launch({ headless: true, executablePath: fallbackShell });
      } else {
        browser = await chromium.launch({ headless: true, channel: 'chrome' });
      }
    }

    // 1. Mobile Home 360x800
    {
      const ctx = await browser.newContext({ viewport: { width: 360, height: 800 } });
      const page = await ctx.newPage();
      await page.goto(homeSrv.url, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="home-hero-profile"]', { timeout: 15000 });
      const metrics = await page.evaluate(() => {
        const hero = document.querySelector('[data-testid="home-hero-profile"]').getBoundingClientRect();
        const screen = document.querySelector('[data-testid="home-screen"]').getBoundingClientRect();
        const navSettings = document.querySelector('[data-testid="home-nav-settings"]').getBoundingClientRect();
        return {
          heroW: hero.width,
          heroH: hero.height,
          scrollW: document.documentElement.scrollWidth,
          clientW: document.documentElement.clientWidth,
          screenBottom: screen.bottom,
          navBottom: navSettings.bottom,
          viewportH: window.innerHeight,
        };
      });
      assert.ok(metrics.heroW >= 224 && metrics.heroW <= 264, `Mobile hero width out of range: ${metrics.heroW}`);
      assert.ok(metrics.heroH >= 224 && metrics.heroH <= 264, `Mobile hero height out of range: ${metrics.heroH}`);
      assert.ok(metrics.scrollW <= metrics.clientW + 1, `Mobile horizontal overflow: ${metrics.scrollW} > ${metrics.clientW}`);
      assert.ok(metrics.navBottom <= metrics.viewportH + 120, `Mobile cards clipped excessively: ${metrics.navBottom}`);
      console.log('PASS [Mobile Home 360x800]', metrics);
      await ctx.close();
    }

    // 2. Desktop Home 1280x800
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.goto(homeSrv.url, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="home-wide-layout"]', { timeout: 15000 });
      const metrics = await page.evaluate(() => {
        const wide = document.querySelector('[data-testid="home-wide-layout"]').getBoundingClientRect();
        const left = document.querySelector('[data-testid="home-left-col"]').getBoundingClientRect();
        const right = document.querySelector('[data-testid="home-right-col"]').getBoundingClientRect();
        const hero = document.querySelector('[data-testid="home-hero-profile"]').getBoundingClientRect();
        const hist = document.querySelector('[data-testid="home-history-btn"]').getBoundingClientRect();
        return {
          wideW: wide.width,
          leftRight: left.right,
          rightLeft: right.left,
          heroW: hero.width,
          histRight: hist.right,
          wideRight: wide.right,
          histTop: hist.top,
          wideTop: wide.top,
        };
      });
      assert.ok(metrics.leftRight <= metrics.rightLeft + 8, `Desktop not 2-column: ${metrics.leftRight} vs ${metrics.rightLeft}`);
      assert.ok(metrics.heroW >= 240, `Desktop hero width too small: ${metrics.heroW}`);
      assert.ok(metrics.wideW <= 1280, `Desktop container wider than 1280px: ${metrics.wideW}`);
      assert.ok(metrics.histTop <= metrics.wideTop + 12, `History button not near top: ${metrics.histTop} vs ${metrics.wideTop}`);
      console.log('PASS [Desktop Home 1280x800]', metrics);
      await ctx.close();
    }

    // 3. PC Lana disconnected UI (no 127.0.0.1:8081, no duplicate banner, no CUDA CUDA)
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      const page = await ctx.newPage();
      const requestedUrls = [];
      page.on('request', (req) => requestedUrls.push(req.url()));
      const bannerTitle = '로컬 엔진 연결 확인 중입니다. 잠시 후 다시 시도하거나 로컬 엔진 재시작을 눌러 주세요.';
      await page.addInitScript(({ title }) => {
        const snap = {
          imageBackend: 'server',
          selectedModelId: '',
          sdModelName: '',
          prompt: 'test',
          negativePrompt: '',
          width: 832,
          height: 1216,
          steps: 24,
          cfgScale: 6,
          sampler: 'euler_a',
          scheduler: 'karras',
          seed: -1,
          denoisingStrength: 0.6,
          activeLoras: [],
          models: [],
          vaultFiles: [],
          loraMetadata: {},
          isDesktop: true,
          desktopImageTarget: 'local_cuda',
          serverIntegrationEnabled: true,
          serverBaseUrl: 'http://127.0.0.1:8787',
          serverStatus: {
            connected: false,
            error: title,
          },
          sdPerModelSettings: {},
          activeGeneration: null,
        };
        window.rona = {
          info: {
            get: async () => ({ theme: 'dark', isDesktop: true, platform: 'win32', version: '1.1.40' }),
          },
          ui: {
            onThemeChange: () => () => {},
            toast: () => {},
          },
          storage: {
            get: async () => null,
            set: async () => {},
            remove: async () => {},
          },
          models: {
            getStatus: async () => ({ state: 'idle' }),
            listServerModels: async () => ({ models: [], loras: [], vaes: [] }),
            getServerStatus: async () => ({ connected: false, error: title }),
          },
          images: {
            getStudioState: async () => snap,
            updateStudioState: async (patch) => ({ ...snap, ...patch }),
            getGenerationState: async () => null,
            listBackends: async () => [{ id: 'server', name: 'PC 서버', active: true }],
            getSdLogs: async () => ({
              running: false,
              backendKind: 'CUDA',
              backend: 'CUDA',
              lines: ['ready'],
            }),
            searchTags: async () => [],
            cancel: async () => {},
          },
          gallery: {
            list: async () => [],
            search: async () => [],
          },
          videos: {
            getCapabilities: async () => ({ backends: [] }),
          },
        };
      }, { title: bannerTitle });

      await page.goto(lanaSrv.url, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="generate-server-disconnected"]', { timeout: 15000 });
      const badReqs = requestedUrls.filter((u) => /:8081(\/|$)/.test(u));
      assert.equal(badReqs.length, 0, `Unexpected 8081 requests: ${badReqs.join(', ')}`);

      const bannerInfo = await page.evaluate(() => {
        const banner = document.querySelector('[data-testid="generate-server-disconnected"]');
        const pTexts = Array.from(banner.querySelectorAll('p')).map((p) => (p.textContent || '').trim()).filter(Boolean);
        return { pTexts, text: (banner.textContent || '').trim() };
      });
      assert.equal(
        bannerInfo.pTexts.filter((t) => t === bannerTitle).length,
        1,
        `Banner duplicated title: ${JSON.stringify(bannerInfo.pTexts)}`
      );

      // Check live log header if live log button is visible
      const logBtn = page.getByRole('button', { name: '실시간 로그' }).first();
      if (await logBtn.isVisible().catch(() => false)) {
        await logBtn.click();
        await page.waitForTimeout(250);
      }
      const bodyText = await page.evaluate(() => document.body.innerText);
      assert.equal(/\bCUDA\s+CUDA\b/i.test(bodyText), false, 'Found duplicate CUDA CUDA text');
      console.log('PASS [PC Lana Disconnected UI]', { badReqs: badReqs.length, bannerParagraphs: bannerInfo.pTexts.length });
      await ctx.close();
    }

    // 4. PC Voice Studio desktop mode (model status & download/install UI rendered)
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      const page = await ctx.newPage();
      await page.addInitScript(() => {
        window.rona = {
          info: {
            get: async () => ({ theme: 'dark', isDesktop: true, platform: 'win32' }),
          },
          ui: {
            onThemeChange: () => () => {},
          },
          voice: {
            getStatus: async () => ({
              ok: true,
              isDesktopApp: true,
              isNativeAndroid: false,
              pcConfigured: true,
              pcAllowed: true,
              pcServerStatus: { state: 'ready', stateLabel: 'PC 연결됨' },
              pcAudio: {
                zonosServerRunning: false,
                models: [
                  {
                    id: 'tts-zonos3-mini',
                    name: 'ZONOS3-Mini 보이스 클로닝 모델',
                    category: 'tts',
                    installed: true,
                    active: true,
                    status: 'ready',
                    sizeHint: '약 1.4 GB',
                    sizeBytes: 1450000000,
                    path: 'C:\\RONA\\models\\audio\\ZONOS3-Mini-GGUF',
                  },
                  {
                    id: 'tts-supertonic3-ko',
                    name: 'Supertonic-3 한국어 기본 음성',
                    category: 'tts',
                    installed: false,
                    active: false,
                    status: 'not_installed',
                    sizeHint: '약 145 MB',
                    sizeBytes: 0,
                    path: 'C:\\RONA\\models\\audio\\supertonic-3-ko',
                  },
                ],
              },
              pcInstallStatus: { running: false },
            }),
            getCatalog: async () => ({
              ok: true,
              pcAllowed: true,
              pcArtifacts: [
                {
                  id: 'tts-zonos3-mini',
                  name: 'ZONOS3-Mini 보이스 클로닝 모델',
                  kind: 'tts',
                  installed: true,
                  sizeHint: '약 1.4 GB',
                  sizeBytes: 1450000000,
                },
                {
                  id: 'tts-supertonic3-ko',
                  name: 'Supertonic-3 한국어 기본 음성',
                  kind: 'tts',
                  installed: false,
                  sizeHint: '약 145 MB',
                  sizeBytes: 0,
                },
              ],
            }),
            listVoiceBank: async () => ({
              pcReady: true,
              pcVoices: [],
              localVoices: [],
              folderPath: 'C:\\RONA\\voices',
            }),
            getRouting: async () => ({
              ttsProvider: 'pc_zonos3_clone',
              sttProvider: 'pc_qwen3_asr',
              elevenLabsApiKey: '',
            }),
            listCharacters: async () => [],
            listElevenLabsModels: async () => ({ ok: true, models: [] }),
          },
        };
      });

      await page.goto(voiceSrv.url, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="voice-studio-engine-models-accordion"]', { timeout: 15000 });
      const info = await page.evaluate(() => {
        const acc = document.querySelector('[data-testid="voice-studio-engine-models-accordion"]');
        const toggle = document.querySelector('[data-testid="voice-studio-engine-models-toggle"]');
        const text = (acc.textContent || '').trim();
        return {
          expanded: toggle?.getAttribute('aria-expanded'),
          hasZonos: text.includes('ZONOS3-Mini'),
          hasSupertonic: text.includes('Supertonic-3'),
          hasReady: text.includes('준비됨'),
          hasNotInstalled: text.includes('미설치'),
          hasDownloadBtn: Array.from(acc.querySelectorAll('button')).some((b) => (b.textContent || '').includes('받기')),
        };
      });
      assert.equal(info.expanded, 'true', 'Desktop model accordion should start expanded');
      assert.equal(info.hasZonos, true, 'Missing ZONOS3-Mini model entry');
      assert.equal(info.hasSupertonic, true, 'Missing Supertonic-3 model entry');
      assert.equal(info.hasReady, true, 'Missing 준비됨 status');
      assert.equal(info.hasNotInstalled, true, 'Missing 미설치 status');
      assert.equal(info.hasDownloadBtn, true, 'Missing 받기 download button');
      console.log('PASS [PC Voice Studio Desktop UI]', info);
      await ctx.close();
    }

    console.log('ALL PLAYWRIGHT CHECKS PASSED');
  } finally {
    if (browser) await browser.close();
    for (const s of servers) s.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
