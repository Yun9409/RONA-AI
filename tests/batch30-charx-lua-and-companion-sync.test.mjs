import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runRisuTriggers } from '../src/utils/risuTriggerEngine.ts';
import { resolveRisuIframeSandbox } from '../src/components/RisuMessageView.tsx';
import {
  ALL_SYNC_NAMESPACES,
  loadRonaSyncPrefs,
  saveRonaSyncPrefs,
  syncCompanionDataWithHub,
} from '../src/utils/ronaSyncClient.ts';
import { processRisuDisplayContent } from '../src/utils/risuRenderer.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function createMockLocalStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    clear() {
      map.clear();
    },
  };
}

// ───────────────────── 1. RisuAI Trigger v1/v2 & Isolated Fengari Lua ─────────────────────

test('risuTriggerEngine: 선언형 v1/v2 트리거(조건, 변수 연산, v2If 분기, 루프, 채팅 수정, 알림) 정상 실행', () => {
  const v1Triggers = [
    {
      comment: '호감도 증가',
      type: 'output',
      conditions: [
        { type: 'var', var: 'affection', value: '10', operator: '>=' },
        { type: 'exists', value: '고마워', depth: 2, type2: 'loose' },
      ],
      effect: [
        { type: 'setvar', var: 'affection', value: '5', operator: '+=' },
        { type: 'showAlert', alertType: 'normal', value: '호감도가 {{getvar::affection}}이 되었습니다!' },
      ],
    },
    {
      comment: 'v2 분기 및 루프',
      type: 'input',
      conditions: [],
      effect: [
        { type: 'v2Header', indent: 0 },
        { type: 'v2SetVar', indent: 0, var: 'stage', value: '2', valueType: 'value', operator: '=' },
        { type: 'v2IfVar', indent: 0, var: 'stage', value: '2', valueType: 'value', condition: '=' },
        { type: 'v2SetVar', indent: 1, var: 'matched', value: 'yes', valueType: 'value', operator: '=' },
        { type: 'v2LoopNTimes', indent: 1, value: '3', valueType: 'value' },
        { type: 'v2SetVar', indent: 2, var: 'ticks', value: '1', valueType: 'value', operator: '+=' },
        { type: 'v2IfVar', indent: 0, var: 'stage', value: '999', valueType: 'value', condition: '=' },
        { type: 'v2SetVar', indent: 1, var: 'shouldSkip', value: 'bad', valueType: 'value', operator: '=' },
      ],
    },
  ];

  const outRes = runRisuTriggers({
    mode: 'output',
    triggers: v1Triggers,
    messages: [{ id: 'm1', role: 'assistant', content: '정말 고마워, 선생님!' }],
    vars: { affection: '12' },
    charName: '아로나',
    userName: '선생',
  });
  assert.equal(outRes.vars.affection, '17');
  assert.equal(outRes.mutatedVars.affection, '17');
  assert.equal(outRes.alerts.length, 1);
  assert.equal(outRes.alerts[0].message, '호감도가 17이 되었습니다!');

  const inRes = runRisuTriggers({
    mode: 'input',
    triggers: v1Triggers,
    messages: [{ id: 'm2', role: 'user', content: '안녕' }],
    vars: { ticks: '0' },
  });
  assert.equal(inRes.vars.matched, 'yes');
  assert.equal(inRes.vars.ticks, '3');
  assert.equal(inRes.vars.shouldSkip, undefined);
});

test('risuTriggerEngine: 격리 Lua 런타임 onStart/onInput/onOutput/onButtonClick + 브리지 API + 위험 전역 제거', () => {
  const luaCode = `
    function onStart(tid)
      setChatVar(tid, "started", "1")
      setGlobalVar(tid, "g_flag", "ready")
      setState(tid, "stats", { hp = 100, mp = 40 })
      local unsafe = (os == nil) and (io == nil) and (package == nil) and (dofile == nil) and (loadfile == nil) and (debug == nil) and (require == nil)
      setChatVar(tid, "sandbox_ok", unsafe and "yes" or "no")
    end

    function onInput(tid)
      local len = getChatLength(tid)
      local last = getChat(tid, -1)
      setChatVar(tid, "last_input_len", tostring(len))
      setChatVar(tid, "last_input_role", last and last.role or "none")
      local stats = getState(tid, "stats")
      if stats then
        stats.hp = stats.hp - 10
        setState(tid, "stats", stats)
      end
    end

    function onOutput(tid)
      local greeting = cbs(tid, "안녕 {{user}}!")
      setChatVar(tid, "cbs_eval", greeting)
      local idx = getChatLength(tid) - 1
      local cur = getChat(tid, idx)
      if cur then
        setChat(tid, idx, cur.data .. " [LUA]")
      end
      addChat(tid, "char", "추가 시스템 응답")
      alertNormal(tid, "출력 트리거 완료")
    end

    function onButtonClick(tid, code)
      setChatVar(tid, "clicked_btn", tostring(code))
      if code == "heal" then
        local stats = getState(tid, "stats")
        stats.hp = stats.hp + 25
        setState(tid, "stats", stats)
        alertNormal(tid, "HP 회복: " .. tostring(stats.hp))
      elseif code == "trim" then
        removeChat(tid, -1)
      else
        alertError(tid, "알 수 없는 버튼")
      end
    end
  `;

  const triggers = [
    {
      comment: '메인 Lua 스크립트',
      type: 'start',
      conditions: [],
      effect: [{ type: 'triggerlua', code: luaCode }],
    },
  ];

  // 1) onStart
  const rStart = runRisuTriggers({
    mode: 'start',
    triggers,
    messages: [{ id: 'm0', role: 'assistant', content: '첫 인사' }],
    vars: {},
    charName: '아로나',
    userName: '선생',
  });
  assert.deepEqual(rStart.errors, []);
  assert.equal(rStart.vars.started, '1');
  assert.equal(rStart.vars.sandbox_ok, 'yes');
  assert.equal(rStart.globalVars.g_flag, 'ready');
  assert.deepEqual(JSON.parse(rStart.vars.stats), { hp: 100, mp: 40 });

  // 2) onInput
  const rInput = runRisuTriggers({
    mode: 'input',
    triggers,
    messages: [
      ...rStart.messages,
      { id: 'm1', role: 'user', content: '공격!' },
    ],
    vars: rStart.vars,
    globalVars: rStart.globalVars,
  });
  assert.deepEqual(rInput.errors, []);
  assert.equal(rInput.vars.last_input_len, '2');
  assert.equal(rInput.vars.last_input_role, 'user');
  assert.deepEqual(JSON.parse(rInput.vars.stats), { hp: 90, mp: 40 });

  // 3) onOutput
  const rOutput = runRisuTriggers({
    mode: 'output',
    triggers,
    messages: [
      ...rInput.messages,
      { id: 'm2', role: 'assistant', content: '반격했다!' },
    ],
    vars: rInput.vars,
    globalVars: rInput.globalVars,
    userName: '선생',
  });
  assert.deepEqual(rOutput.errors, []);
  assert.equal(rOutput.vars.cbs_eval, '안녕 선생!');
  assert.equal(rOutput.messagesMutated, true);
  assert.equal(rOutput.messages.length, 4);
  assert.equal(rOutput.messages[2].content, '반격했다! [LUA]');
  assert.equal(rOutput.messages[3].content, '추가 시스템 응답');
  assert.equal(rOutput.alerts[0]?.message, '출력 트리거 완료');

  // 4) onButtonClick ("heal" and "trim")
  const rBtn = runRisuTriggers({
    mode: 'manual',
    buttonCode: 'heal',
    triggers,
    messages: rOutput.messages,
    vars: rOutput.vars,
  });
  assert.deepEqual(rBtn.errors, []);
  assert.equal(rBtn.vars.clicked_btn, 'heal');
  assert.deepEqual(JSON.parse(rBtn.vars.stats), { hp: 115, mp: 40 });
  assert.equal(rBtn.alerts[0]?.message, 'HP 회복: 115');

  const rTrim = runRisuTriggers({
    mode: 'manual',
    buttonCode: 'trim',
    triggers,
    messages: rOutput.messages,
    vars: rBtn.vars,
  });
  assert.equal(rTrim.messages.length, 3);
});

test('risuTriggerEngine: 무한 루프 Lua 스크립트를 스텝/타임아웃 가드로 즉시 차단', () => {
  const started = Date.now();
  const res = runRisuTriggers({
    mode: 'start',
    triggers: [
      {
        comment: '무한 루프 공격',
        type: 'start',
        conditions: [],
        effect: [{ type: 'triggerlua', code: 'while true do local x = 1 + 1 end' }],
      },
    ],
    messages: [],
    vars: {},
    luaTimeoutMs: 120,
    luaMaxSteps: 20_000,
  });
  const elapsed = Date.now() - started;
  assert.ok(res.errors.length >= 1, 'infinite loop must produce guard error');
  assert.ok(
    res.errors[0].includes('제한') || res.errors[0].includes('중단'),
    `unexpected error message: ${res.errors[0]}`
  );
  assert.ok(elapsed < 1500, `guard must terminate promptly (elapsed=${elapsed}ms)`);
});

// ───────────────────── 2. RisuMessageView allowCardScripts Isolated Sandbox ─────────────────────

test('RisuMessageView: allowCardScripts 활성 시 sandbox="allow-scripts" 단독 적용 및 allow-same-origin 절대 결합 금지', () => {
  const htmlWithScript = '<div class="hud">HP: 100</div><script>document.querySelector(".hud").dataset.ok="1";</script>';
  const htmlWithoutScript = '<div class="hud">HP: 100</div>';

  // Default OFF: allow-same-origin ONLY, script stripped
  const offRes = resolveRisuIframeSandbox(false, htmlWithScript);
  assert.equal(offRes.allowScriptMode, false);
  assert.equal(offRes.sandboxAttr, 'allow-same-origin');
  const offProcessed = processRisuDisplayContent(htmlWithScript, undefined, [], '사용자', {
    allowCardScripts: false,
  });
  assert.equal(/<script/i.test(offProcessed.html), false);

  // Opt-in ON + has <script>: allow-scripts ONLY (NEVER allow-same-origin!)
  const onRes = resolveRisuIframeSandbox(true, htmlWithScript);
  assert.equal(onRes.allowScriptMode, true);
  assert.equal(onRes.sandboxAttr, 'allow-scripts');
  assert.equal(onRes.sandboxAttr.includes('allow-same-origin'), false);
  const onProcessed = processRisuDisplayContent(htmlWithScript, undefined, [], '사용자', {
    allowCardScripts: true,
  });
  assert.ok(/<script/i.test(onProcessed.html), 'inline script preserved for isolated allow-scripts iframe');

  // Opt-in ON + NO <script>: stays allow-same-origin (no unnecessary script capability)
  const onNoScript = resolveRisuIframeSandbox(true, htmlWithoutScript);
  assert.equal(onNoScript.allowScriptMode, false);
  assert.equal(onNoScript.sandboxAttr, 'allow-same-origin');

  // Static source invariant check on RisuMessageView.tsx
  const src = readFileSync(path.join(repoRoot, 'src/components/RisuMessageView.tsx'), 'utf8');
  assert.equal(
    /allow-scripts[^"'`\n]*allow-same-origin|allow-same-origin[^"'`\n]*allow-scripts/i.test(src),
    false,
    'RisuMessageView.tsx must NEVER combine allow-scripts and allow-same-origin'
  );
  assert.ok(src.includes("connect-src 'none'"), 'isolated script iframe must lock down connect-src');
  assert.ok(src.includes('window.parent.postMessage'), 'isolated script iframe must bridge via postMessage');
});

// ───────────────────── 3. Companion Model ZIP Blob Bidirectional Sync Round-Trip ─────────────────────

function createInMemoryCompanionAdapter(initialKv = {}, initialBlobs = {}) {
  const kv = new Map();
  const blobs = new Map();
  const nowIso = new Date().toISOString();
  for (const [k, v] of Object.entries(initialKv)) {
    kv.set(k, { key: k, value: structuredClone(v), updatedAt: nowIso });
  }
  for (const [k, b] of Object.entries(initialBlobs)) {
    blobs.set(k, {
      key: k,
      bytes: b.bytes.slice(),
      mimeType: b.mimeType,
      byteLength: b.bytes.byteLength,
      updatedAt: nowIso,
    });
  }

  return {
    kv,
    blobs,
    async readSnapshot() {
      const kvObj = {};
      for (const [k, v] of kv.entries()) kvObj[k] = { ...v, value: structuredClone(v.value) };
      const blobsObj = {};
      for (const [k, b] of blobs.entries()) {
        if (b.bytes.byteLength > 0) blobsObj[k] = { ...b, bytes: b.bytes.slice() };
      }
      return { packId: 'pack-rona-rona-mod-companion', kv: kvObj, blobs: blobsObj };
    },
    async applyPatch(patch) {
      const ts = new Date().toISOString();
      if (patch.setKv) {
        for (const [k, v] of Object.entries(patch.setKv)) {
          kv.set(k, { key: k, value: structuredClone(v), updatedAt: ts });
        }
      }
      if (patch.removeKv) {
        for (const k of patch.removeKv) kv.delete(k);
      }
      if (patch.setBlobs) {
        for (const [k, b] of Object.entries(patch.setBlobs)) {
          const copy = b.bytes.slice();
          blobs.set(k, {
            key: k,
            bytes: copy,
            mimeType: b.mimeType,
            byteLength: copy.byteLength,
            updatedAt: ts,
          });
        }
      }
      if (patch.clearBlobs) {
        for (const k of patch.clearBlobs) {
          blobs.set(k, {
            key: k,
            bytes: new Uint8Array(0),
            mimeType: 'application/octet-stream',
            byteLength: 0,
            updatedAt: ts,
          });
        }
      }
    },
  };
}

test('ronaSyncClient: companion 네임스페이스 1회 자동 마이그레이션 + Live2D ZIP Blob PC↔모바일 왕복 복원 + 삭제 톰스톤', async () => {
  const prevWindow = globalThis.window;
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  globalThis.window = globalThis;
  globalThis.localStorage = createMockLocalStorage();

  // In-memory hub mimicking rona-pc-server SyncStore + /api/sync/blobs/:sha256
  const hubRecords = new Map();
  const hubBlobs = new Map();
  let hubCursor = 0;
  let blobGetCalls = 0;
  let blobPutCalls = 0;

  globalThis.fetch = async (urlRaw, init = {}) => {
    const url = new URL(String(urlRaw));
    const method = (init.method || 'GET').toUpperCase();

    if (url.pathname === '/api/sync/pull' && method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      const since = Number(body.sinceCursor || 0);
      const nsFilter = Array.isArray(body.namespaces) ? new Set(body.namespaces) : null;
      const records = Array.from(hubRecords.values()).filter(
        (r) => r.cursor > since && (!nsFilter || nsFilter.has(r.namespace))
      );
      return new Response(JSON.stringify({ ok: true, cursor: hubCursor, sinceCursor: since, records }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (url.pathname === '/api/sync/push' && method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      const deviceId = body.deviceId || 'unknown';
      const out = [];
      for (const ch of body.changes || []) {
        const key = `${ch.namespace}:${ch.id}`;
        const prev = hubRecords.get(key);
        if (prev && prev.updatedAt > ch.updatedAt) continue;
        hubCursor += 1;
        const rec = {
          id: ch.id,
          namespace: ch.namespace,
          updatedAt: ch.updatedAt,
          ...(ch.deleted ? { deleted: true, deletedAt: ch.deletedAt || ch.updatedAt } : {}),
          deviceId,
          cursor: hubCursor,
          payload: ch.deleted ? null : ch.payload,
        };
        hubRecords.set(key, rec);
        out.push(rec);
      }
      return new Response(JSON.stringify({ ok: true, cursor: hubCursor, applied: out.length, merged: 0, skipped: 0, records: out }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    const blobMatch = url.pathname.match(/^\/api\/sync\/blobs\/([a-f0-9]{64})$/i);
    if (blobMatch) {
      const sha = blobMatch[1].toLowerCase();
      if (method === 'HEAD') {
        const found = hubBlobs.get(sha);
        return new Response(null, { status: found ? 200 : 404 });
      }
      if (method === 'PUT') {
        blobPutCalls += 1;
        const bytes =
          init.body instanceof Uint8Array
            ? init.body.slice()
            : init.body instanceof ArrayBuffer
              ? new Uint8Array(init.body.slice(0))
              : init.body instanceof Blob
                ? new Uint8Array(await init.body.arrayBuffer())
                : new Uint8Array(0);
        const actual = sha256Hex(bytes);
        if (actual !== sha) {
          return new Response(JSON.stringify({ error: { message: 'SHA mismatch' } }), { status: 400 });
        }
        const mimeType = String(init.headers?.['Content-Type'] || init.headers?.['content-type'] || 'application/octet-stream');
        hubBlobs.set(sha, { bytes, mimeType });
        return new Response(JSON.stringify({ ok: true, sha256: sha, deduplicated: false, sizeBytes: bytes.byteLength }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (method === 'GET') {
        blobGetCalls += 1;
        const found = hubBlobs.get(sha);
        if (!found) return new Response('not found', { status: 404 });
        return new Response(found.bytes, {
          status: 200,
          headers: { 'content-type': found.mimeType },
        });
      }
    }

    return new Response('not found', { status: 404 });
  };

  try {
    // 1) Verify ALL_SYNC_NAMESPACES & 1-time opt-in migration
    assert.ok(ALL_SYNC_NAMESPACES.includes('companion'));
    globalThis.localStorage.setItem(
      'rona_sync_prefs_v1',
      JSON.stringify({ enabled: true, namespaces: ['characters', 'chats'], syncGalleryBlobs: true, syncMode: 'auto_2m' })
    );
    const migrated = loadRonaSyncPrefs();
    assert.ok(migrated.namespaces.includes('companion'), 'companion auto-migrated once');
    saveRonaSyncPrefs({ namespaces: ['characters', 'chats'] });
    const optedOut = loadRonaSyncPrefs();
    assert.equal(optedOut.namespaces.includes('companion'), false, 'explicit opt-out respected');

    // 2) PC device populates Live2D ZIP, thumbnail, gimmick labels, viewer transform, active binding, local char, Cubism Core, settings
    const live2dZipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const thumbBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 11, 12, 13, 14]);
    const cubismBytes = new TextEncoder().encode('window.Live2DCubismCore = { version: 4 };');
    const live2dZipSha = sha256Hex(live2dZipBytes);
    const thumbSha = sha256Hex(thumbBytes);

    const t1 = 1_750_000_000_000;
    const t1Iso = new Date(t1).toISOString();
    const pcAdapter = createInMemoryCompanionAdapter(
      {
        'companion:avatars:index': [
          {
            id: 'avatar-live2d-arona',
            name: '아로나 Live2D',
            avatarType: 'live2d',
            createdAt: t1Iso,
            updatedAt: t1Iso,
            archiveBlobKey: 'companion:blob:item:1',
            archiveByteLength: live2dZipBytes.byteLength,
            archiveFileName: 'arona.zip',
            thumbnailBlobKey: 'companion:blob:item:2',
            thumbnailByteLength: thumbBytes.byteLength,
            thumbnailMimeType: 'image/png',
            gimmickDisplayLabels: { ParamEyeLOpen: '윙크' },
            viewerTransform: { scale: 1.25, offsetX: 12, offsetY: -8 },
            totalBytes: live2dZipBytes.byteLength + thumbBytes.byteLength,
          },
        ],
        'companion:characters:local': [
          { id: 'local-char-1', name: '아로나(로컬)', createdAt: t1Iso, updatedAt: t1Iso },
        ],
        'companion:settings': { stageMode: 'vn', bubbleOpacity: 0.92 },
        'companion:active:state': {
          activeCharacterId: 'char-main-1',
          avatarByCharacterId: { 'char-main-1': 'avatar-live2d-arona' },
        },
        'companion:meta:cubism-core': {
          fileName: 'live2dcubismcore.min.js',
          byteLength: cubismBytes.byteLength,
          installedAt: t1Iso,
        },
        'companion:blob:seq': 2,
      },
      {
        'companion:blob:item:1': { bytes: live2dZipBytes, mimeType: 'application/zip' },
        'companion:blob:item:2': { bytes: thumbBytes, mimeType: 'image/png' },
        'companion:blob:cubism-core': { bytes: cubismBytes, mimeType: 'text/javascript' },
      }
    );

    const connSettings = {
      pcServerEnabled: true,
      pcServerBaseUrl: 'http://127.0.0.1:8787',
      pcServerAccessToken: 'test-token',
    };

    let pcLedger = {};
    const pcTombs = {};
    const pcHashes = {};
    const pcPushRes = await syncCompanionDataWithHub(connSettings, 'pc-1', [], pcTombs, pcHashes, {
      now: t1 + 100,
      adapter: pcAdapter,
      ledgerStorage: { load: () => ({ ...pcLedger }), save: (l) => { pcLedger = { ...l }; } },
    });

    assert.equal(pcPushRes.failedPush, 0);
    assert.ok(pcPushRes.pushed >= 5, `expected >= 5 companion records pushed, got ${pcPushRes.pushed}`);
    assert.equal(blobPutCalls, 3, 'Live2D ZIP + thumbnail + Cubism Core uploaded once');

    // Verify hub payload uses __rona_blob__:<sha256>:<mime> reference tokens (GC-protectable!)
    const hubAvatarRec = hubRecords.get('companion:avatar:avatar-live2d-arona');
    assert.ok(hubAvatarRec, 'avatar record stored on hub');
    assert.equal(
      hubAvatarRec.payload.blobs['companion:blob:item:1'].ref,
      `__rona_blob__:${live2dZipSha}:application/zip`
    );
    assert.equal(
      hubAvatarRec.payload.blobs['companion:blob:item:2'].ref,
      `__rona_blob__:${thumbSha}:image/png`
    );

    // 3) Mobile device (empty) pulls all companion records & restores ZIP + metadata cleanly
    const mobAdapter = createInMemoryCompanionAdapter();
    let mobLedger = {};
    const mobTombs = {};
    const mobHashes = {};
    const mobPullRes = await syncCompanionDataWithHub(connSettings, 'mob-1', [], mobTombs, mobHashes, {
      forceFullPull: true,
      now: t1 + 500,
      adapter: mobAdapter,
      ledgerStorage: { load: () => ({ ...mobLedger }), save: (l) => { mobLedger = { ...l }; } },
    });

    assert.equal(mobPullRes.failedPull, 0);
    assert.ok(mobPullRes.pulled >= 5);
    assert.equal(blobGetCalls, 3, 'Mobile downloaded all 3 missing blobs');

    const mobSnap = await mobAdapter.readSnapshot();
    const mobPacks = mobSnap.kv['companion:avatars:index']?.value;
    assert.equal(Array.isArray(mobPacks), true);
    assert.equal(mobPacks.length, 1);
    assert.deepEqual(mobPacks[0].gimmickDisplayLabels, { ParamEyeLOpen: '윙크' });
    assert.deepEqual(mobPacks[0].viewerTransform, { scale: 1.25, offsetX: 12, offsetY: -8 });
    assert.deepEqual(
      mobSnap.kv['companion:active:state']?.value?.avatarByCharacterId,
      { 'char-main-1': 'avatar-live2d-arona' }
    );
    assert.deepEqual(
      Array.from(mobSnap.blobs[mobPacks[0].archiveBlobKey].bytes),
      Array.from(live2dZipBytes),
      'Mobile restored exact Live2D ZIP bytes'
    );
    assert.deepEqual(
      Array.from(mobSnap.blobs['companion:blob:cubism-core'].bytes),
      Array.from(cubismBytes),
      'Mobile restored exact Cubism Core runtime bytes'
    );

    // 4) Second sync on Mobile must make 0 redundant blob GETs
    const getsBefore = blobGetCalls;
    await syncCompanionDataWithHub(connSettings, 'mob-1', [], mobTombs, mobHashes, {
      forceFullPull: true,
      now: t1 + 1000,
      adapter: mobAdapter,
      ledgerStorage: { load: () => ({ ...mobLedger }), save: (l) => { mobLedger = { ...l }; } },
    });
    assert.equal(blobGetCalls, getsBefore, 'content-addressed dedupe skips already-present blobs');

    // 5) PC deletes avatar-live2d-arona -> pushes tombstone -> Mobile removes avatar & reclaims blobs
    await pcAdapter.applyPatch({
      setKv: { 'companion:avatars:index': [] },
      clearBlobs: ['companion:blob:item:1', 'companion:blob:item:2'],
    });
    const tDel = t1 + 5000;
    const pcDelRes = await syncCompanionDataWithHub(connSettings, 'pc-1', [], pcTombs, pcHashes, {
      now: tDel,
      adapter: pcAdapter,
      ledgerStorage: { load: () => ({ ...pcLedger }), save: (l) => { pcLedger = { ...l }; } },
    });
    assert.ok(pcDelRes.pushed >= 1);
    const hubTomb = hubRecords.get('companion:avatar:avatar-live2d-arona');
    assert.equal(hubTomb?.deleted, true);

    const mobDelRes = await syncCompanionDataWithHub(connSettings, 'mob-1', [], mobTombs, mobHashes, {
      forceFullPull: true,
      now: tDel + 500,
      adapter: mobAdapter,
      ledgerStorage: { load: () => ({ ...mobLedger }), save: (l) => { mobLedger = { ...l }; } },
    });
    assert.equal(mobDelRes.failedPull, 0);
    const mobAfterDel = await mobAdapter.readSnapshot();
    assert.deepEqual(mobAfterDel.kv['companion:avatars:index']?.value, []);
    assert.equal(mobAfterDel.blobs['companion:blob:item:1'], undefined, 'deleted Live2D ZIP reclaimed on mobile');
    assert.deepEqual(
      mobAfterDel.kv['companion:active:state']?.value?.avatarByCharacterId,
      {},
      'active character binding to deleted avatar cleared on mobile'
    );
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    globalThis.localStorage = prevStorage;
    globalThis.fetch = prevFetch;
  }
});
