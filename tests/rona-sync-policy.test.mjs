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
  loadPreSyncSnapshots,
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
    globalThis.window = {
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      addEventListener: () => {},
      removeEventListener: () => {},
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
    const pulledDel = await applyPulledRecordsToLocal(
      { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok' },
      [
        {
          id: 'char:char-del-1',
          namespace: 'characters',
          updatedAt: 500_000,
          deleted: true,
          deletedAt: 500_000,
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
          updatedAt: 400_000,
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
    assert.equal(preparedOn.sdStudio.hiresFix.steps, 4);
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
      res.pulledGalleryFailedReasons.some((r) => r.includes('HTTP 404')),
      '블롭 다운로드 404 사유가 기록되어야 함'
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
});
