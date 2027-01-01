import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(repoRoot, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(String(k), String(v));
    },
    removeItem: (k) => {
      map.delete(String(k));
    },
    clear: () => {
      map.clear();
    },
    key: (i) => Array.from(map.keys())[i] ?? null,
    get length() {
      return map.size;
    },
  };
}

function createEventTargetMock() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      const type = typeof ev === 'string' ? ev : ev?.type;
      const set = listeners.get(type);
      if (set) {
        for (const fn of Array.from(set)) {
          fn(ev);
        }
      }
      return true;
    },
    clearAll() {
      listeners.clear();
    },
  };
}

const windowTarget = createEventTargetMock();
const documentTarget = createEventTargetMock();

const mockStorage = createMemoryStorage();
globalThis.localStorage = mockStorage;
globalThis.window = {
  localStorage: mockStorage,
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  setInterval: globalThis.setInterval.bind(globalThis),
  clearInterval: globalThis.clearInterval.bind(globalThis),
  addEventListener: windowTarget.addEventListener,
  removeEventListener: windowTarget.removeEventListener,
  dispatchEvent: windowTarget.dispatchEvent,
};
globalThis.document = {
  visibilityState: 'visible',
  addEventListener: documentTarget.addEventListener,
  removeEventListener: documentTarget.removeEventListener,
  dispatchEvent: documentTarget.dispatchEvent,
};

const syncMod = await import('../src/utils/ronaSyncClient.ts');

const DUMMY_SETTINGS = {
  pcServerBaseUrl: 'http://127.0.0.1:48720',
  pcServerAccessToken: 'batch29-token',
  pcServerEnabled: true,
  pcServerSyncOnly: false,
};

function makeSnapshot(ltmMemories = []) {
  return {
    characters: [],
    personas: [],
    activePersonaId: '',
    userPersonaName: '',
    groupWorldviews: [],
    sessionsByChar: {},
    groupSessions: [],
    ltmMemories,
    presets: [],
    risuModules: [],
    hypaPresets: [],
    activeHypaPresetId: '',
    customAgents: [],
    customSkills: [],
  };
}

function setDocumentVisibility(state) {
  globalThis.document.visibilityState = state;
  globalThis.document.dispatchEvent({ type: 'visibilitychange' });
}

function makeJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeAbortableSseResponse(signal) {
  const stream = new ReadableStream({
    start(controller) {
      if (signal?.aborted) {
        try {
          controller.close();
        } catch {}
        return;
      }
      signal?.addEventListener(
        'abort',
        () => {
          try {
            controller.close();
          } catch {}
        },
        { once: true }
      );
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

async function waitFor(predicate, timeoutMs = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe('Batch 29 [1]: MiniAppsLauncherView removes main-grid corner pin badge while preserving pin editing', () => {
  it('removes launcher-pin-badge- and unused isPinned in main grid, keeping header/long-press/folder pin controls', () => {
    const src = readNorm('src/components/MiniAppsLauncherView.tsx');

    assert.equal(
      src.includes('launcher-pin-badge-'),
      false,
      'MiniAppsLauncherView main grid must not render launcher-pin-badge-'
    );
    assert.equal(
      /const\s+isPinned\s*=\s*pinnedIdSet\.has\(\s*item\.id\s*\)/.test(src),
      false,
      'Unused main-grid local variable isPinned must be removed'
    );

    // Header pin list edit button, long-press toggle, folder popup pin toggle, and pin editor modal remain intact
    assert.ok(src.includes('data-testid="miniapps-pin-edit-btn"'));
    assert.ok(src.includes('data-testid="miniapps-pin-toggle-btn"'));
    assert.ok(src.includes('data-testid="launcher-folder-modal"'));
    assert.ok(src.includes('onClick={() => handleTogglePin(sub.id)}'));
    assert.ok(src.includes('data-testid={`home-pin-option-${pack.id}`}'));
    assert.ok(src.includes('resolveHomePinnedPacks'));
    assert.ok(src.includes('toggleHomePinnedApp'));
  });
});

describe('Batch 29 [2-3]: ronaSyncClient timing race fixes (pullOnly follow-up push & foreground retry)', () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    mockStorage.clear();
    setDocumentVisibility('visible');
    syncMod.stopRonaSyncRuntime();
    syncMod.resetSyncOfflineBackoff();
  });

  afterEach(() => {
    syncMod.stopRonaSyncRuntime();
    setDocumentVisibility('visible');
    globalThis.fetch = origFetch;
  });

  it('runs a single follow-up full sync after pullOnly finishes when a normal sync arrives mid-flight, and carries over when backgrounded', async () => {
    let snapshot = makeSnapshot([
      { id: 'ltm-race-fg-1', content: 'fg-payload', updatedAt: Date.now() },
    ]);

    syncMod.saveRonaSyncPrefs({
      enabled: true,
      syncMode: 'manual',
      namespaces: ['ltm'],
      syncGalleryBlobs: false,
      syncApiTokens: false,
    });

    const pushedChangeIds = [];
    let pullCalls = 0;
    let pushCalls = 0;
    let releasePull = null;
    let pullBlocked = false;
    let shouldBlockNextPull = true;

    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/api/sync/events')) {
        return makeAbortableSseResponse(init?.signal);
      }
      if (url.includes('/api/sync/status')) {
        return makeJsonResponse({ cursor: 1, counts: { ltm: 0 } });
      }
      if (url.includes('/api/sync/pull')) {
        pullCalls += 1;
        if (shouldBlockNextPull) {
          shouldBlockNextPull = false;
          pullBlocked = true;
          await new Promise((resolve) => {
            releasePull = resolve;
          });
        }
        return makeJsonResponse({ cursor: 1, records: [] });
      }
      if (url.includes('/api/sync/push')) {
        pushCalls += 1;
        const body = JSON.parse(String(init?.body || '{}'));
        for (const ch of body.changes || []) {
          pushedChangeIds.push(ch.id);
        }
        return makeJsonResponse({ ok: true, cursor: 2 });
      }
      return makeJsonResponse({ ok: true });
    };

    const detach = syncMod.attachRonaSyncHost({
      getSettings: () => DUMMY_SETTINGS,
      getSnapshot: () => snapshot,
      onApplyPulled: () => {},
    });

    try {
      syncMod.saveRonaSyncPrefs({
        enabled: true,
        syncMode: 'on_change',
        namespaces: ['ltm'],
        syncGalleryBlobs: false,
        syncApiTokens: false,
      });

      // Part A: Foreground pullOnly in flight + concurrent normal sync -> follow-up push runs once
      const pullPromise = syncMod.runRonaSyncNow(undefined, {
        pullOnly: true,
        background: true,
      });
      await waitFor(() => pullBlocked);

      const normalPromise = syncMod.runRonaSyncNow(undefined, { background: true });
      assert.equal(pushCalls, 0, 'pullOnly must not push before completing');

      releasePull();
      const [pullOk, normalOk] = await Promise.all([pullPromise, normalPromise]);
      assert.equal(pullOk, true);
      assert.equal(normalOk, true);

      await waitFor(() => pushedChangeIds.includes('ltm-race-fg-1'));
      assert.equal(pushCalls, 1, 'follow-up full sync must push pending delta once without dropping it');
      assert.ok(pullCalls >= 2, 'follow-up sync must execute after pullOnly completes');

      // Wait briefly to ensure no runaway follow-up loop occurs
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(pushCalls, 1);

      // Part B: If app moves to background before pullOnly completes, carry over via pendingPushWhilePaused
      snapshot = makeSnapshot([
        { id: 'ltm-race-fg-1', content: 'fg-payload', updatedAt: Date.now() - 1000 },
        { id: 'ltm-race-bg-2', content: 'bg-carryover', updatedAt: Date.now() },
      ]);
      pullBlocked = false;
      releasePull = null;
      shouldBlockNextPull = true;

      const pullPromise2 = syncMod.runRonaSyncNow(undefined, {
        pullOnly: true,
        background: true,
      });
      await waitFor(() => pullBlocked);

      const pushOnlyPromise = syncMod.runRonaSyncNow(undefined, {
        pushOnly: true,
        background: true,
      });

      // Transition to background before pullOnly settles
      setDocumentVisibility('hidden');
      releasePull();
      await Promise.all([pullPromise2, pushOnlyPromise]);

      // Must NOT push while hidden/paused in background
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(
        pushedChangeIds.includes('ltm-race-bg-2'),
        false,
        'background carryover must wait until foreground return instead of pushing while hidden'
      );

      // Return to foreground -> pendingPushWhilePaused must immediately trigger push
      setDocumentVisibility('visible');
      await waitFor(() => pushedChangeIds.includes('ltm-race-bg-2'));
      assert.equal(pushCalls, 2);
    } finally {
      detach();
    }
  });

  it('restores pendingPushWhilePaused when foreground-return sync transiently fails so immediate retry is not blocked by dedup cooldown', async () => {
    const snapshot = makeSnapshot([
      { id: 'ltm-fg-retry-1', content: 'retry-after-transient-fail', updatedAt: Date.now() },
    ]);

    syncMod.saveRonaSyncPrefs({
      enabled: true,
      syncMode: 'manual',
      namespaces: ['ltm'],
      syncGalleryBlobs: false,
      syncApiTokens: false,
    });

    let failRequests = true;
    let failedPullAttempts = 0;
    let pushCalls = 0;
    const pushedChangeIds = [];

    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/api/sync/events')) {
        return makeAbortableSseResponse(init?.signal);
      }
      if (failRequests) {
        if (url.includes('/api/sync/pull')) {
          failedPullAttempts += 1;
        }
        throw new Error('Failed to fetch');
      }
      if (url.includes('/api/sync/status')) {
        return makeJsonResponse({ cursor: 1, counts: { ltm: 0 } });
      }
      if (url.includes('/api/sync/pull')) {
        return makeJsonResponse({ cursor: 1, records: [] });
      }
      if (url.includes('/api/sync/push')) {
        pushCalls += 1;
        const body = JSON.parse(String(init?.body || '{}'));
        for (const ch of body.changes || []) {
          pushedChangeIds.push(ch.id);
        }
        return makeJsonResponse({ ok: true, cursor: 2 });
      }
      return makeJsonResponse({ ok: true });
    };

    const detach = syncMod.attachRonaSyncHost({
      getSettings: () => DUMMY_SETTINGS,
      getSnapshot: () => snapshot,
      onApplyPulled: () => {},
    });

    try {
      syncMod.saveRonaSyncPrefs({
        enabled: true,
        syncMode: 'on_change',
        namespaces: ['ltm'],
        syncGalleryBlobs: false,
        syncApiTokens: false,
      });

      // Pause in background and enqueue a local mutation -> sets pendingPushWhilePaused = true
      setDocumentVisibility('hidden');
      syncMod.scheduleAutoSyncPush(true);

      // Return to foreground while network is transiently failing
      setDocumentVisibility('visible');
      await waitFor(() => failedPullAttempts >= 1);
      // Wait for runRonaSyncNow catch/finally + .then((ok) => ...) microtask to complete
      await waitFor(() => syncMod.getRonaSyncState().syncing === false);
      await new Promise((resolve) => setTimeout(resolve, 15));
      assert.equal(pushCalls, 0);

      // Network recovers immediately (still well within FOREGROUND_SYNC_DEDUP_MS = 400ms)
      failRequests = false;
      globalThis.window.dispatchEvent({ type: 'focus' });

      // Must bypass FOREGROUND_SYNC_DEDUP_MS because pendingPushWhilePaused was restored on !ok
      await waitFor(() => pushedChangeIds.includes('ltm-fg-retry-1'));
      assert.equal(pushCalls, 1);

      // Wait for sync to settle, then verify normal focus dedup still holds once pending push succeeded
      await waitFor(() => syncMod.getRonaSyncState().syncing === false);
      const pullAttemptsBeforeDedupFocus = failedPullAttempts;
      globalThis.window.dispatchEvent({ type: 'focus' });
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(pushCalls, 1);
      assert.equal(failedPullAttempts, pullAttemptsBeforeDedupFocus);
    } finally {
      detach();
    }
  });
});
