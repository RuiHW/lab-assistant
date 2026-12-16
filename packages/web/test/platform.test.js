import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { configureAndroidProject } from '../../../apps/mobile/scripts/configure-android.mjs';
import { prepareWebDist } from '../../../scripts/prepare-web-dist.mjs';
import { CapacitorFsStorageAdapter } from '../src/platform/capacitor-storage.js';
import {
  NotificationManager,
  buildCageReminderSchedule,
  computeStepTimerNotification,
  validateReminderTime
} from '../src/platform/notifications.js';
import {
  authorizeNativePkce,
  computeCodeChallenge,
  deriveAndroidRedirectUri,
  generateCodeVerifier,
  refreshGoogleAccessToken
} from '../src/platform/oauth-pkce.js';
import {
  base64ToBytes,
  bytesToBase64,
  detectRuntime
} from '../src/platform/runtime.js';
import { createPlatformStorageAdapter } from '../src/platform/storage-factory.js';
import { TauriFsStorageAdapter } from '../src/platform/tauri-storage.js';

test('detectRuntime accurately distinguishes Tauri, Capacitor, and Web/PWA + base64 roundtrip', () => {
  assert.equal(detectRuntime(null).platform, 'web');
  assert.equal(detectRuntime({ __TAURI_INTERNALS__: { invoke: () => {} } }).platform, 'tauri');
  assert.equal(detectRuntime({ Capacitor: { isNativePlatform: () => true } }).platform, 'capacitor');

  const raw = Uint8Array.from([0, 1, 127, 128, 255, 65, 66, 67]);
  const b64 = bytesToBase64(raw);
  assert.deepEqual(base64ToBytes(b64), raw);
});

test('TauriFsStorageAdapter & createPlatformStorageAdapter route through Tauri invoke', async () => {
  const mem = new Map();
  const mediaMem = new Map();
  const mockInvoke = async (cmd, args = {}) => {
    if (cmd === 'get_data_dir') return '/Users/test/GoogleDrive/LabAssistant';
    if (cmd === 'pick_data_dir') return '/Users/test/PickedLab';
    if (cmd === 'get_mcp_config_snippet') return '{"mcpServers":{}}';
    if (cmd === 'fs_put_entity') {
      mem.set(`${args.collection}/${args.id}`, args.entity);
      return true;
    }
    if (cmd === 'fs_get_entity') return mem.get(`${args.collection}/${args.id}`) || null;
    if (cmd === 'fs_list_collection') {
      return Array.from(mem.entries())
        .filter(([k]) => k.startsWith(`${args.collection}/`))
        .map(([, v]) => v);
    }
    if (cmd === 'fs_delete_entity') return mem.delete(`${args.collection}/${args.id}`);
    if (cmd === 'fs_put_media') {
      mediaMem.set(args.mediaId, { base64Data: args.base64Data, meta: args.meta });
      return true;
    }
    if (cmd === 'fs_get_media') return mediaMem.get(args.mediaId) || null;
    if (cmd === 'fs_list_media') return Array.from(mediaMem.values()).map((m) => m.meta);
    if (cmd === 'fs_delete_media') return mediaMem.delete(args.mediaId);
    if (cmd === 'fs_clear_all') {
      mem.clear();
      mediaMem.clear();
      return true;
    }
    return null;
  };

  const { runtime, adapter } = createPlatformStorageAdapter({
    win: { __TAURI_INTERNALS__: { invoke: mockInvoke } }
  });
  assert.equal(runtime.platform, 'tauri');
  assert.ok(adapter instanceof TauriFsStorageAdapter);

  const info = await adapter.init();
  assert.equal(info.backend, 'tauri-fs');
  assert.equal(info.dataDir, '/Users/test/GoogleDrive/LabAssistant');

  await adapter.put('cohorts', { cohortId: 'c1', name: 'C57', strain: 'C57BL/6J', modelingMethod: 'WT', cages: [], animals: [] });
  await adapter.put('dilutions', { dilutionId: 'd1', title: 'sgRNA dil', targetConc: 50, targetUnit: 'ng/µL', items: [] });
  assert.equal((await adapter.list('cohorts')).length, 1);
  assert.equal((await adapter.get('cohorts', 'c1')).name, 'C57');
  assert.equal((await adapter.list('dilutions')).length, 1);
  assert.equal((await adapter.get('dilutions', 'd1')).title, 'sgRNA dil');

  await adapter.putMedia({
    mediaId: 'med-1',
    name: 'gel.png',
    bytes: Uint8Array.from([137, 80, 78, 71]),
    width: 100,
    height: 100
  });
  const gotMedia = await adapter.getMedia('med-1');
  assert.equal(gotMedia.name, 'gel.png');
  assert.equal(gotMedia.blob.size, 4);

  const picked = await adapter.pickDataDir();
  assert.equal(picked, '/Users/test/PickedLab');
});

test('CapacitorFsStorageAdapter reads/writes JSON shards and binary media files cleanly', async () => {
  const files = new Map();
  const mockFs = {
    async mkdir() {},
    async readdir({ path: dirPath }) {
      const prefix = `${dirPath}/`;
      const names = [];
      for (const k of files.keys()) {
        if (k.startsWith(prefix)) {
          const rest = k.slice(prefix.length);
          if (!rest.includes('/')) names.push({ name: rest });
        }
      }
      return { files: names };
    },
    async readFile({ path: p }) {
      if (!files.has(p)) throw new Error('ENOENT');
      return { data: files.get(p) };
    },
    async writeFile({ path: p, data }) {
      files.set(p, data);
    },
    async deleteFile({ path: p }) {
      files.delete(p);
    }
  };

  const adapter = new CapacitorFsStorageAdapter({ plugins: { Filesystem: mockFs } });
  const info = await adapter.init();
  assert.equal(info.backend, 'capacitor-fs');
  assert.equal(info.persistent, true);

  await adapter.put('biobank', { boxId: 'b1', name: 'Box1', freezerLocation: '-80', rows: 9, cols: 9, slots: {} });
  await adapter.put('dilutions', { dilutionId: 'd-cap', title: 'Primer dil', targetConc: 10, targetUnit: 'µM', items: [] });
  const listed = await adapter.list('biobank');
  assert.equal(listed.length, 1);
  assert.equal(listed[0].boxId, 'b1');
  assert.equal((await adapter.list('dilutions')).length, 1);

  await adapter.putMedia({
    mediaId: 'gel-cap',
    name: 'phone-photo.jpg',
    bytes: Uint8Array.from([1, 2, 3, 4, 5]),
    mimeType: 'image/jpeg'
  });
  const med = await adapter.getMedia('gel-cap');
  assert.equal(med.name, 'phone-photo.jpg');
  assert.equal(med.blob.size, 5);
});

test('NotificationManager validates 09:00 default/custom reminder time and schedules Capacitor alerts', async () => {
  assert.equal(validateReminderTime('bad'), '09:00');
  assert.equal(validateReminderTime('8:5'), '09:00');
  assert.equal(validateReminderTime('8:05'), '08:05');

  const now = new Date('2026-12-15T07:30:00');
  const cohorts = [
    {
      cohortId: 'c1',
      name: 'HFD',
      cages: [
        { cageId: 'C1-A', nextCheckAt: '2026-12-15', checkPurpose: '换垫料' },
        { cageId: 'C1-B', nextCheckAt: '2026-12-16', checkPurpose: '测状态' }
      ]
    }
  ];
  const plan = buildCageReminderSchedule(cohorts, { reminderTime: '09:00', now });
  assert.equal(plan.dueNowCount, 1);
  assert.equal(plan.scheduled.length, 2);
  assert.equal(plan.scheduled[0].fireAt.getHours(), 9);
  assert.equal(plan.scheduled[0].fireAt.getMinutes(), 0);

  const stepItem = computeStepTimerNotification(
    { scheduleId: 's1' },
    { stepId: 'st1', title: '孵育', status: 'in_progress', startedAt: now.toISOString(), durationMinutes: 30 },
    now.getTime()
  );
  assert.ok(stepItem && stepItem.id >= 10000);

  let scheduledNotifications = [];
  let createdChannels = [];
  const metaStore = new Map();
  const mgr = new NotificationManager({
    storageAdapter: {
      get: async (_c, k) => metaStore.get(k) || null,
      put: async (_c, v) => {
        metaStore.set(v.key, v);
        return v;
      }
    },
    runtime: { platform: 'capacitor', isNative: true, isDesktop: false, isMobile: true },
    plugins: {
      LocalNotifications: {
        createChannel: async (ch) => createdChannels.push(ch.id),
        requestPermissions: async () => ({ display: 'granted' }),
        checkPermissions: async () => ({ display: 'granted' }),
        getPending: async () => ({ notifications: [] }),
        cancel: async () => {},
        schedule: async ({ notifications }) => {
          scheduledNotifications = notifications;
        }
      }
    }
  });

  await mgr.requestPermission();
  assert.deepEqual(createdChannels.sort(), ['lab-cages', 'lab-timers']);

  await mgr.savePrefs({ cageReminderTime: '08:15', timerAlerts: true, cageAlerts: true });
  await mgr.syncAllReminders(
    {
      cohorts,
      schedules: [
        {
          scheduleId: 's1',
          steps: [{ stepId: 'st1', title: '孵育', status: 'in_progress', startedAt: now.toISOString(), durationMinutes: 30 }]
        }
      ]
    },
    now
  );
  assert.equal(scheduledNotifications.length, 3); // 1 step timer + 2 cage dates
  assert.equal(scheduledNotifications[1].schedule.at.getHours(), 8);
  assert.equal(scheduledNotifications[1].schedule.at.getMinutes(), 15);
});

test('OAuth PKCE handles verifier, Desktop Loopback, Android redirect URI, and refresh token', async () => {
  const verifier = generateCodeVerifier();
  const challenge = await computeCodeChallenge(verifier);
  assert.ok(verifier.length >= 32);
  assert.ok(challenge.length >= 32);
  assert.equal(
    deriveAndroidRedirectUri('12345-abc.apps.googleusercontent.com'),
    'com.googleusercontent.apps.12345-abc:/oauth2redirect'
  );

  // Desktop loopback PKCE
  let tokenBody = '';
  const deskToken = await authorizeNativePkce({
    runtime: { platform: 'tauri' },
    clientId: 'desk-id.apps.googleusercontent.com',
    clientSecret: 'desk-sec',
    scope: 'https://www.googleapis.com/auth/drive.file',
    invoke: async (cmd, args) => {
      assert.equal(cmd, 'run_google_oauth_loopback');
      const u = new URL(args.authUrlTemplate.replace('__REDIRECT_URI__', 'http://127.0.0.1:4444/oauth2callback'));
      return {
        code: 'auth-code-123',
        state: u.searchParams.get('state'),
        redirectUri: 'http://127.0.0.1:4444/oauth2callback'
      };
    },
    fetchImpl: async (_url, opts) => {
      tokenBody = opts.body;
      return new Response(
        JSON.stringify({ access_token: 'acc-1', refresh_token: 'ref-1', expires_in: 3600 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
  });
  assert.equal(deskToken.accessToken, 'acc-1');
  assert.equal(deskToken.refreshToken, 'ref-1');
  assert.match(tokenBody, /code_verifier=/);

  const refreshed = await refreshGoogleAccessToken({
    clientId: 'desk-id.apps.googleusercontent.com',
    clientSecret: 'desk-sec',
    refreshToken: 'ref-1',
    fetchImpl: async () =>
      new Response(JSON.stringify({ access_token: 'acc-2', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
  });
  assert.equal(refreshed.accessToken, 'acc-2');
});

test('prepareWebDist & configureAndroidProject bundle dist/web and patch Android manifest/gradle idempotently', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lab-crossplat-test-'));
  try {
    const webOut = path.join(tmpDir, 'dist-web');
    const prep = await prepareWebDist(webOut);
    assert.ok(prep.moduleCount >= 30);
    const html = await fs.readFile(path.join(webOut, 'index.html'), 'utf8');
    assert.match(html, /app\.bundle\.js/);
    const bundleJs = await fs.readFile(path.join(webOut, 'app.bundle.js'), 'utf8');
    for (const forbidden of [
      'cohort-c57-hfd',
      'rec-pbs-10x',
      'gelnote-load-demo',
      'createDemoDataset',
      '重置演示数据',
      'Dcst2',
      'AGCACTGAGGCAGTAAAAGC',
      'TSM20261202'
    ]) {
      assert.equal(bundleJs.includes(forbidden), false, `Bundle must not include forbidden string: ${forbidden}`);
    }

    const mobileDir = path.join(tmpDir, 'mobile');
    const manifestDir = path.join(mobileDir, 'android/app/src/main');
    await fs.mkdir(manifestDir, { recursive: true });
    await fs.writeFile(
      path.join(manifestDir, 'AndroidManifest.xml'),
      `<manifest><application><activity android:name=".MainActivity"></activity></application></manifest>`,
      'utf8'
    );
    await fs.writeFile(
      path.join(mobileDir, 'android/app/build.gradle'),
      `android { buildTypes { release { minifyEnabled false } } }`,
      'utf8'
    );

    await configureAndroidProject(mobileDir, {
      reversedClientId: 'com.googleusercontent.apps.999-test',
      repoRoot: path.resolve(import.meta.dirname, '../../..')
    });
    // Run twice to ensure idempotency
    await configureAndroidProject(mobileDir, {
      reversedClientId: 'com.googleusercontent.apps.999-test',
      repoRoot: path.resolve(import.meta.dirname, '../../..')
    });

    const patchedManifest = await fs.readFile(path.join(manifestDir, 'AndroidManifest.xml'), 'utf8');
    assert.match(patchedManifest, /POST_NOTIFICATIONS/);
    assert.match(patchedManifest, /android\.permission\.CAMERA/);
    assert.match(patchedManifest, /com\.googleusercontent\.apps\.999-test/);
    assert.equal(patchedManifest.match(/lab-assistant-oauth-schemes/g).length, 2); // open + close comment once

    const patchedGradle = await fs.readFile(path.join(mobileDir, 'android/app/build.gradle'), 'utf8');
    assert.match(patchedGradle, /ANDROID_KEYSTORE_PATH/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
