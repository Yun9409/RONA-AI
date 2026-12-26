import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ALL_SYNC_NAMESPACES,
  applyPulledRecordsToLocal,
  attachRonaSyncHost,
  beginEchoSuppression,
  buildLocalChangesFromSnapshot,
  buildRawBlobUploadInit,
  endEchoSuppression,
  isEchoSuppressed,
  isSyncTombstoned,
  loadPreSyncSnapshots,
  loadSyncTombstones,
  recordSyncDeletions,
  rollbackLastPreSyncSnapshot,
  runRonaSyncNow,
  savePreSyncSnapshot,
  saveRonaSyncPrefs,
  scheduleAutoSyncPush,
  selectUnsyncedGalleryItemsNewestFirst,
  syncRisuDataWithHub,
} from '../src/utils/ronaSyncClient.ts';
import {
  clearAllGalleryItemsCompletely,
  deleteGalleryItemsCompletely,
} from '../src/utils/imageGalleryIdb.ts';
import {
  buildRisuSyncRecordId,
  isSyncableRisuKey,
} from '../src/utils/risuSyncStorage.ts';
import { prepareLocalSdExecutionSettings } from '../src/utils/pcServerRouting.ts';
import { DEFAULT_CUSTOM_AGENTS, DEFAULT_CUSTOM_SKILLS } from '../src/utils/agentHubStore.ts';
import { INITIAL_CHARACTERS } from '../src/data/defaults.ts';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

function makeBaseSnapshot(overrides = {}) {
  return {
    characters: [],
    personas: [
      {
        id: 'persona-default',
        name: '사용자',
        memo: '기본 프로필',
        description: '',
        updatedAt: '기본값',
      },
    ],
    activePersonaId: 'persona-default',
    userPersonaName: '사용자',
    userProfileUpdatedAt: 0,
    groupWorldviews: [],
    sessionsByChar: {},
    groupSessions: [],
    ltmMemories: [],
    presets: [],
    customAgents: DEFAULT_CUSTOM_AGENTS.map((a) => ({ ...a })),
    customSkills: DEFAULT_CUSTOM_SKILLS.map((s) => ({ ...s })),
    activeChatAgentId: '',
    activeWorkshopAgentId: '',
    agentBindingsUpdatedAt: 0,
    ...overrides,
  };
}

describe('RONA Sync LWW · 미수정 플레이스홀더 차단 · 툼스톤 · 에코 억제 · 스냅샷 복원', () => {
  const origLocalStorage = globalThis.localStorage;
  const origFetch = globalThis.fetch;
  const origWindow = globalThis.window;

  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
    const listeners = new Map();
    globalThis.window = {
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent: (ev) => {
        const set = listeners.get(ev?.type);
        if (set) {
          for (const fn of Array.from(set)) fn(ev);
        }
        return true;
      },
    };
  });

  afterEach(() => {
    globalThis.localStorage = origLocalStorage;
    globalThis.fetch = origFetch;
    globalThis.window = origWindow;
  });

  it('① 미수정 기본 페르소나("사용자")·프로필·샘플 캐릭터·기본 에이전트/스킬은 buildLocalChangesFromSnapshot에서 완전 제외된다', () => {
    const prefs = {
      enabled: true,
      namespaces: [...ALL_SYNC_NAMESPACES],
      syncGalleryBlobs: true,
      syncMode: 'auto_2m',
    };
    const blankNewChar = {
      ...INITIAL_CHARACTERS[0],
      id: 'char-blank-1',
      name: '새 캐릭터',
      description: '',
      personality: '',
      scenario: '',
      firstMessage: '',
    };
    const snap = makeBaseSnapshot({
      characters: [{ ...INITIAL_CHARACTERS[0] }, blankNewChar],
    });
    const built = buildLocalChangesFromSnapshot(snap, prefs, Date.now(), {}, {});
    assert.equal(built.length, 0, '새 기기의 미수정 기본 플레이스홀더는 1건도 PUSH 대상에 포함되면 안 됨');

    // 사용자가 커스텀 페르소나를 수정하면 정확히 그 레코드만 PUSH 대상에 포함됨
    const customTs = Date.parse('2026-12-23T10:00:00.000Z');
    const customSnap = makeBaseSnapshot({
      personas: [
        {
          id: 'persona-custom-1',
          name: '윤트레이스',
          memo: '메인 프로필',
          description: 'RONA 개발자',
          updatedAt: new Date(customTs).toISOString(),
        },
      ],
      activePersonaId: 'persona-custom-1',
      userPersonaName: '윤트레이스',
      userProfileUpdatedAt: customTs,
    });
    const builtCustom = buildLocalChangesFromSnapshot(customSnap, prefs, Date.now(), {}, {});
    const ids = builtCustom.map((x) => `${x.change.namespace}:${x.change.id}`);
    assert.ok(ids.includes('characters:persona:persona-custom-1'));
    assert.ok(ids.includes('characters:user-profile:active'));
    const personaChange = builtCustom.find((x) => x.change.id === 'persona:persona-custom-1');
    assert.equal(personaChange.change.updatedAt, customTs, '실제 사용자 수정 시각이 그대로 유지되어야 함');
  });

  it('② 한쪽 삭제 시 디바운스 없이 최우선 툼스톤을 /api/sync/push로 전송하고, Pull 삭제 반영 후 오래된 사본 부활을 차단한다', async () => {
    const pushPayloads = [];
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.endsWith('/api/sync/push')) {
        pushPayloads.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ ok: true, cursor: 5, applied: 1, merged: 0, skipped: 0, records: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.endsWith('/api/sync/status')) {
        return new Response(
          JSON.stringify({ ok: true, cursor: 0, lastUpdatedAt: 0, counts: { characters: 0, chats: 0, ltm: 0, presets: 0, galleryMeta: 0, blobs: 0 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.endsWith('/api/sync/pull')) {
        return new Response(JSON.stringify({ ok: true, cursor: 0, sinceCursor: 0, records: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('', { status: 404 });
    };

    saveRonaSyncPrefs({ enabled: true, syncMode: 'on_change' });
    const detach = attachRonaSyncHost({
      getSettings: () => ({ pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' }),
      getSnapshot: () => makeBaseSnapshot(),
      onApplyPulled: () => {},
    });

    recordSyncDeletions([{ namespace: 'characters', id: 'char:char-del-1' }]);
    // 마이크로태스크 + 비동기 즉시 전송 대기 (3초 디바운스 기다리지 않음!)
    await new Promise((r) => setTimeout(r, 80));
    detach();

    const tombPush = pushPayloads.find((p) =>
      (p.changes || []).some((c) => c.id === 'char:char-del-1' && c.deleted === true && c.deletedAt > 0)
    );
    assert.ok(tombPush, '삭제 툼스톤이 3초 디바운스 없이 즉시 /api/sync/push로 전송되어야 함');

    // 상대 기기 Pull에서 삭제 툼스톤이 내려오면 로컬에서도 즉시 삭제됨
    const peerSnap = makeBaseSnapshot({
      characters: [{ ...INITIAL_CHARACTERS[0], id: 'char-del-1', name: '삭제될 캐릭터', updatedAt: '2026-12-23T09:00:00.000Z' }],
    });
    const peerTombs = {};
    const peerHashes = {};
    const delTs = Date.parse('2026-12-23T10:00:00.000Z');
    const pulledDel = await applyPulledRecordsToLocal(
      { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' },
      [
        {
          id: 'char:char-del-1',
          namespace: 'characters',
          updatedAt: delTs,
          deleted: true,
          deletedAt: delTs,
          deviceId: 'phone-a',
          cursor: 10,
          payload: null,
        },
      ],
      peerSnap,
      { enabled: true, namespaces: [...ALL_SYNC_NAMESPACES], syncGalleryBlobs: true, syncMode: 'auto_2m' },
      peerTombs,
      peerHashes
    );
    assert.equal(pulledDel.patch.characters.length, 0);
    assert.equal(peerTombs['characters:char:char-del-1']?.deleted, true);

    // 삭제된 항목의 오래된 사본이 다시 Pull에 섞여 와도 부활하지 않고 툼스톤을 재전파함
    const zombieAttempt = await applyPulledRecordsToLocal(
      { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' },
      [
        {
          id: 'char:char-del-1',
          namespace: 'characters',
          updatedAt: Date.parse('2026-12-23T09:30:00.000Z'),
          deviceId: 'stale-pc',
          cursor: 11,
          payload: { kind: 'character', data: { id: 'char-del-1', name: '좀비 캐릭터' } },
        },
      ],
      makeBaseSnapshot(),
      { enabled: true, namespaces: [...ALL_SYNC_NAMESPACES], syncGalleryBlobs: true, syncMode: 'auto_2m' },
      peerTombs,
      peerHashes
    );
    assert.equal(zombieAttempt.patch.characters, undefined);
    assert.equal(zombieAttempt.reassertTombstones.length, 1);
  });

  it('③ updatedAt 최신 수정본 우선(LWW): 로컬이 더 최신이면 구버전 원격 레코드가 덮어쓰지 못한다', async () => {
    const localNewTs = Date.parse('2026-12-23T12:00:00.000Z');
    const remoteOldTs = Date.parse('2026-12-23T11:00:00.000Z');
    const remoteNewerTs = Date.parse('2026-12-23T13:00:00.000Z');
    const snap = makeBaseSnapshot({
      personas: [
        {
          id: 'persona-1',
          name: '로컬 최신 페르소나',
          memo: '수정됨',
          description: '최신 설명',
          updatedAt: new Date(localNewTs).toISOString(),
        },
      ],
      activePersonaId: 'persona-1',
      userPersonaName: '로컬 최신 페르소나',
      userProfileUpdatedAt: localNewTs,
    });
    const prefs = { enabled: true, namespaces: [...ALL_SYNC_NAMESPACES], syncGalleryBlobs: true, syncMode: 'auto_2m' };

    // 구버전 원격 레코드 -> 무시되어야 함
    const resOld = await applyPulledRecordsToLocal(
      { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' },
      [
        {
          id: 'persona:persona-1',
          namespace: 'characters',
          updatedAt: remoteOldTs,
          deviceId: 'other-dev',
          cursor: 2,
          payload: {
            kind: 'persona',
            data: { id: 'persona-1', name: '구버전 페르소나', memo: '옛날', description: '오래됨' },
          },
        },
      ],
      snap,
      prefs,
      {},
      {}
    );
    assert.equal(resOld.patch.personas, undefined, '로컬보다 오래된 원격 페르소나는 무시되어야 함');

    // 더 최신 원격 레코드 -> 승리하여 반영되고 updatedAt이 보존됨
    const resNew = await applyPulledRecordsToLocal(
      { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' },
      [
        {
          id: 'persona:persona-1',
          namespace: 'characters',
          updatedAt: remoteNewerTs,
          deviceId: 'other-dev',
          cursor: 3,
          payload: {
            kind: 'persona',
            data: { id: 'persona-1', name: '원격 최신 페르소나', memo: '최신', description: '업데이트됨' },
          },
        },
      ],
      snap,
      prefs,
      {},
      {}
    );
    assert.equal(resNew.patch.personas[0].name, '원격 최신 페르소나');
    assert.equal(Date.parse(resNew.patch.personas[0].updatedAt), remoteNewerTs);
  });

  it('④ Pull 직후 에코 억제 가드가 활성되어 자동 Push가 전혀 발생하지 않는다', async () => {
    let pushCount = 0;
    const remoteTs = Date.parse('2026-12-23T14:00:00.000Z');
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/api/sync/status')) {
        return new Response(
          JSON.stringify({ ok: true, cursor: 1, lastUpdatedAt: remoteTs, counts: { characters: 1, chats: 0, ltm: 0, presets: 0, galleryMeta: 0, blobs: 0 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.endsWith('/api/sync/pull')) {
        return new Response(
          JSON.stringify({
            ok: true,
            cursor: 1,
            sinceCursor: 0,
            records: [
              {
                id: 'persona:persona-remote',
                namespace: 'characters',
                updatedAt: remoteTs,
                deviceId: 'phone-remote',
                cursor: 1,
                payload: {
                  kind: 'persona',
                  data: {
                    id: 'persona-remote',
                    name: '폰 페르소나',
                    memo: '커스텀',
                    description: '동기화됨',
                    updatedAt: new Date(remoteTs).toISOString(),
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.endsWith('/api/sync/push')) {
        pushCount += 1;
        return new Response(JSON.stringify({ ok: true, cursor: 2, applied: 0, merged: 0, skipped: 0, records: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('', { status: 404 });
    };

    saveRonaSyncPrefs({ enabled: true, syncMode: 'manual' });
    let suppressedInsideApply = false;
    const detach = attachRonaSyncHost({
      getSettings: () => ({ pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' }),
      getSnapshot: () => makeBaseSnapshot(),
      onApplyPulled: () => {
        suppressedInsideApply = isEchoSuppressed();
        // Pull 적용 도중 React effect가 scheduleAutoSyncPush를 호출하는 상황 시뮬레이션
        scheduleAutoSyncPush();
      },
    });

    await runRonaSyncNow(
      { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' },
      { pullOnly: true }
    );
    assert.equal(suppressedInsideApply, true, 'Pull 적용 중에는 에코 억제 가드가 true여야 함');
    assert.equal(isEchoSuppressed(), true, 'Pull 직후 쿨다운 동안 에코 억제 가드가 유지되어야 함');
    assert.equal(pushCount, 0, 'Pull 직후 에코 Push가 0회여야 함');

    beginEchoSuppression(10);
    endEchoSuppression(0);
    detach();
  });

  it('⑤ Pull 적용 직전 스냅샷을 최대 3개까지 보관하고 원클릭 복원 시 새 updatedAt으로 허브에 반영한다', async () => {
    const base = makeBaseSnapshot({
      personas: [
        {
          id: 'persona-orig',
          name: '원래 페르소나',
          memo: '보존 대상',
          description: '중요 데이터',
          updatedAt: '2026-12-23T08:00:00.000Z',
        },
      ],
      activePersonaId: 'persona-orig',
      userPersonaName: '원래 페르소나',
    });

    await savePreSyncSnapshot(base, ['personas'], 1000);
    await savePreSyncSnapshot({ ...base, userPersonaName: '스냅2' }, ['personas'], 2000);
    await savePreSyncSnapshot({ ...base, userPersonaName: '스냅3' }, ['personas'], 3000);
    await savePreSyncSnapshot({ ...base, userPersonaName: '스냅4(최신)' }, ['personas'], 4000);

    const stored = await loadPreSyncSnapshots();
    assert.equal(stored.length, 3, '최대 3개까지만 보관되어야 함');
    assert.equal(stored[0].userPersonaName, '스냅4(최신)');
    assert.equal(stored[2].userPersonaName, '스냅2');

    let restoredPatch = null;
    const pushedRecords = [];
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.endsWith('/api/sync/push')) {
        pushedRecords.push(...(JSON.parse(String(init.body)).changes || []));
        return new Response(JSON.stringify({ ok: true, cursor: 9, applied: 1, merged: 0, skipped: 0, records: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.endsWith('/api/sync/status')) {
        return new Response(
          JSON.stringify({ ok: true, cursor: 9, lastUpdatedAt: Date.now(), counts: { characters: 1, chats: 0, ltm: 0, presets: 0, galleryMeta: 0, blobs: 0 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    };

    let currentSnap = makeBaseSnapshot();
    const detach = attachRonaSyncHost({
      getSettings: () => ({ pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' }),
      getSnapshot: () => currentSnap,
      onApplyPulled: (patch) => {
        restoredPatch = patch;
        currentSnap = { ...currentSnap, ...patch };
      },
    });

    const rb = await rollbackLastPreSyncSnapshot({
      pcServerBaseUrl: 'http://127.0.0.1:8787',
      pcServerAccessToken: 'tok',
    });
    detach();

    assert.equal(rb.ok, true);
    assert.equal(rb.restoredAt, 4000);
    assert.ok(restoredPatch);
    assert.equal(restoredPatch.userPersonaName, '스냅4(최신)');
    assert.ok(
      Date.parse(restoredPatch.personas[0].updatedAt) > Date.parse('2026-12-23T08:00:00.000Z'),
      '복원 시 새 updatedAt이 부여되어야 함'
    );
    assert.ok(
      pushedRecords.some((c) => c.id === 'persona:persona-orig' && c.updatedAt > 4000),
      '복원된 상태가 새 updatedAt으로 허브에 반영되어야 함'
    );
  });

  it('⑥ 갤러리 60장 초과 전량 최신순 선택 및 raw 바이너리 블롭 PUT 요청 생성을 검증한다', () => {
    const items = Array.from({ length: 85 }, (_, idx) => ({
      id: `gal-${idx}`,
      createdAt: new Date(1_700_000_000_000 + idx * 1000).toISOString(),
      prompt: `art-${idx}`,
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    }));
    const selected = selectUnsyncedGalleryItemsNewestFirst(items, {});
    assert.equal(selected.length, 85, '60장 하드 캡 없이 전량 반환되어야 함');
    assert.equal(selected[0].id, 'gal-84', '최신 항목이 먼저 선택되어야 함');
    assert.equal(selected[84].id, 'gal-0');

    const payload = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const init = buildRawBlobUploadInit(payload, 'image/png', 'test');
    assert.equal(init.method, 'PUT');
    assert.deepEqual(init.headers, { 'Content-Type': 'image/png' });
    assert.ok(init.body instanceof Uint8Array, 'raw Uint8Array 바이너리로 직접 전송해야 함');
    assert.equal(init.body.byteLength, payload.byteLength);
  });

  it('⑦ prepareLocalSdExecutionSettings는 sdPerModelSettings 덮어쓰기를 차단하고 자동 Hires 스텝을 계산한다', () => {
    const baseSettings = {
      imageBackend: 'sd',
      imgWidth: 1152,
      imgHeight: 768,
      imgSteps: 4,
      imgCfgScale: 1.5,
      imgSampler: 'euler',
      imgScheduler: 'simple',
      imgSeed: 777,
      imgDenoisingStrength: 0.35,
      sdStudio: {
        selectedModelId: 'model-turbo',
        models: [{ id: 'model-turbo', name: 'Turbo 4-step', kind: 'checkpoint' }],
        autoUpscale: false,
        autoUpscaleScale: 2,
        hiresFix: { enabled: 'on', scale: 1.5, denoisingStrength: 0.35, steps: 0 },
        sdPerModelSettings: {
          'model-turbo': {
            width: 832,
            height: 1216,
            steps: 24,
            hiresFix: { enabled: 'on', steps: 12 },
          },
        },
      },
    };
    const preparedOn = prepareLocalSdExecutionSettings(baseSettings);
    assert.deepEqual(preparedOn.sdStudio.sdPerModelSettings, {});
    assert.equal(preparedOn.sdStudio.hiresFix.enabled, 'on');
    assert.equal(preparedOn.sdStudio.hiresFix.steps, 2);
    assert.equal(preparedOn.sdStudio.hiresFix.width, 1728);
    assert.equal(preparedOn.sdStudio.hiresFix.height, 1152);

    const preparedOff = prepareLocalSdExecutionSettings({
      ...baseSettings,
      imgWidth: 1728,
      imgHeight: 1152,
      sdStudio: {
        ...baseSettings.sdStudio,
        hiresFix: { enabled: 'off', scale: 1.5, denoisingStrength: 0.35, steps: 0 },
      },
    });
    assert.deepEqual(preparedOff.sdStudio.sdPerModelSettings, {});
    assert.equal(preparedOff.sdStudio.hiresFix.enabled, 'off');
    assert.equal(preparedOff.imgWidth, 1728);
    assert.equal(preparedOff.imgHeight, 1152);
  });

  it('⑧ 갤러리 메타(hasFullDataUrl=true, dataUrl="") 누락 방지 및 수동 동기화 시 허브 미존재 항목 재전송을 검증한다', () => {
    const items = [
      {
        id: 'gal-idb-only',
        createdAt: '2026-12-24T04:00:00.000Z',
        prompt: 'portrait',
        dataUrl: '',
        hasFullDataUrl: true,
        thumbnailDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
      },
      {
        id: 'gal-stale-cached',
        createdAt: '2026-12-24T05:00:00.000Z',
        prompt: 'landscape',
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      },
      {
        id: 'gal-deleted-on-hub',
        createdAt: '2026-12-24T03:00:00.000Z',
        prompt: 'deleted',
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      },
    ];
    const staleHashes = {
      'galleryMeta:gal-stale-cached': { hash: 'old-hash', updatedAt: 1000, permanentlySkipped: true },
    };
    const hubPresent = new Set([]);
    const hubDeleted = new Set(['gal-deleted-on-hub']);

    const manualSelected = selectUnsyncedGalleryItemsNewestFirst(items, staleHashes, {
      hubPresentGalleryIds: hubPresent,
      hubDeletedGalleryIds: hubDeleted,
      ignorePermanentlySkipped: true,
    });
    assert.deepEqual(
      manualSelected.map((x) => x.id),
      ['gal-stale-cached', 'gal-idb-only'],
      '허브에 없는 항목은 permanentlySkipped/hasFullDataUrl 여부와 무관하게 재전송 대상으로 선택되고, 삭제된 항목은 제외되어야 함'
    );
  });

  it('⑨ 갤러리 Pull 시 블롭 다운로드/IDB 저장 실패를 사일런트 스킵하지 않고 사유·건수를 보고하며, 성공 시 복원 저장한다', async () => {
    const pngBytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const okSha = '1'.repeat(64);
    const missSha = '2'.repeat(64);
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith(`/api/sync/blobs/${okSha}`)) {
        return new Response(pngBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png', 'Content-Length': String(pngBytes.byteLength) },
        });
      }
      if (u.endsWith(`/api/sync/blobs/${missSha}`)) {
        return new Response('missing', { status: 404 });
      }
      return new Response('', { status: 404 });
    };

    const prefs = {
      enabled: true,
      namespaces: [...ALL_SYNC_NAMESPACES],
      syncGalleryBlobs: true,
      syncMode: 'manual',
    };
    const savedItems = [];
    const syncedHashes = {};
    const res = await applyPulledRecordsToLocal(
      { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' },
      [
        {
          id: 'gal-ok-1',
          namespace: 'galleryMeta',
          updatedAt: 1000,
          deviceId: 'mob-1',
          cursor: 1,
          payload: {
            id: 'gal-ok-1',
            prompt: 'phone image',
            createdAt: '2026-12-24T05:00:00.000Z',
            nativePath: '/storage/emulated/0/Pictures/KoraStudio/phone.png',
            blobSha256: okSha,
            blobMimeType: 'image/png',
          },
        },
        {
          id: 'gal-miss-blob',
          namespace: 'galleryMeta',
          updatedAt: 1001,
          deviceId: 'mob-1',
          cursor: 2,
          payload: {
            id: 'gal-miss-blob',
            prompt: 'missing blob',
            createdAt: '2026-12-24T05:01:00.000Z',
            blobSha256: missSha,
            blobMimeType: 'image/png',
          },
        },
        {
          id: 'gal-idb-fail',
          namespace: 'galleryMeta',
          updatedAt: 1002,
          deviceId: 'mob-1',
          cursor: 3,
          payload: {
            id: 'gal-idb-fail',
            prompt: 'idb fail',
            createdAt: '2026-12-24T05:02:00.000Z',
            blobSha256: okSha,
            blobMimeType: 'image/png',
          },
        },
      ],
      makeBaseSnapshot(),
      prefs,
      {},
      syncedHashes,
      {
        loadGallery: async () => [],
        saveGallery: async (item) => {
          if (item.id === 'gal-idb-fail') {
            throw new Error('QuotaExceededError');
          }
          savedItems.push(item);
          return item;
        },
      }
    );

    assert.equal(res.pulledGalleryCount, 1);
    assert.equal(res.pulledGalleryFailedCount, 2);
    assert.ok(
      res.pulledGalleryFailedReasons.some((r) => r.includes('원격 미디어 파일을 찾을 수 없습니다')),
      '블롭 다운로드 404 사유가 자연스러운 한국어 안내로 기록되어야 함'
    );
    assert.equal(
      res.pulledGalleryFailedReasons.some((r) => /\bHTTP\s+\d+/i.test(r)),
      false,
      '표면 실패 사유에 원시 HTTP 코드가 노출되면 안 됨'
    );
    assert.ok(
      res.pulledGalleryFailedReasons.some((r) => r.includes('QuotaExceededError')),
      'IDB 저장 실패 사유가 기록되어야 함'
    );
    assert.equal(savedItems.length, 1);
    assert.ok(savedItems[0].dataUrl.startsWith('data:image/png;base64,'));
    assert.equal(savedItems[0].nativePath, undefined, 'PC Pull 저장 시 Android nativePath가 제거되어야 함');
    assert.ok(syncedHashes['galleryMeta:gal-ok-1'], '성공 항목만 syncedHashes에 기록되어야 함');
    assert.equal(syncedHashes['galleryMeta:gal-miss-blob'], undefined, '실패 항목은 재시도를 위해 syncedHashes에 기록되면 안 됨');
    assert.equal(syncedHashes['galleryMeta:gal-idb-fail'], undefined, 'IDB 실패 항목은 재시도를 위해 syncedHashes에 기록되면 안 됨');
  });

  it('⑩ RisuAI 자체 동기화: 키 필터·Push/Pull/Reconcile·블롭 스트리밍·최신 LWW 충돌 정책 및 database.bin 안전 백업을 검증한다', async () => {
    assert.ok(ALL_SYNC_NAMESPACES.includes('risuData'), 'ALL_SYNC_NAMESPACES에 risuData가 포함되어야 함');
    assert.equal(isSyncableRisuKey('main', 'database/database.bin'), true);
    assert.equal(isSyncableRisuKey('main', 'assets/char_portrait.webp'), true);
    assert.equal(isSyncableRisuKey('main', 'coldstorage/chat-01'), true);
    assert.equal(isSyncableRisuKey('main', 'remotes/char-01.local.bin'), true);
    assert.equal(isSyncableRisuKey('inlay', 'inlay-img-1'), true);
    assert.equal(isSyncableRisuKey('main', 'database/dbbackup-123456'), false);
    assert.equal(isSyncableRisuKey('main', 'accountst'), false);
    assert.equal(isSyncableRisuKey('main', 'fallbackRisuToken'), false);

    // 메모리 허브 시뮬레이터 (blobs + risuData records)
    const hubBlobs = new Map();
    const hubRecords = new Map();
    let hubCursor = 0;

    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      const method = (init.method || 'GET').toUpperCase();
      const blobMatch = u.match(/\/api\/sync\/blobs\/([a-f0-9]{64})$/i);
      if (blobMatch) {
        const sha = blobMatch[1].toLowerCase();
        if (method === 'HEAD') {
          return new Response('', { status: hubBlobs.has(sha) ? 200 : 404 });
        }
        if (method === 'PUT') {
          const bytes = init.body instanceof Uint8Array ? new Uint8Array(init.body) : new Uint8Array(await new Response(init.body).arrayBuffer());
          const ct = (init.headers && (init.headers['Content-Type'] || init.headers['content-type'])) || 'application/octet-stream';
          hubBlobs.set(sha, { bytes, mimeType: ct });
          return new Response(JSON.stringify({ ok: true, sha256: sha, deduplicated: false, sizeBytes: bytes.byteLength }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'GET') {
          const found = hubBlobs.get(sha);
          if (!found) return new Response('', { status: 404 });
          return new Response(found.bytes, {
            status: 200,
            headers: { 'Content-Type': found.mimeType },
          });
        }
      }
      if (u.endsWith('/api/sync/push') && method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        for (const ch of body.changes || []) {
          hubCursor += 1;
          hubRecords.set(ch.id, { ...ch, deviceId: body.deviceId || 'dev', cursor: hubCursor });
        }
        return new Response(JSON.stringify({ ok: true, cursor: hubCursor, applied: (body.changes || []).length, merged: 0, skipped: 0, records: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.endsWith('/api/sync/pull') && method === 'POST') {
        return new Response(JSON.stringify({ ok: true, cursor: hubCursor, sinceCursor: 0, records: Array.from(hubRecords.values()) }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('', { status: 404 });
    };

    const makeMemoryRisuAdapter = (initialEntries = {}) => {
      const storeMap = new Map(Object.entries(initialEntries));
      const backups = [];
      return {
        storeMap,
        backups,
        async listKeys(store) {
          const prefix = `${store}::`;
          return Array.from(storeMap.keys())
            .filter((k) => k.startsWith(prefix))
            .map((k) => k.slice(prefix.length));
        },
        async readEntry(store, storageKey) {
          return storeMap.get(`${store}::${storageKey}`) ?? null;
        },
        async writeEntry(store, storageKey, bytes, valueType) {
          storeMap.set(`${store}::${storageKey}`, {
            bytes: new Uint8Array(bytes),
            valueType,
            mimeType: valueType === 'json' ? 'application/json' : 'application/octet-stream',
          });
        },
        async deleteEntry(store, storageKey) {
          storeMap.delete(`${store}::${storageKey}`);
        },
        async saveSafetyBackup(bak) {
          backups.push(bak);
        },
      };
    };

    const settings = { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' };
    const dbV1 = new TextEncoder().encode('RISUSAVE-V1-PHONE-CHARACTERS-AND-CHATS');
    const assetBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6]);
    const phoneAdapter = makeMemoryRisuAdapter({
      'main::database/database.bin': { bytes: dbV1, valueType: 'binary', mimeType: 'application/octet-stream' },
      'main::assets/char_aria.png': { bytes: assetBytes, valueType: 'binary', mimeType: 'image/png' },
    });

    // 1) 폰에서 RisuAI DB + 에셋 Push
    const phoneTombs = {};
    const phoneHashes = {};
    const pushRes = await syncRisuDataWithHub(settings, 'phone-1', [], phoneTombs, phoneHashes, {
      now: 100_000,
      adapter: phoneAdapter,
    });
    assert.equal(pushRes.pushed, 2);
    assert.equal(pushRes.failedPush, 0);
    assert.equal(hubRecords.size, 2);
    assert.equal(hubBlobs.size, 2);

    // 2) 새 PC(빈 RisuAI 저장소)가 Reconcile Pull로 DB + 에셋을 그대로 복원
    globalThis.localStorage = createMemoryStorage();
    const pcAdapter = makeMemoryRisuAdapter({});
    const pcTombs = {};
    const pcHashes = {};
    const pullRes = await syncRisuDataWithHub(settings, 'pc-1', [], pcTombs, pcHashes, {
      now: 105_000,
      preStatusRisuCount: 2,
      adapter: pcAdapter,
    });
    assert.equal(pullRes.pulled, 2);
    assert.equal(pullRes.dbUpdated, true);
    assert.equal(pullRes.failedPull, 0);
    assert.deepEqual(
      Array.from(pcAdapter.storeMap.get('main::database/database.bin').bytes),
      Array.from(dbV1)
    );
    assert.deepEqual(
      Array.from(pcAdapter.storeMap.get('main::assets/char_aria.png').bytes),
      Array.from(assetBytes)
    );

    // 3) PC에서 최신 database.bin 수정 후 Push (t=200_000) -> 폰이 구버전(t=100_000)을 보유한 상태에서 Pull 시
    //    안전 백업을 먼저 저장하고 최신 PC DB로 교체해야 함
    const dbV2 = new TextEncoder().encode('RISUSAVE-V2-PC-UPDATED-LOREBOOK-AND-PRESET');
    pcAdapter.storeMap.set('main::database/database.bin', {
      bytes: dbV2,
      valueType: 'binary',
      mimeType: 'application/octet-stream',
    });
    const pcPushRes = await syncRisuDataWithHub(settings, 'pc-1', [], pcTombs, pcHashes, {
      now: 200_000,
      adapter: pcAdapter,
    });
    assert.equal(pcPushRes.pushed, 1);

    // 폰 상태로 복귀해 Pull: 구버전(t=100_000) 로컬 DB는 백업에 보관되고 최신 V2가 적용됨
    globalThis.localStorage = createMemoryStorage();
    const dbRecId = buildRisuSyncRecordId('main', 'database/database.bin');
    const hubDbRec = hubRecords.get(dbRecId);
    assert.ok(hubDbRec && hubDbRec.updatedAt === 200_000);
    // 폰의 기존 원장에 t=100_000 + dbV1 해시를 기록해 구버전 상태를 정확히 재현
    const phoneConflictAdapter = makeMemoryRisuAdapter({
      'main::database/database.bin': { bytes: dbV1, valueType: 'binary', mimeType: 'application/octet-stream' },
    });
    // 먼저 t=100_000으로 원장 동기화 (pushOnly=true, pullOnly=false 대신 직접 old ledger 상태)
    await syncRisuDataWithHub(settings, 'phone-1', [], {}, {}, {
      now: 100_000,
      pushOnly: true,
      adapter: phoneConflictAdapter,
    });
    // 허브에는 여전히 PC의 t=200_000 최신본 유지
    hubRecords.set(dbRecId, hubDbRec);
    const conflictPull = await syncRisuDataWithHub(settings, 'phone-1', [hubDbRec], {}, {}, {
      now: 205_000,
      pullOnly: true,
      adapter: phoneConflictAdapter,
    });
    assert.equal(conflictPull.pulled, 1);
    assert.equal(conflictPull.dbUpdated, true);
    assert.equal(phoneConflictAdapter.backups.length, 1, '기존 database.bin 덮어쓰기 전 안전 백업이 반드시 생성되어야 함');
    assert.deepEqual(Array.from(phoneConflictAdapter.backups[0].bytes), Array.from(dbV1));
    assert.deepEqual(
      Array.from(phoneConflictAdapter.storeMap.get('main::database/database.bin').bytes),
      Array.from(dbV2)
    );
  });

  it('⑪ deleteGalleryItemsCompletely / clearAllGalleryItemsCompletely 호출 시 galleryMeta:<id> 툼스톤 및 수동 모드 대기열이 기록된다', async () => {
    const pushedPayloads = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith('/api/sync/push')) {
        pushedPayloads.push(JSON.parse(String(init?.body || '{}')));
        return new Response(JSON.stringify({ ok: true, cursor: 1, applied: 1, merged: 0, skipped: 0, records: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('', { status: 404 });
    };

    const makeItem = (id) => ({
      id,
      prompt: `prompt-${id}`,
      createdAt: '2026-12-24T06:00:00.000Z',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });

    // 1) manual 모드: 네트워크 즉시 전송 없이 로컬 툼스톤 + pendingQueue에 보존되어야 함
    saveRonaSyncPrefs({ enabled: true, syncMode: 'manual' });
    const detachManual = attachRonaSyncHost({
      getSettings: () => ({ pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' }),
      getSnapshot: () => makeBaseSnapshot(),
      onApplyPulled: () => {},
    });

    await deleteGalleryItemsCompletely([makeItem('gal-del-a'), makeItem('gal-del-b')]);
    await deleteGalleryItemsCompletely([makeItem('gal-skip-echo')], { skipSyncDeletion: true });
    await clearAllGalleryItemsCompletely([makeItem('gal-clear-c'), makeItem('gal-clear-d')]);
    await new Promise((r) => setTimeout(r, 30));
    detachManual();

    assert.equal(isSyncTombstoned('galleryMeta', 'gal-del-a'), true);
    assert.equal(isSyncTombstoned('galleryMeta', 'gal-del-b'), true);
    assert.equal(isSyncTombstoned('galleryMeta', 'gal-clear-c'), true);
    assert.equal(isSyncTombstoned('galleryMeta', 'gal-clear-d'), true);
    assert.equal(
      isSyncTombstoned('galleryMeta', 'gal-skip-echo'),
      false,
      'skipSyncDeletion: true 호출은 툼스톤을 기록하면 안 됨'
    );

    const tombs = loadSyncTombstones();
    assert.ok(tombs['galleryMeta:gal-del-a']?.deletedAt > 0);
    assert.ok(tombs['galleryMeta:gal-clear-c']?.deletedAt > 0);

    const rawQueue = JSON.parse(globalThis.localStorage.getItem('rona_sync_pending_queue_v1') || '[]');
    const queuedIds = new Set(rawQueue.filter((q) => q.namespace === 'galleryMeta' && q.deleted).map((q) => q.id));
    assert.deepEqual(
      Array.from(queuedIds).sort(),
      ['gal-clear-c', 'gal-clear-d', 'gal-del-a', 'gal-del-b'],
      'manual 모드에서도 galleryMeta 삭제 툼스톤이 pendingQueue에 보존되어야 함'
    );
    assert.equal(pushedPayloads.length, 0, 'manual 모드에서는 자동 /api/sync/push가 즉시 호출되지 않아야 함');

    // 2) on_change 모드: 삭제 즉시 디바운스 없이 /api/sync/push로 전송되어야 함
    saveRonaSyncPrefs({ enabled: true, syncMode: 'on_change' });
    const detachAuto = attachRonaSyncHost({
      getSettings: () => ({ pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' }),
      getSnapshot: () => makeBaseSnapshot(),
      onApplyPulled: () => {},
    });
    await deleteGalleryItemsCompletely([makeItem('gal-auto-del')]);
    await new Promise((r) => setTimeout(r, 60));
    detachAuto();

    assert.equal(isSyncTombstoned('galleryMeta', 'gal-auto-del'), true);
    const autoTombPush = pushedPayloads.find((p) =>
      (p.changes || []).some((c) => c.namespace === 'galleryMeta' && c.id === 'gal-auto-del' && c.deleted === true)
    );
    assert.ok(autoTombPush, 'on_change 모드에서 갤러리 삭제 툼스톤이 즉시 /api/sync/push로 전송되어야 함');
  });

  it('⑫ applyPulledRecordsToLocal이 원격 galleryMeta 삭제 툼스톤을 수신하면 로컬 갤러리에서 실제 삭제하고 kora:gallery-updated를 발행하며 에코 푸시를 차단한다', async () => {
    let echoPushCount = 0;
    globalThis.fetch = async (url) => {
      if (String(url).endsWith('/api/sync/push')) {
        echoPushCount += 1;
        return new Response(JSON.stringify({ ok: true, cursor: 99, applied: 0, merged: 0, skipped: 0, records: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('', { status: 404 });
    };

    const localGallery = [
      {
        id: 'gal-remote-del',
        prompt: 'to be removed remotely',
        createdAt: '2026-12-24T05:00:00.000Z',
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      },
      {
        id: 'gal-stay',
        prompt: 'must remain',
        createdAt: '2026-12-24T05:10:00.000Z',
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      },
    ];
    const deleteCalls = [];
    const galleryEvents = [];
    globalThis.window.addEventListener('kora:gallery-updated', (ev) => {
      galleryEvents.push(ev.detail);
    });

    const tombstones = {};
    const syncedHashes = {
      'galleryMeta:gal-remote-del': { hash: 'hash-del', updatedAt: 1000 },
      'galleryMeta:gal-stay': { hash: 'hash-stay', updatedAt: 1000 },
    };
    const prefs = {
      enabled: true,
      namespaces: [...ALL_SYNC_NAMESPACES],
      syncGalleryBlobs: true,
      syncMode: 'on_change',
    };

    const galleryDelTs = Date.parse('2026-12-24T06:00:00.000Z');
    const res = await applyPulledRecordsToLocal(
      { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' },
      [
        {
          id: 'gal-remote-del',
          namespace: 'galleryMeta',
          updatedAt: galleryDelTs,
          deleted: true,
          deletedAt: galleryDelTs,
          deviceId: 'pc-peer',
          cursor: 12,
          payload: null,
        },
      ],
      makeBaseSnapshot(),
      prefs,
      tombstones,
      syncedHashes,
      {
        loadGallery: async () => [...localGallery],
        deleteGallery: async (targets, opts) => {
          deleteCalls.push({
            ids: targets.map((t) => t.id),
            skipSyncDeletion: Boolean(opts?.skipSyncDeletion),
            echoSuppressedDuringDelete: isEchoSuppressed(),
          });
          const removeIds = new Set(targets.map((t) => t.id));
          for (let i = localGallery.length - 1; i >= 0; i -= 1) {
            if (removeIds.has(localGallery[i].id)) localGallery.splice(i, 1);
          }
          return { deletedCount: targets.length, nativeDeleted: 0 };
        },
      }
    );

    assert.equal(res.deletedGalleryCount, 1);
    assert.deepEqual(res.deletedGalleryIds, ['gal-remote-del']);
    assert.deepEqual(localGallery.map((g) => g.id), ['gal-stay'], '원격 툼스톤 대상이 로컬 갤러리에서 실제 삭제되어야 함');
    assert.equal(deleteCalls.length, 1);
    assert.deepEqual(deleteCalls[0].ids, ['gal-remote-del']);
    assert.equal(deleteCalls[0].skipSyncDeletion, true, '원격 삭제 반영 시 skipSyncDeletion: true가 전달되어야 함');
    assert.equal(deleteCalls[0].echoSuppressedDuringDelete, true, '원격 삭제 반영 중 isEchoSuppressed가 true여야 함');
    assert.equal(tombstones['galleryMeta:gal-remote-del']?.deleted, true);
    assert.equal(res.tombstonesMutated, true);
    assert.equal(syncedHashes['galleryMeta:gal-remote-del'], undefined, '삭제된 항목의 syncedHashes가 정리되어야 함');
    assert.ok(syncedHashes['galleryMeta:gal-stay'], '미삭제 항목의 syncedHashes는 유지되어야 함');
    assert.ok(
      galleryEvents.some((d) => d?.deletedCount === 1 && Array.isArray(d?.deletedIds) && d.deletedIds.includes('gal-remote-del')),
      'kora:gallery-updated 이벤트가 발행되어야 함'
    );
    assert.equal(echoPushCount, 0, '원격 삭제 반영 시 에코 푸시가 0회여야 함');
  });

  it('⑬ 수동 동기화에서 삭제 툼스톤을 Pull/Gallery Reconcile보다 먼저 push하고, 로컬 툼스톤 항목은 Gallery Reconcile에서 절대 좀비 부활하지 않는다', async () => {
    const pngBytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const validSha = 'a'.repeat(64);
    const settings = { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' };

    const hubGallery = new Map([
      [
        'gal-manual-del',
        {
          id: 'gal-manual-del',
          namespace: 'galleryMeta',
          updatedAt: 500_000,
          deviceId: 'phone-a',
          cursor: 1,
          payload: {
            id: 'gal-manual-del',
            prompt: 'deleted locally in manual mode',
            createdAt: '2026-12-24T04:00:00.000Z',
            blobSha256: validSha,
            blobMimeType: 'image/png',
          },
        },
      ],
      [
        'gal-zombie-blocked',
        {
          id: 'gal-zombie-blocked',
          namespace: 'galleryMeta',
          updatedAt: 500_000,
          deviceId: 'phone-a',
          cursor: 2,
          payload: {
            id: 'gal-zombie-blocked',
            prompt: 'already tombstoned locally',
            createdAt: '2026-12-24T04:05:00.000Z',
            blobSha256: validSha,
            blobMimeType: 'image/png',
          },
        },
      ],
      [
        'gal-legit-missing',
        {
          id: 'gal-legit-missing',
          namespace: 'galleryMeta',
          updatedAt: 500_000,
          deviceId: 'phone-a',
          cursor: 3,
          payload: {
            id: 'gal-legit-missing',
            prompt: 'should be pulled by reconcile',
            createdAt: '2026-12-24T04:10:00.000Z',
            blobSha256: validSha,
            blobMimeType: 'image/png',
          },
        },
      ],
    ]);

    let hubCursor = 5;
    let trackPhase = false;
    const callOrder = [];
    const pushedRecords = [];
    let reconcileCalled = false;

    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.endsWith(`/api/sync/blobs/${validSha}`)) {
        return new Response(pngBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png', 'Content-Length': String(pngBytes.byteLength) },
        });
      }
      if (u.endsWith('/api/sync/push')) {
        const body = JSON.parse(String(init.body || '{}'));
        const changes = body.changes || [];
        if (trackPhase) {
          callOrder.push({ kind: 'push', ids: changes.map((c) => `${c.namespace}:${c.id}:${Boolean(c.deleted)}`) });
          pushedRecords.push(...changes);
        }
        for (const ch of changes) {
          if (ch.namespace === 'galleryMeta' && (ch.deleted || ch.deletedAt)) {
            hubCursor += 1;
            hubGallery.set(ch.id, {
              id: ch.id,
              namespace: 'galleryMeta',
              updatedAt: ch.deletedAt || ch.updatedAt,
              deleted: true,
              deletedAt: ch.deletedAt || ch.updatedAt,
              deviceId: body.deviceId || 'dev',
              cursor: hubCursor,
              payload: null,
            });
          }
        }
        return new Response(JSON.stringify({ ok: true, cursor: hubCursor, applied: changes.length, merged: 0, skipped: 0, records: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.endsWith('/api/sync/status')) {
        if (trackPhase) callOrder.push({ kind: 'status' });
        const activeGalleryCount = Array.from(hubGallery.values()).filter((r) => !r.deleted && !r.deletedAt).length;
        return new Response(
          JSON.stringify({
            ok: true,
            cursor: hubCursor,
            lastUpdatedAt: Date.now(),
            counts: { characters: 0, chats: 0, ltm: 0, presets: 0, galleryMeta: activeGalleryCount, risuData: 0, blobs: 1 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.endsWith('/api/sync/pull')) {
        const body = JSON.parse(String(init.body || '{}'));
        const isReconcile =
          body.sinceCursor === 0 &&
          Array.isArray(body.namespaces) &&
          body.namespaces.length === 1 &&
          body.namespaces[0] === 'galleryMeta';
        if (trackPhase) {
          callOrder.push({ kind: isReconcile ? 'reconcile' : 'pull', sinceCursor: body.sinceCursor });
          if (isReconcile) reconcileCalled = true;
        }
        const recs = isReconcile
          ? Array.from(hubGallery.values())
          : Array.from(hubGallery.values()).filter((r) => r.cursor > Number(body.sinceCursor || 0));
        return new Response(
          JSON.stringify({ ok: true, cursor: hubCursor, sinceCursor: body.sinceCursor || 0, records: recs }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    };

    // 로컬에는 2장(gal-local-only-1, gal-local-only-2)이 있고, 허브 활성은 2장(gal-zombie-blocked, gal-legit-missing) ->
    // cursor=5(>0) + srvGalleryCount(2) <= localGallery.length(2) 이므로 shouldFullPull=false -> Gallery Reconcile 경로가 정확히 실행됨
    const localGallery = [
      { id: 'gal-local-only-1', prompt: 'local1', createdAt: '2026-12-24T04:01:00.000Z', dataUrl: '' },
      { id: 'gal-local-only-2', prompt: 'local2', createdAt: '2026-12-24T04:02:00.000Z', dataUrl: '' },
    ];
    const savedBySync = [];
    const galleryTestHooks = {
      loadGallery: async () => [...localGallery],
      saveGallery: async (item) => {
        savedBySync.push(item.id);
        localGallery.push(item);
        return item;
      },
      deleteGallery: async (targets) => {
        const drop = new Set(targets.map((t) => t.id));
        for (let i = localGallery.length - 1; i >= 0; i -= 1) {
          if (drop.has(localGallery[i].id)) localGallery.splice(i, 1);
        }
        return { deletedCount: targets.length, nativeDeleted: 0 };
      },
    };

    saveRonaSyncPrefs({
      enabled: true,
      syncMode: 'manual',
      namespaces: ['characters', 'chats', 'ltm', 'presets', 'galleryMeta'],
      syncGalleryBlobs: true,
    });
    const detach = attachRonaSyncHost({
      getSettings: () => settings,
      getSnapshot: () => makeBaseSnapshot(),
      onApplyPulled: () => {},
    });

    // 먼저 cursor=5 상태를 확보하기 위해 초기 pullOnly 동기화 1회 수행(로컬엔 이미 3개 임시 보유)
    await runRonaSyncNow(settings, {
      pullOnly: true,
      galleryTestHooks: {
        loadGallery: async () => [
          ...localGallery,
          { id: 'gal-manual-del', prompt: 'tmp', createdAt: '2026-12-24T04:00:00.000Z', dataUrl: '' },
          { id: 'gal-zombie-blocked', prompt: 'tmp', createdAt: '2026-12-24T04:05:00.000Z', dataUrl: '' },
          { id: 'gal-legit-missing', prompt: 'tmp', createdAt: '2026-12-24T04:10:00.000Z', dataUrl: '' },
        ],
        saveGallery: async (it) => it,
        deleteGallery: async () => ({ deletedCount: 0, nativeDeleted: 0 }),
      },
    });

    // 1) gal-manual-del은 manual 모드에서 deleteGalleryItemsCompletely로 삭제 -> tombstones + pendingQueue 모두 기록
    await deleteGalleryItemsCompletely([
      { id: 'gal-manual-del', prompt: 'deleted locally in manual mode', createdAt: '2026-12-24T04:00:00.000Z', dataUrl: '' },
    ]);
    // 2) gal-zombie-blocked는 pendingQueue 없이 로컬 툼스톤만 남아있고 허브에는 아직 활성 레코드가 있는 최악 상황 시뮬레이션
    const existingTombs = loadSyncTombstones();
    existingTombs['galleryMeta:gal-zombie-blocked'] = { deleted: true, deletedAt: Date.now() + 1000 };
    globalThis.localStorage.setItem('rona_sync_tombstones_v1', JSON.stringify(existingTombs));

    // 이제 사용자가 수동 "동기화" 버튼 클릭 -> runRonaSyncNow 실행!
    trackPhase = true;
    const ok = await runRonaSyncNow(settings, { galleryTestHooks });
    detach();

    assert.equal(ok, true);
    assert.equal(reconcileCalled, true, 'Gallery Reconcile 경로가 실제로 실행되어야 함');

    // A) pendingQueue의 gal-manual-del 삭제 툼스톤이 status / pull / reconcile보다 먼저 push되었는지 검증
    const firstPushIdx = callOrder.findIndex(
      (c) => c.kind === 'push' && c.ids.includes('galleryMeta:gal-manual-del:true')
    );
    const firstPullIdx = callOrder.findIndex((c) => c.kind === 'pull');
    const firstReconcileIdx = callOrder.findIndex((c) => c.kind === 'reconcile');
    assert.ok(firstPushIdx >= 0, '수동 동기화 시 gal-manual-del 삭제 툼스톤이 push되어야 함');
    assert.ok(
      firstPushIdx < firstPullIdx && firstPushIdx < firstReconcileIdx,
      `삭제 툼스톤 push(idx=${firstPushIdx})가 pull(idx=${firstPullIdx}) 및 Gallery Reconcile(idx=${firstReconcileIdx})보다 먼저 실행되어야 함`
    );

    // B) 로컬 툼스톤 항목(gal-manual-del, gal-zombie-blocked)은 절대 부활하지 않고, 정상 누락 항목(gal-legit-missing)만 수신됨
    assert.deepEqual(savedBySync, ['gal-legit-missing'], '정상 누락 항목만 수신되고 삭제 항목은 절대 좀비 부활하면 안 됨');
    assert.equal(localGallery.some((g) => g.id === 'gal-manual-del'), false);
    assert.equal(localGallery.some((g) => g.id === 'gal-zombie-blocked'), false);
    assert.equal(localGallery.some((g) => g.id === 'gal-legit-missing'), true);

    // C) 허브에 활성이던 gal-zombie-blocked도 Reconcile을 거쳐 삭제 툼스톤이 재전파되어 허브에서 삭제 처리됨
    assert.ok(
      pushedRecords.some((r) => r.namespace === 'galleryMeta' && r.id === 'gal-zombie-blocked' && r.deleted === true),
      '로컬 툼스톤만 남아있던 gal-zombie-blocked도 허브로 툼스톤이 재전파되어야 함'
    );
    assert.equal(hubGallery.get('gal-manual-del')?.deleted, true);
    assert.equal(hubGallery.get('gal-zombie-blocked')?.deleted, true);
  });
});
