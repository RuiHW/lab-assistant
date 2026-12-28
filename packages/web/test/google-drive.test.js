import test from 'node:test';
import assert from 'node:assert/strict';

import { IndexedDbStorageAdapter } from '../src/storage/adapter.js';
import {
  DebouncedSyncManager,
  GoogleDriveAdapter,
  computeEntityHash,
  reconcileBuiltInGoogleCredentials
} from '../src/storage/google-drive.js';

function createMockDriveFetch({ pageLimit = 0, onTokenRequest = null, onDriveRequest = null } = {}) {
  const files = new Map(); // id -> { id, name, parents, mimeType, modifiedTime, content, trashed }
  let seq = 1;

  const findByQuery = (q) => {
    const list = Array.from(files.values());
    const nameMatch = /name = '([^']+)'/.exec(q);
    const parentMatch = /'([^']+)' in parents/.exec(q);
    const folderOnly = q.includes("mimeType = 'application/vnd.google-apps.folder'");
    const excludeTrashed = q.includes('trashed = false');
    return list.filter((f) => {
      if (excludeTrashed && f.trashed) return false;
      if (nameMatch && f.name !== nameMatch[1]) return false;
      if (parentMatch && !(f.parents || []).includes(parentMatch[1])) return false;
      if (folderOnly && f.mimeType !== 'application/vnd.google-apps.folder') return false;
      return true;
    });
  };

  const jsonRes = (obj, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => obj,
    text: async () => JSON.stringify(obj)
  });

  const parseMultipart = async (body) => {
    if (typeof body === 'string') {
      const parts = body.split(/--lab_boundary_[^\r\n]+/);
      const meta = JSON.parse(parts[1].split('\r\n\r\n')[1].trim());
      const content = parts[2].split('\r\n\r\n')[1].trim();
      return { meta, content };
    }
    const text = await body.text();
    const parts = text.split(/--lab_boundary_[^\r\n]+/);
    const meta = JSON.parse(parts[1].split('\r\n\r\n')[1].trim());
    const content = parts[2].split('\r\n\r\n')[1].trim();
    return { meta, content };
  };

  const fetchImpl = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const u = new URL(url);

    if (u.hostname === 'oauth2.googleapis.com' && u.pathname === '/token') {
      if (onTokenRequest) {
        const res = await onTokenRequest(url, opts);
        return jsonRes(res.body, res.status || 200);
      }
      return jsonRes({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400);
    }

    if (onDriveRequest) {
      const custom = await onDriveRequest(method, u, opts);
      if (custom) return custom;
    }

    if (method === 'GET' && u.pathname === '/drive/v3/files') {
      const q = decodeURIComponent(u.searchParams.get('q') || '');
      const matched = findByQuery(q);
      if (pageLimit > 0) {
        const start = Number(u.searchParams.get('pageToken') || '0');
        const slice = matched.slice(start, start + pageLimit);
        const next = start + pageLimit < matched.length ? String(start + pageLimit) : undefined;
        return jsonRes(next ? { files: slice, nextPageToken: next } : { files: slice });
      }
      return jsonRes({ files: matched });
    }

    if (method === 'GET' && u.pathname.startsWith('/drive/v3/files/') && u.searchParams.get('alt') === 'media') {
      const id = u.pathname.split('/').pop();
      const f = files.get(id);
      if (!f || f.trashed) return jsonRes({ error: { message: 'Not Found' } }, 404);
      return jsonRes(JSON.parse(f.content));
    }

    if (method === 'PATCH' && u.pathname.startsWith('/drive/v3/files/')) {
      const id = u.pathname.split('/').pop();
      const existing = files.get(id);
      if (!existing) return jsonRes({ error: { message: 'Not Found' } }, 404);
      const patchMeta = JSON.parse(opts.body || '{}');
      let nextParents = Array.isArray(existing.parents) ? [...existing.parents] : [];
      const removeP = u.searchParams.get('removeParents');
      const addP = u.searchParams.get('addParents');
      if (removeP) {
        const rm = new Set(removeP.split(',').map((s) => s.trim()).filter(Boolean));
        nextParents = nextParents.filter((p) => !rm.has(p));
      }
      if (addP) {
        for (const p of addP.split(',').map((s) => s.trim()).filter(Boolean)) {
          if (!nextParents.includes(p)) nextParents.push(p);
        }
      }
      const updated = { ...existing, ...patchMeta, parents: nextParents };
      files.set(id, updated);
      return jsonRes({ id: updated.id, trashed: Boolean(updated.trashed), parents: updated.parents });
    }

    if (method === 'POST' && u.pathname === '/drive/v3/files') {
      const meta = JSON.parse(opts.body);
      const id = `drv-${seq++}`;
      const rec = { id, trashed: false, ...meta, modifiedTime: `2026-12-15T10:00:${String(seq).padStart(2, '0')}Z` };
      files.set(id, rec);
      return jsonRes(rec);
    }

    if (method === 'POST' && u.pathname === '/upload/drive/v3/files') {
      const { meta, content } = await parseMultipart(opts.body);
      const id = `drv-${seq++}`;
      const rec = { id, trashed: false, ...meta, content, modifiedTime: `2026-12-15T10:01:${String(seq).padStart(2, '0')}Z` };
      files.set(id, rec);
      return jsonRes(rec);
    }

    if (method === 'PATCH' && u.pathname.startsWith('/upload/drive/v3/files/')) {
      const id = u.pathname.split('/').pop();
      const { meta, content } = await parseMultipart(opts.body);
      const existing = files.get(id);
      const updated = {
        ...existing,
        ...meta,
        content,
        modifiedTime: `2026-12-15T10:02:${String(seq++).padStart(2, '0')}Z`
      };
      files.set(id, updated);
      return jsonRes(updated);
    }

    throw new Error(`Unhandled mock Drive request: ${method} ${url}`);
  };

  return { fetchImpl, files };
}

async function withMockWindowStorage(fn) {
  const map = new Map();
  const prevWindow = globalThis.window;
  const prevConfig = globalThis.__LAB_CONFIG__;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
      clear: () => map.clear()
    }
  };
  try {
    await fn(map);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevConfig === undefined) delete globalThis.__LAB_CONFIG__;
    else globalThis.__LAB_CONFIG__ = prevConfig;
  }
}

test('GoogleDriveAdapter creates /LabAssistant sharded folders, detects conflicts, and enforces media boundary', async () => {
  const { fetchImpl, files } = createMockDriveFetch();
  const storage = new IndexedDbStorageAdapter();
  await storage.init();

  await storage.put('cohorts', {
    cohortId: 'cohort-drive-01',
    name: 'Drive Sync Test',
    strain: 'C57BL/6J',
    modelingMethod: 'WT',
    cages: [],
    animals: []
  });
  await storage.put('dilutions', {
    dilutionId: 'dil-drive-01',
    title: 'sgRNA dilution -> 50 ng/µL',
    targetConc: 50,
    targetUnit: 'ng/µL',
    items: [
      {
        name: 'sgRNA-1',
        stockConc: 500,
        stockUnit: 'ng/µL',
        stockUl: 1,
        diluentUl: 9,
        finalUl: 10,
        status: 'ok'
      }
    ]
  });

  const drive = new GoogleDriveAdapter({
    clientId: 'test-client-id.apps.googleusercontent.com',
    fetchImpl,
    deviceId: 'macbook-01'
  });
  drive.setAccessToken('mock-token', 3600);

  const mgr = new DebouncedSyncManager({
    storageAdapter: storage,
    driveAdapter: drive,
    debounceMs: 40
  });

  // 1. Initial push creates folder tree and sharded JSONs
  const cohorts = await storage.list('cohorts');
  const c0 = cohorts[0];
  mgr.markDirty('cohorts', c0.cohortId);
  mgr.markDirty('cohorts', c0.cohortId); // coalesced into 1 pending item
  mgr.markDirty('dilutions', 'dil-drive-01');
  assert.equal(mgr.getStatus().pendingCount, 2);

  const res1 = await mgr.flush();
  assert.equal(res1.pushed, 2);
  assert.equal(res1.conflicts.length, 0);

  const folderNames = Array.from(files.values())
    .filter((f) => f.mimeType === 'application/vnd.google-apps.folder')
    .map((f) => f.name);
  assert.ok(folderNames.includes('LabAssistant'));
  assert.ok(folderNames.includes('cohorts'));
  assert.ok(folderNames.includes('dilutions'));
  assert.ok(folderNames.includes('media'));

  // 2. Simulate concurrent remote edit on Drive (different modifiedTime!) -> creates *_conflict_macbook-01.json
  const remoteCohortFile = Array.from(files.values()).find((f) => f.name === `${c0.cohortId}.json`);
  remoteCohortFile.modifiedTime = '2026-12-15T23:59:59Z';

  mgr.markDirty('cohorts', c0.cohortId);
  const res2 = await mgr.flush();
  assert.equal(res2.conflicts.length, 1);
  const conflictFile = Array.from(files.values()).find((f) => f.name === `${c0.cohortId}_conflict_macbook-01.json`);
  assert.ok(conflictFile, 'Expected conflict copy file created on Drive instead of overwriting');

  // 3. Media boundary: gel image stays local when syncImageToCloud is false, uploads ONLY when true
  const fakeBlob = new Blob(['PNG_BINARY_DATA'], { type: 'image/png' });
  const mediaRec = { mediaId: 'med-001', name: 'donor.png', mimeType: 'image/png', blob: fakeBlob };
  const skipped = await drive.pushMediaIfAllowed(mediaRec, { syncImageToCloud: false });
  assert.equal(skipped.status, 'skipped_local_only');
  assert.equal(
    Array.from(files.values()).some((f) => f.name.startsWith('med-001_')),
    false
  );

  const uploaded = await drive.pushMediaIfAllowed(mediaRec, { syncImageToCloud: true });
  assert.equal(uploaded.status, 'uploaded');
  assert.equal(
    Array.from(files.values()).some((f) => f.name.startsWith('med-001_')),
    true
  );
});

test('Single-device delete moves remote file to Drive Trash and never resurrects on syncAllNow', async () => {
  const { fetchImpl, files } = createMockDriveFetch();
  const storage = new IndexedDbStorageAdapter();
  await storage.init();

  const drive = new GoogleDriveAdapter({
    clientId: 'test-client-id.apps.googleusercontent.com',
    fetchImpl,
    deviceId: 'dev-a'
  });
  drive.setAccessToken('tok', 3600);
  const mgr = new DebouncedSyncManager({ storageAdapter: storage, driveAdapter: drive, debounceMs: 5000 });

  await storage.put('dilutions', { dilutionId: 'dil-del-1', title: 'to delete', items: [] });
  mgr.markDirty('dilutions', 'dil-del-1');
  const r1 = await mgr.syncAllNow();
  assert.equal(r1.pushed, 1);

  await storage.delete('dilutions', 'dil-del-1');
  mgr.markDeleted('dilutions', 'dil-del-1');
  const r2 = await mgr.syncAllNow();
  assert.equal(r2.deletedRemote, 1);
  assert.equal(r2.pulled, 0);

  const remoteFile = Array.from(files.values()).find((f) => f.name === 'dil-del-1.json');
  assert.equal(remoteFile.trashed, true);
  assert.equal(await storage.get('dilutions', 'dil-del-1'), null);

  // Subsequent syncAllNow must not resurrect deleted item
  const r3 = await mgr.syncAllNow();
  assert.equal(r3.pulled, 0);
  assert.equal(r3.pushed, 0);
  assert.equal(await storage.get('dilutions', 'dil-del-1'), null);
});

test('Multi-device delete propagates from Device A to Device B without re-uploading or resurrecting', async () => {
  const { fetchImpl, files } = createMockDriveFetch();

  const storageA = new IndexedDbStorageAdapter();
  await storageA.init();
  const driveA = new GoogleDriveAdapter({ clientId: 'cid.apps.googleusercontent.com', fetchImpl, deviceId: 'dev-a' });
  driveA.setAccessToken('tok-a', 3600);
  const mgrA = new DebouncedSyncManager({ storageAdapter: storageA, driveAdapter: driveA });

  const storageB = new IndexedDbStorageAdapter();
  await storageB.init();
  const driveB = new GoogleDriveAdapter({ clientId: 'cid.apps.googleusercontent.com', fetchImpl, deviceId: 'dev-b' });
  driveB.setAccessToken('tok-b', 3600);
  const mgrB = new DebouncedSyncManager({ storageAdapter: storageB, driveAdapter: driveB });

  // A creates X and syncs; B pulls X
  await storageA.put('recipes', { recipeId: 'rec-x', title: 'Buffer X', steps: [] });
  await mgrA.syncAllNow();
  const bPull = await mgrB.syncAllNow();
  assert.equal(bPull.pulled, 1);
  assert.ok(await storageB.get('recipes', 'rec-x'));

  // A deletes X and syncs -> trashed on Drive
  await storageA.delete('recipes', 'rec-x');
  mgrA.markDeleted('recipes', 'rec-x');
  const aDel = await mgrA.syncAllNow();
  assert.equal(aDel.deletedRemote, 1);

  // B runs syncAllNow -> must NOT re-upload X and must delete X locally
  const bSync = await mgrB.syncAllNow();
  assert.equal(bSync.pushed, 0);
  assert.equal(bSync.deletedLocal, 1);
  assert.equal(await storageB.get('recipes', 'rec-x'), null);
  const remote = Array.from(files.values()).find((f) => f.name === 'rec-x.json');
  assert.equal(remote.trashed, true);
});

test('Offline delete persists in drive_sync_pending_v1 and trashes remote file after reconnecting', async () => {
  const { fetchImpl, files } = createMockDriveFetch();
  const storage = new IndexedDbStorageAdapter();
  await storage.init();

  const drive = new GoogleDriveAdapter({ clientId: 'cid.apps.googleusercontent.com', fetchImpl, deviceId: 'dev-off' });
  drive.setAccessToken('tok', 3600);
  const mgr1 = new DebouncedSyncManager({ storageAdapter: storage, driveAdapter: drive });

  await storage.put('recipes', { recipeId: 'rec-off', title: 'Offline Delete', steps: [] });
  await mgr1.syncAllNow();

  // Disconnect and delete offline
  drive.disconnect();
  await storage.delete('recipes', 'rec-off');
  mgr1.markDeleted('recipes', 'rec-off');
  await mgr1.saveSyncPending();

  // Simulate app restart with fresh DebouncedSyncManager before reconnect
  const drive2 = new GoogleDriveAdapter({ clientId: 'cid.apps.googleusercontent.com', fetchImpl, deviceId: 'dev-off' });
  drive2.setAccessToken('tok-2', 3600);
  const mgr2 = new DebouncedSyncManager({ storageAdapter: storage, driveAdapter: drive2 });

  const res = await mgr2.syncAllNow();
  assert.equal(res.deletedRemote, 1);
  assert.equal(res.pulled, 0);
  assert.equal(await storage.get('recipes', 'rec-off'), null);
  const remote = Array.from(files.values()).find((f) => f.name === 'rec-off.json');
  assert.equal(remote.trashed, true);
});

test('Unmodified entity on Device B pulls remote edit from Device A with zero false conflicts', async () => {
  const { fetchImpl } = createMockDriveFetch();

  const storageA = new IndexedDbStorageAdapter();
  await storageA.init();
  const driveA = new GoogleDriveAdapter({ clientId: 'cid.apps.googleusercontent.com', fetchImpl, deviceId: 'dev-a' });
  driveA.setAccessToken('tok-a', 3600);
  const mgrA = new DebouncedSyncManager({ storageAdapter: storageA, driveAdapter: driveA });

  const storageB = new IndexedDbStorageAdapter();
  await storageB.init();
  const driveB = new GoogleDriveAdapter({ clientId: 'cid.apps.googleusercontent.com', fetchImpl, deviceId: 'dev-b' });
  driveB.setAccessToken('tok-b', 3600);
  const mgrB = new DebouncedSyncManager({ storageAdapter: storageB, driveAdapter: driveB });

  await storageA.put('recipes', { recipeId: 'rec-sync', title: 'v1', note: 'orig' });
  await mgrA.syncAllNow();
  await mgrB.syncAllNow();

  // Device A modifies rec-sync and pushes
  await storageA.put('recipes', { recipeId: 'rec-sync', title: 'v2', note: 'updated' });
  mgrA.markDirty('recipes', 'rec-sync');
  await mgrA.syncAllNow();

  // Device B syncs without editing rec-sync -> 0 pushes, 0 conflicts, pulls v2
  const bRes = await mgrB.syncAllNow();
  assert.equal(bRes.pushed, 0);
  assert.equal(bRes.conflicts.length, 0);
  assert.equal(bRes.pulled, 1);
  assert.equal((await storageB.get('recipes', 'rec-sync')).title, 'v2');

  // Verify hash stability across key ordering
  assert.equal(
    computeEntityHash({ a: 1, b: { y: 2, x: 3 }, u: undefined }),
    computeEntityHash({ b: { x: 3, y: 2 }, a: 1 })
  );
});

test('Legacy deletion (in syncMeta but missing locally) trashes remote file on syncAllNow', async () => {
  const { fetchImpl, files } = createMockDriveFetch();
  const storage = new IndexedDbStorageAdapter();
  await storage.init();

  const drive = new GoogleDriveAdapter({ clientId: 'cid.apps.googleusercontent.com', fetchImpl, deviceId: 'dev-leg' });
  drive.setAccessToken('tok', 3600);
  const mgr1 = new DebouncedSyncManager({ storageAdapter: storage, driveAdapter: drive });

  await storage.put('recipes', { recipeId: 'rec-leg', title: 'legacy' });
  await mgr1.syncAllNow();

  // Simulate deletion that happened in v1.3.0 (without markDeleted)
  await storage.delete('recipes', 'rec-leg');
  const mgr2 = new DebouncedSyncManager({ storageAdapter: storage, driveAdapter: drive });
  const res = await mgr2.syncAllNow();
  assert.equal(res.deletedRemote, 1);
  assert.equal(res.pulled, 0);
  const remote = Array.from(files.values()).find((f) => f.name === 'rec-leg.json');
  assert.equal(remote.trashed, true);
});

test('clearAll guard prevents internal delete loops from queuing remote Drive deletions', async () => {
  const { fetchImpl, files } = createMockDriveFetch();
  const storage = new IndexedDbStorageAdapter();
  await storage.init();

  // Mimic CapacitorFsStorageAdapter.clearAll() calling this.delete() internally
  storage.clearAll = async function () {
    const items = await this.list('recipes');
    for (const it of items) {
      await this.delete('recipes', it.recipeId);
    }
  };

  const drive = new GoogleDriveAdapter({ clientId: 'cid.apps.googleusercontent.com', fetchImpl, deviceId: 'dev-cap' });
  drive.setAccessToken('tok', 3600);
  const mgr = new DebouncedSyncManager({ storageAdapter: storage, driveAdapter: drive });

  const rawDelete = storage.delete.bind(storage);
  storage.delete = async (col, id) => {
    const ok = await rawDelete(col, id);
    mgr.markDeleted(col, id);
    return ok;
  };
  const rawClearAll = storage.clearAll.bind(storage);
  storage.clearAll = async () => {
    mgr.suspendTracking = true;
    try {
      return await rawClearAll();
    } finally {
      mgr.suspendTracking = false;
      mgr.resetLocalSyncState();
    }
  };

  await storage.put('recipes', { recipeId: 'rec-keep', title: 'keep on drive' });
  await mgr.syncAllNow();

  await storage.clearAll();
  assert.equal(mgr.deleteQueue.size, 0);
  assert.equal(mgr.dirtyQueue.size, 0);
  assert.equal(mgr.getStatus().pendingCount, 0);

  const remote = Array.from(files.values()).find((f) => f.name === 'rec-keep.json');
  assert.equal(remote.trashed, false);
});

test('Expired/revoked refresh token and 401 auto-disconnect and call onAuthInvalidated', async () => {
  await withMockWindowStorage(async () => {
    let invalidatedCount = 0;
    const { fetchImpl } = createMockDriveFetch({
      onTokenRequest: async () => ({
        status: 400,
        body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }
      })
    });

    const drive = new GoogleDriveAdapter({
      clientId: 'cid.apps.googleusercontent.com',
      fetchImpl,
      onAuthInvalidated: () => {
        invalidatedCount += 1;
      }
    });
    drive.refreshToken = 'stale-refresh-token';
    drive.tokenExpiresAt = 0;
    assert.equal(drive.isAuthorized(), true);

    await assert.rejects(
      () => drive.ensureValidAccessToken(),
      /Google 授权已过期或已撤销，请重新点击「连接并授权 Google Drive」/
    );
    assert.equal(invalidatedCount, 1);
    assert.equal(drive.isAuthorized(), false);
    assert.equal(drive.refreshToken, null);

    // 401 with no refresh token also auto-disconnects
    let apiInvalidated = 0;
    const { fetchImpl: fetch401 } = createMockDriveFetch({
      onDriveRequest: async () => ({
        ok: false,
        status: 401,
        headers: { get: () => 'application/json' },
        text: async () => '{"error":{"code":401}}'
      })
    });
    const drive2 = new GoogleDriveAdapter({
      clientId: 'cid.apps.googleusercontent.com',
      fetchImpl: fetch401,
      onAuthInvalidated: () => {
        apiInvalidated += 1;
      }
    });
    drive2.setAccessToken('expired-acc', 3600);
    await assert.rejects(
      () => drive2._api('https://www.googleapis.com/drive/v3/files'),
      /Google 登录会话已失效，请重新点击「连接并授权 Google Drive」/
    );
    assert.equal(apiInvalidated, 1);
    assert.equal(drive2.isAuthorized(), false);
  });
});

test('listFolderFiles paginates across nextPageToken pages', async () => {
  const { fetchImpl } = createMockDriveFetch({ pageLimit: 2 });
  const drive = new GoogleDriveAdapter({ clientId: 'cid.apps.googleusercontent.com', fetchImpl });
  drive.setAccessToken('tok', 3600);

  for (let i = 1; i <= 5; i += 1) {
    await drive.pushEntity('recipes', { recipeId: `rec-p${i}`, title: `Page ${i}` }, {});
  }

  const all = await drive.listFolderFiles('recipes');
  assert.equal(all.length, 5);
  assert.deepEqual(
    all.map((f) => f.name).sort(),
    ['rec-p1.json', 'rec-p2.json', 'rec-p3.json', 'rec-p4.json', 'rec-p5.json']
  );
});

test('reconcileBuiltInGoogleCredentials clears stale local override matching built-in Client ID', async () => {
  await withMockWindowStorage(async (storeMap) => {
    globalThis.__LAB_CONFIG__ = {
      googleClientId: 'desktop-id.apps.googleusercontent.com',
      googleClientSecret: 'new-built-in-secret'
    };
    storeMap.set('lab_google_client_id', 'desktop-id.apps.googleusercontent.com');
    storeMap.set('lab_google_client_secret', 'old-manual-secret');

    const cleared = reconcileBuiltInGoogleCredentials();
    assert.equal(cleared, true);
    assert.equal(storeMap.has('lab_google_client_id'), false);
    assert.equal(storeMap.has('lab_google_client_secret'), false);

    // Different custom Client ID must be preserved
    storeMap.set('lab_google_client_id', 'custom-other.apps.googleusercontent.com');
    storeMap.set('lab_google_client_secret', 'custom-secret');
    assert.equal(reconcileBuiltInGoogleCredentials(), false);
    assert.equal(storeMap.get('lab_google_client_id'), 'custom-other.apps.googleusercontent.com');

    // Constructor automatically reconciles matching built-in Client ID
    storeMap.set('lab_google_client_id', 'desktop-id.apps.googleusercontent.com');
    storeMap.set('lab_google_client_secret', 'old-manual-secret');
    const adapter = new GoogleDriveAdapter({});
    assert.equal(adapter.clientId, 'desktop-id.apps.googleusercontent.com');
    assert.equal(adapter.clientSecret, 'new-built-in-secret');
  });
});

test('pullRemoteChanges discovers cloud conflict files and archiveAllConflicts moves them to _conflict_archive', async () => {
  const { fetchImpl, files } = createMockDriveFetch();
  const storage = new IndexedDbStorageAdapter();
  await storage.init();

  const drive = new GoogleDriveAdapter({
    clientId: 'cid.apps.googleusercontent.com',
    fetchImpl,
    deviceId: 'dev-arch'
  });
  drive.setAccessToken('tok', 3600);
  const mgr = new DebouncedSyncManager({ storageAdapter: storage, driveAdapter: drive });

  await drive.ensureFolderHierarchy();
  const cohortsFolderId = drive.folderCache.get('cohorts');
  files.set('drv-conflict-1', {
    id: 'drv-conflict-1',
    name: 'cohort-abc_conflict_dev-other.json',
    parents: [cohortsFolderId],
    mimeType: 'application/json',
    modifiedTime: '2026-12-25T16:08:20Z',
    trashed: false,
    content: '{"cohortId":"cohort-abc"}'
  });

  const pullRes = await mgr.pullRemoteChanges();
  assert.equal(pullRes.remoteConflictCount, 1);
  assert.equal(mgr.getStatus().conflicts.length, 1);
  assert.equal(mgr.getStatus().conflicts[0].conflictFilename, 'cohort-abc_conflict_dev-other.json');

  const archRes = await mgr.archiveAllConflicts();
  assert.equal(archRes.archived, 1);
  assert.equal(mgr.getStatus().conflicts.length, 0);

  const archiveFolder = Array.from(files.values()).find((f) => f.name === '_conflict_archive');
  assert.ok(archiveFolder, 'Expected _conflict_archive folder to be created');
  const movedFile = files.get('drv-conflict-1');
  assert.equal(movedFile.trashed, false);
  assert.deepEqual(movedFile.parents, [archiveFolder.id]);

  // Subsequent pull sees 0 conflicts in active business folders
  const pullRes2 = await mgr.pullRemoteChanges();
  assert.equal(pullRes2.remoteConflictCount, 0);
  assert.equal(mgr.getStatus().conflicts.length, 0);
});

test('markDirty suppresses onStateChange while unauthorized and emits when authorized', async () => {
  const storage = new IndexedDbStorageAdapter();
  await storage.init();
  const drive = new GoogleDriveAdapter({ clientId: 'cid.apps.googleusercontent.com' });
  let changes = 0;
  const mgr = new DebouncedSyncManager({
    storageAdapter: storage,
    driveAdapter: drive,
    debounceMs: 60000,
    onStateChange: () => {
      changes += 1;
    }
  });

  mgr.markDirty('recipes', 'rec-offline-1');
  assert.equal(changes, 0);
  assert.equal(mgr.getStatus().pendingCount, 1);

  drive.setAccessToken('tok', 3600);
  mgr.markDirty('recipes', 'rec-online-1');
  assert.equal(changes, 1);
  if (mgr.timer) {
    clearTimeout(mgr.timer);
    mgr.timer = null;
  }
});
