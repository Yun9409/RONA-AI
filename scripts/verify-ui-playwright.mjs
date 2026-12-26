#!/usr/bin/env node
/**
 * Headless Playwright verification for RONA-AI commercial UI:
 * - Mobile (390x844) & Desktop (1280x800) x Dark & Light themes
 * - Asserts 0 pageerror & 0 runtime console.error
 * - Asserts all 4 bottom dock tabs + all 5 settings subviews transition cleanly
 * - Asserts 0 horizontal scroll overflow (scrollWidth <= clientWidth) on every screen
 * - Asserts 0 developer numeric subtitles and 0 English parentheticals on Settings Home
 * - Asserts 0 sliders / numeric inputs on Inference Equip view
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

  // Prevent flaky external GitHub fetches from causing network noise in offline CI,
  // while still letting all local app assets load normally.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, async (route) => {
    const reqUrl = route.request().url();
    if (reqUrl.includes('ota-modules.json')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ schemaVersion: 1, modules: [] }),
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
      // Ignore expected 404 for Android-only /_kora_system_font endpoint on desktop web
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
        JSON.stringify({ settings: { theme: targetTheme, startTab: 'home' } })
      );
    } catch {}
  }, theme);

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="bottom-tab-dock"]', { timeout: 15000 });

  // Verify theme applied
  const isDarkClass = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  if (theme === 'dark' && !isDarkClass) {
    throw new Error(`[${name}] Expected .dark class on <html>`);
  }
  if (theme === 'light' && isDarkClass) {
    throw new Error(`[${name}] Expected light theme without .dark class on <html>`);
  }

  // 1. Verify Home ('내 앱')
  await page.waitForSelector('[data-testid="home-continue-chat"]', { timeout: 10000 });
  await assertNoHorizontalOverflow(page, `${name}/home`);

  // 2. Switch to Chat ('대화')
  await page.click('[data-dock-tab="chat"]');
  await page.waitForTimeout(250);
  await assertNoHorizontalOverflow(page, `${name}/chat`);

  // 3. Switch to Store ('스토어')
  await page.click('[data-dock-tab="store"]');
  await page.waitForTimeout(300);
  const storeHeading = await page.locator('h2:has-text("스토어")').first().isVisible();
  if (!storeHeading) {
    throw new Error(`[${name}] Store heading not visible`);
  }
  await assertNoHorizontalOverflow(page, `${name}/store`);

  // 4. Switch to Settings ('설정')
  await page.click('[data-dock-tab="settings"]');
  await page.waitForSelector('[data-settings-row="profile"]', { timeout: 10000 });
  await assertNoHorizontalOverflow(page, `${name}/settings-home`);

  // Check Settings Home has 0 English parentheticals and 0 developer numeric subtitles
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

  // 5. Navigate into all 5 Settings Subviews and back cleanly
  const subviews = [
    { row: 'profile', heading: '프로필 편집' },
    { row: 'inference', heading: '추론 · 모델 장착' },
    { row: 'voice', heading: '한국어 음성 설정' },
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
      // Test (?) help popover opens cleanly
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
  console.log(`PASS [${name}]: 0 pageerror, 0 console.error, 9/9 views OK, 0 overflow, 0 English parens`);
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
    console.log('\nALL 4 PLAYWRIGHT UI VERIFICATION MATRIX PASSES SUCCEEDED (36/36 screens verified)!');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('PLAYWRIGHT VERIFICATION FAILED:', err);
  process.exit(1);
});
