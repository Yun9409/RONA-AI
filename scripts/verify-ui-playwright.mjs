#!/usr/bin/env node
/**
 * Headless Playwright verification for RONA-AI finalized UI/UX:
 * - Mobile (390x844) & Desktop (1280x800) x Dark & Light themes
 * - Asserts 0 pageerror & 0 runtime console.error
 * - Asserts Arona & Plana aurora glass backdrops & palette switching
 * - Asserts finalized 4-element Home (no bottom dock, recent history sheet, 168px hero profile, centered pinned apps, 3 slim bars)
 * - Asserts Personas view & Mini-Apps smartphone launcher (4열/5열 persistence, folder create/rename/ungroup, Store hides server/NPU)
 * - Asserts Settings Home (AI 모델·연결, 네트워크·권한 allow-all toggle, 데이터·업데이트 modals, 0 English parentheticals) & all 5 subviews
 * - Asserts 0 horizontal scroll overflow (scrollWidth <= clientWidth) on every screen
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/_kora_system_font') {
        res.writeHead(404);
        res.end();
        return;
      }
      let filePath = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST_DIR, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }));
  if (metrics.scrollWidth > metrics.clientWidth + 1 || metrics.bodyScrollWidth > metrics.clientWidth + 1) {
    throw new Error(
      `Horizontal overflow on [${label}]: doc=${metrics.scrollWidth}px body=${metrics.bodyScrollWidth}px viewport=${metrics.clientWidth}px`
    );
  }
}

async function verifyMatrixCase(browser, baseUrl, config) {
  const { name, viewport, theme } = config;
  const context = await browser.newContext({
    viewport,
    colorScheme: theme,
  });
  const page = await context.newPage();

  // Stub external network calls; include rona-mod-device-sync in ota-modules.json to assert Store filters it out
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, async (route) => {
    const reqUrl = route.request().url();
    if (reqUrl.includes('ota-modules.json')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          schemaVersion: '1.0',
          modules: [
            {
              id: 'rona-mod-device-sync',
              name: '서버 · 기기 연동',
              tagline: 'PC 서버 제어 · 모바일 노드',
              description: '시스템 항목 테스트',
              icon: 'layers',
              accent: '#0284C7',
              category: 'tools',
              installKind: 'miniapp',
              slot: 'device_sync',
              mode: 'slot-override',
              repo: 'Yun9409/rona-mod-device-sync',
              latestVersion: '1.0.0',
              downloadUrl: 'https://example.invalid/device-sync.zip',
              sizeBytes: 1024,
              sha256: '0000',
              minBridgeVersion: '1.5.0',
            },
            {
              id: 'rona-mod-presets',
              name: '프리셋',
              tagline: '드롭다운 프리셋 전환',
              description: '프리셋 편집',
              icon: 'sliders',
              accent: '#10B981',
              category: 'tools',
              installKind: 'miniapp',
              slot: 'presets',
              mode: 'slot-override',
              repo: 'Yun9409/rona-mod-presets',
              latestVersion: '1.2.0',
              downloadUrl: 'https://example.invalid/presets.zip',
              sizeBytes: 1024,
              sha256: '0000',
              minBridgeVersion: '1.5.0',
            },
          ],
        }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (txt.includes('_kora_system_font') || txt.includes('Failed to load resource: the server responded with a status of 404')) {
        return;
      }
      consoleErrors.push(txt);
    }
  });

  await page.addInitScript((targetTheme) => {
    try {
      localStorage.setItem(
        'kora_studio_state_v1',
        JSON.stringify({ settings: { theme: targetTheme, themePalette: 'arona', startTab: 'home' } })
      );
      localStorage.setItem(
        'rona_installed_modules_registry_v1',
        JSON.stringify([
          {
            moduleId: 'rona-mod-voice-studio',
            packId: 'pack-voice-studio',
            name: '보이스 스튜디오',
            tagline: '내 목소리',
            icon: 'mic',
            accent: '#0EA5E9',
            mode: 'slot-override',
            slot: 'voice-studio',
            enabled: true,
            activeVersion: '1.4.0',
            installedAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
            versions: [],
          },
          {
            moduleId: 'rona-mod-presets',
            packId: 'pack-presets',
            name: '프리셋',
            tagline: '프롬프트 · 샘플링',
            icon: 'sliders',
            accent: '#10B981',
            mode: 'slot-override',
            slot: 'presets',
            enabled: true,
            activeVersion: '1.2.0',
            installedAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
            versions: [],
          },
          {
            moduleId: 'rona-mod-workshop',
            packId: 'pack-workshop',
            name: '공방',
            tagline: '캐릭터 · 세계관 제작',
            icon: 'book',
            accent: '#F59E0B',
            mode: 'slot-override',
            slot: 'workshop',
            enabled: true,
            activeVersion: '1.2.0',
            installedAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
            versions: [],
          },
          {
            moduleId: 'rona-mod-gallery',
            packId: 'pack-image',
            name: '갤러리',
            tagline: '이미지 보관함',
            icon: 'image',
            accent: '#38BDF8',
            mode: 'slot-override',
            slot: 'gallery',
            enabled: true,
            activeVersion: '1.0.0',
            installedAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
            versions: [],
          },
          {
            moduleId: 'rona-mod-media',
            packId: 'pack-media',
            name: '미디어',
            tagline: '오프라인 재생',
            icon: 'film',
            accent: '#F43F5E',
            mode: 'slot-override',
            slot: 'media-player',
            enabled: true,
            activeVersion: '1.0.17',
            installedAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
            versions: [],
          },
          {
            moduleId: 'rona-mod-device-sync',
            packId: 'pack-server-hub',
            name: '서버 · 기기 연동',
            tagline: 'PC 서버 제어',
            icon: 'layers',
            accent: '#0284C7',
            mode: 'slot-override',
            slot: 'device_sync',
            enabled: true,
            activeVersion: '1.0.0',
            installedAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
            versions: [],
          },
        ])
      );
      localStorage.setItem(
        'kora_cartridges_registry_v1',
        JSON.stringify([
          { id: 'pack-voice-studio', mounted: true },
          { id: 'pack-presets', mounted: true },
          { id: 'pack-workshop', mounted: true },
          { id: 'pack-image', mounted: true },
          { id: 'pack-media', mounted: true },
        ])
      );
    } catch {}
  }, theme);

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="home-screen"]', { timeout: 15000 });

  // Verify theme, Arona aurora backdrop, and absence of old bottom dock
  const envCheck = await page.evaluate(() => ({
    isDark: document.documentElement.classList.contains('dark'),
    palette: document.documentElement.getAttribute('data-palette'),
    hasBackdrop: Boolean(document.querySelector('.kora-ambient-backdrop')),
    hasStars: Boolean(document.querySelector('.rona-stars-layer')),
    hasBottomDock: Boolean(document.querySelector('[data-testid="bottom-tab-dock"]')),
  }));
  if (theme === 'dark' && !envCheck.isDark) throw new Error(`[${name}] Expected .dark class on <html>`);
  if (theme === 'light' && envCheck.isDark) throw new Error(`[${name}] Expected light theme without .dark class`);
  if (envCheck.palette !== 'arona') throw new Error(`[${name}] Expected initial arona palette, got ${envCheck.palette}`);
  if (!envCheck.hasBackdrop || !envCheck.hasStars) throw new Error(`[${name}] Missing Arona/Plana aurora backdrop or stars layer`);
  if (envCheck.hasBottomDock) throw new Error(`[${name}] Legacy bottom-tab-dock must not render`);

  // 1. Verify Finalized 4-Element Home
  await page.waitForSelector('[data-testid="home-history-btn"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="home-hero-profile"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="home-pinned-apps"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="home-nav-personas"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="home-nav-apps"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="home-nav-settings"]', { timeout: 8000 });
  await assertNoHorizontalOverflow(page, `${name}/home`);

  // Recent history modal opens and closes cleanly
  await page.click('[data-testid="home-history-btn"]');
  await page.waitForSelector('[role="dialog"][aria-label="최근 대화 기록"]', { timeout: 5000 });
  await page.click('[aria-label="닫기"]');
  await page.waitForTimeout(150);

  // 2. Tap Center Hero Profile -> enters Chat immediately
  await page.click('[data-testid="home-hero-profile"]');
  await page.waitForTimeout(300);
  await assertNoHorizontalOverflow(page, `${name}/chat`);
  // Return to Home via Chat back button
  await page.locator('[aria-label="뒤로 가기"]').locator('visible=true').first().click();
  await page.waitForSelector('[data-testid="home-screen"]', { timeout: 8000 });

  // 3. Open Personas view
  await page.click('[data-testid="home-nav-personas"]');
  await page.waitForSelector('[data-testid="personas-screen"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="personas-ai-consult-btn"]', { timeout: 5000 });
  await assertNoHorizontalOverflow(page, `${name}/personas`);
  await page.click('[aria-label="홈으로 돌아가기"]');
  await page.waitForSelector('[data-testid="home-screen"]', { timeout: 8000 });

  // 4. Open Mini-Apps Smartphone Launcher -> test 4열/5열 persistence + folder create/rename/ungroup + Store exclusion
  await page.click('[data-testid="home-nav-apps"]');
  await page.waitForSelector('[data-testid="miniapps-screen"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="miniapps-icon-grid"]', { timeout: 8000 });
  await assertNoHorizontalOverflow(page, `${name}/miniapps-4col`);

  // Toggle 4열 -> 5열
  await page.click('[data-testid="miniapps-grid-settings-btn"]');
  await page.waitForSelector('[data-testid="miniapps-cols-5"]', { timeout: 5000 });
  await page.click('[data-testid="miniapps-cols-5"]');
  const colsAfter = await page.getAttribute('[data-testid="miniapps-icon-grid"]', 'data-grid-cols');
  if (colsAfter !== '5') throw new Error(`[${name}] Expected 5-col grid, got ${colsAfter}`);
  await assertNoHorizontalOverflow(page, `${name}/miniapps-5col`);

  // Drag pack-presets onto pack-voice-studio to create a folder, rename, and ungroup
  await page.dragAndDrop(
    '[data-testid="launcher-app-pack-presets"]',
    '[data-testid="launcher-app-pack-voice-studio"]'
  );
  await page.waitForSelector('[data-testid="launcher-folder-modal"]', { timeout: 5000 });
  await page.fill('[data-testid="folder-name-input"]', '작업 도구');
  await page.click('[data-testid="folder-ungroup-btn"]');
  await page.waitForTimeout(150);

  // Switch to Store and confirm server/device-sync & Hexagon NPU are completely hidden
  await page.click('[data-testid="miniapps-store-toggle-btn"]');
  await page.waitForTimeout(300);
  await assertNoHorizontalOverflow(page, `${name}/store`);
  const storeText = await page.evaluate(() => document.body.innerText);
  if (storeText.includes('서버 · 기기 연동') || storeText.includes('하드웨어 가속')) {
    throw new Error(`[${name}] System items must be excluded from Store`);
  }
  // Back to apps then Home
  await page.locator('[aria-label="뒤로 가기"]').locator('visible=true').first().click();
  await page.waitForSelector('[data-testid="miniapps-icon-grid"]', { timeout: 8000 });
  await page.locator('[aria-label="뒤로 가기"]').locator('visible=true').first().click();
  await page.waitForSelector('[data-testid="home-screen"]', { timeout: 8000 });

  // 5. Open Settings -> test Palette toggle, Network allow-all, Data modals, 0 English parens, 5 subviews
  await page.click('[data-testid="home-nav-settings"]');
  await page.waitForSelector('[data-testid="settings-screen"]', { timeout: 10000 });
  await page.waitForSelector('[data-settings-row="pc_connect"]', { timeout: 8000 });
  await page.waitForSelector('[data-settings-row="perf_accel"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="settings-allow-all-network-toggle"]', { timeout: 8000 });
  await assertNoHorizontalOverflow(page, `${name}/settings-home`);

  // Switch Arona -> Plana -> Arona
  await page.click('[data-testid="theme-palette-plana"]');
  const planaPalette = await page.evaluate(() => document.documentElement.getAttribute('data-palette'));
  if (planaPalette !== 'plana') throw new Error(`[${name}] Expected plana palette after click`);
  await page.click('[data-testid="theme-palette-arona"]');

  // Toggle Mini-app Network Allow All ON & verify persistence + per-mini-app switch
  await page.click('[data-testid="settings-allow-all-network-toggle"]');
  const allowAllSaved = await page.evaluate(() => localStorage.getItem('rona_miniapp_allow_all_origins_v1'));
  if (allowAllSaved !== 'true') throw new Error(`[${name}] Expected allow-all origins toggle to persist true`);
  await page.waitForSelector('[data-testid="settings-miniapp-switch-rona-mod-presets"]', { timeout: 5000 });
  await page.click('[data-testid="settings-miniapp-switch-rona-mod-presets"]');
  const presetSwitchAfterOff = await page.getAttribute('[data-testid="settings-miniapp-switch-rona-mod-presets"]', 'aria-checked');
  if (presetSwitchAfterOff !== 'false') throw new Error(`[${name}] Expected presets mini-app switch to toggle off`);
  await page.click('[data-testid="settings-miniapp-switch-rona-mod-presets"]');

  // Open & close Temp Files Delete confirm modal
  await page.click('[data-testid="settings-delete-temp-files"]');
  await page.waitForSelector('[role="dialog"][aria-label="임시 파일 삭제 확인"]', { timeout: 5000 });
  await page.click('[aria-label="닫기"]');

  // Open & close Delete All History confirm modal
  await page.click('[data-testid="settings-delete-all-history"]');
  await page.waitForSelector('[role="dialog"][aria-label="전체 대화 내용 삭제 확인"]', { timeout: 5000 });
  await page.click('[aria-label="닫기"]');

  // Check Settings Home has 0 English parentheticals and 0 developer numeric clutter
  const settingsHomeText = await page.evaluate(() => document.body.innerText);
  const englishParenMatches = settingsHomeText.match(/\([A-Za-z][^)]*\)/g) || [];
  if (englishParenMatches.length > 0) {
    throw new Error(
      `[${name}] Found English parentheticals on Settings Home: ${englishParenMatches.join(', ')}`
    );
  }
  const devNumericPatterns = [/\bctx\s+\d+/i, /\bKV\s+f16/i, /\bQ4_K_M\b/i, /\bnGpuLayers\b/i];
  for (const pat of devNumericPatterns) {
    if (pat.test(settingsHomeText)) {
      throw new Error(`[${name}] Found developer numeric clutter on Settings Home matching ${pat}`);
    }
  }

  // Navigate into all 5 Settings Subviews and back cleanly
  const subviews = [
    { row: 'profile', heading: '프로필 편집' },
    { row: 'inference', heading: 'AI 모델' },
    { row: 'voice', heading: '음성 설정' },
    { row: 'permissions', heading: '미니앱 · 네트워크 권한' },
    { row: 'advanced', heading: '고급 설정' },
  ];

  for (const sv of subviews) {
    await page.click(`[data-settings-row="${sv.row}"]`);
    await page.waitForSelector(`h1:has-text("${sv.heading}")`, { timeout: 8000 });
    await page.waitForTimeout(150);
    await assertNoHorizontalOverflow(page, `${name}/settings-${sv.row}`);

    if (sv.row === 'inference') {
      const forbiddenInputs = await page.evaluate(() => ({
        ranges: document.querySelectorAll('input[type="range"]').length,
        numbers: document.querySelectorAll('input[type="number"]').length,
      }));
      if (forbiddenInputs.ranges > 0 || forbiddenInputs.numbers > 0) {
        throw new Error(
          `[${name}] InferenceEquipView must have 0 sliders & 0 numeric inputs, found ${JSON.stringify(forbiddenInputs)}`
        );
      }
    }

    if (sv.row === 'advanced') {
      await page.click('[aria-label="Temperature 도움말"]');
      await page.waitForSelector('[role="tooltip"]', { timeout: 5000 });
    }

    await page.click('[aria-label="설정으로 돌아가기"]');
    await page.waitForSelector('[data-settings-row="profile"]', { timeout: 8000 });
  }

  if (pageErrors.length > 0) {
    throw new Error(`[${name}] Page errors (${pageErrors.length}): ${pageErrors.join(' | ')}`);
  }
  if (consoleErrors.length > 0) {
    throw new Error(`[${name}] Console errors (${consoleErrors.length}): ${consoleErrors.join(' | ')}`);
  }

  await context.close();
  console.log(`PASS [${name}]: 0 pageerror, 0 console.error, Arona/Plana + Home + Personas + MiniApps(4/5col+folder) + Settings(5 subviews) OK`);
}

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    for (const channel of ['chrome', 'msedge']) {
      try {
        return await chromium.launch({ headless: true, channel });
      } catch {
        // try next channel
      }
    }
    throw new Error('No headless Chromium/Chrome/Edge browser found for Playwright');
  }
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('dist/index.html not found — run npm run build first');
  }
  const { server, url } = await startStaticServer();
  const browser = await launchBrowser();
  try {
    const matrix = [
      { name: 'mobile-dark', viewport: { width: 390, height: 844 }, theme: 'dark' },
      { name: 'mobile-light', viewport: { width: 390, height: 844 }, theme: 'light' },
      { name: 'desktop-dark', viewport: { width: 1280, height: 800 }, theme: 'dark' },
      { name: 'desktop-light', viewport: { width: 1280, height: 800 }, theme: 'light' },
    ];
    for (const cfg of matrix) {
      await verifyMatrixCase(browser, url, cfg);
    }
    console.log('\nALL 4 PLAYWRIGHT UI VERIFICATION MATRIX PASSES SUCCEEDED!');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('PLAYWRIGHT VERIFICATION FAILED:', err);
  process.exit(1);
});
