import test from 'node:test';
import assert from 'node:assert/strict';

import { IndexedDbStorageAdapter } from '../src/storage/adapter.js';
import { DebouncedSyncManager, GoogleDriveAdapter } from '../src/storage/google-drive.js';

function createMockDriveFetch() {
  const files = new Map(); // id -> { id, name, parents, mimeType, modifiedTime, content }
  let seq = 1;

  const findByQuery = (q) => {
    const list = Array.from(files.values());
    const nameMatch = /name = '([^']+)'/.exec(q);
    const parentMatch = /'([^']+)' in parents/.exec(q);
    const folderOnly = q.includes("mimeType = 'application/vnd.google-apps.folder'");
    return list.filter((f) => {
      if (nameMatch && f.name !== nameMatch[1]) return false;
      if (parentMatch && !(f.parents || []).includes(parentMatch[1])) return false;
      if (folderOnly && f.mimeType !== 'application/vnd.google-apps.folder') return false;
      return true;
    });
  };

  const jsonRes = (obj) => ({
    ok: true,
    status: 200,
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

    if (method === 'GET' && u.pathname === '/drive/v3/files') {
      const q = decodeURIComponent(u.searchParams.get('q') || '');
      return jsonRes({ files: findByQuery(q) });
    }

    if (method === 'GET' && u.pathname.startsWith('/drive/v3/files/') && u.searchParams.get('alt') === 'media') {
      const id = u.pathname.split('/').pop();
      const f = files.get(id);
      return jsonRes(JSON.parse(f.content));
    }

    if (method === 'POST' && u.pathname === '/drive/v3/files') {
      const meta = JSON.parse(opts.body);
      const id = `drv-${seq++}`;
      const rec = { id, ...meta, modifiedTime: `2026-12-15T10:00:0${seq}Z` };
      files.set(id, rec);
      return jsonRes(rec);
    }

    if (method === 'POST' && u.pathname === '/upload/drive/v3/files') {
      const { meta, content } = await parseMultipart(opts.body);
      const id = `drv-${seq++}`;
      const rec = { id, ...meta, content, modifiedTime: `2026-12-15T10:01:0${seq}Z` };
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
        modifiedTime: `2026-12-15T10:02:0${seq++}Z`
      };
      files.set(id, updated);
      return jsonRes(updated);
    }

    throw new Error(`Unhandled mock Drive request: ${method} ${url}`);
  };

  return { fetchImpl, files };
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
