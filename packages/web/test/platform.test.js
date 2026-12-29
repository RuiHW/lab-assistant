import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  computeAndroidVersionCode,
  configureAndroidProject,
  patchAndroidManifestXml,
  patchAppBuildGradle
} from '../../../apps/mobile/scripts/configure-android.mjs';
import { prepareWebDist } from '../../../scripts/prepare-web-dist.mjs';
import { LabStore } from '../src/state/store.js';
import {
  DEFAULT_THEME_ID,
  THEME_CATALOG,
  getToggledThemeId,
  isDarkTheme,
  normalizeThemeId
} from '../src/utils/themes.js';
import { parseVisionCryoJson } from '../src/utils/vision-ai.js';
import {
  DEFAULT_SHORTCUTS,
  eventToShortcutCombo,
  findShortcutConflict,
  formatShortcutLabel,
  loadShortcuts,
  matchesShortcut,
  resetShortcuts,
  saveShortcuts
} from '../src/utils/shortcuts.js';
import {
  applyBatchFindReplace,
  applyBatchTissueType,
  createCryoBatchDraft,
  sortCoordsNaturally
} from '../src/utils/cryo-batch.js';
import {
  buildTodayWidgetSnapshot,
  syncAndroidTodayWidget
} from '../src/platform/android-widget.js';
import { CapacitorFsStorageAdapter } from '../src/platform/capacitor-storage.js';
import {
  NotificationManager,
  buildCageReminderSchedule,
  computeStepTimerNotification,
  validateReminderTime
} from '../src/platform/notifications.js';
import {
  authorizeNativePkce,
  clearPendingPkceSession,
  completePendingAndroidOAuthCallback,
  computeCodeChallenge,
  deriveAndroidRedirectUri,
  generateCodeVerifier,
  hasPendingPkceSession,
  refreshGoogleAccessToken,
  savePendingPkceSession
} from '../src/platform/oauth-pkce.js';
import {
  base64ToBytes,
  bytesToBase64,
  detectRuntime
} from '../src/platform/runtime.js';
import { createPlatformStorageAdapter } from '../src/platform/storage-factory.js';
import { TauriFsStorageAdapter } from '../src/platform/tauri-storage.js';
import {
  GoogleDriveAdapter,
  deriveGoogleClientIdFromReversed,
  hasCustomGoogleClientId,
  resolveGoogleClientId
} from '../src/storage/google-drive.js';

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

    assert.equal(computeAndroidVersionCode('1.3.2'), 10302);
    assert.equal(computeAndroidVersionCode('1.2.3'), 10203);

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
      `android {
    defaultConfig {
        versionCode 1
        versionName "1.0"
    }
    buildTypes {
        release {
            minifyEnabled false
        }
    }
}`,
      'utf8'
    );

    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    await configureAndroidProject(mobileDir, {
      reversedClientId: 'com.googleusercontent.apps.999-test',
      repoRoot,
      versionName: '1.3.2'
    });
    // Run twice to ensure idempotency
    await configureAndroidProject(mobileDir, {
      reversedClientId: 'com.googleusercontent.apps.999-test',
      repoRoot,
      versionName: '1.3.2'
    });

    const patchedManifest = await fs.readFile(path.join(manifestDir, 'AndroidManifest.xml'), 'utf8');
    assert.match(patchedManifest, /POST_NOTIFICATIONS/);
    assert.match(patchedManifest, /android\.permission\.CAMERA/);
    assert.match(patchedManifest, /com\.googleusercontent\.apps\.999-test/);
    assert.match(patchedManifest, /<queries>/);
    assert.match(patchedManifest, /android:launchMode="singleTask"/);
    assert.match(patchedManifest, /TodayWidgetProvider/);
    assert.match(patchedManifest, /lab_assistant\.oauth_schemes/);
    assert.equal(patchedManifest.match(/lab-assistant-oauth-schemes/g).length, 2); // open + close comment once

    const directManifest = patchAndroidManifestXml(
      '<manifest><application><activity android:name=".MainActivity"></activity></application></manifest>',
      { reversedClientId: 'com.googleusercontent.apps.888-direct' }
    );
    assert.match(directManifest, /com\.googleusercontent\.apps\.888-direct/);

    const patchedGradle = await fs.readFile(path.join(mobileDir, 'android/app/build.gradle'), 'utf8');
    assert.match(patchedGradle, /ANDROID_KEYSTORE_PATH/);
    assert.match(patchedGradle, /versionCode 10302/);
    assert.match(patchedGradle, /versionName "1\.3\.2"/);

    const directGradle = patchAppBuildGradle(
      'android { defaultConfig { versionCode 2\n versionName "0.2" } buildTypes { release { minifyEnabled false } } }',
      { versionName: '0.5.1', versionCode: 501 }
    );
    assert.match(directGradle, /versionCode 501/);
    assert.match(directGradle, /versionName "0\.5\.1"/);

    for (const rel of [
      'java/com/labassistant/app/MainActivity.java',
      'java/com/labassistant/app/LabAndroidPlugin.java',
      'java/com/labassistant/app/TodayWidgetProvider.java',
      'res/layout/widget_today.xml',
      'res/values-night/widget_colors.xml'
    ]) {
      const stat = await fs.stat(path.join(manifestDir, rel));
      assert.ok(stat.isFile(), `Expected copied native asset: ${rel}`);
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

function withMockLocalStorage(fn) {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const map = new Map();
  const mockStorage = {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    clear() {
      map.clear();
    }
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: mockStorage
  });
  return Promise.resolve()
    .then(() => fn(mockStorage))
    .finally(() => {
      if (prevDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
      } else {
        delete globalThis.localStorage;
      }
    });
}

test('authorizeNativePkce on Capacitor uses Chrome-first LabAndroid without Browser.close and supports cold-start recovery', async () => {
  await withMockLocalStorage(async () => {
    let browserCloseCalled = false;
    let openedAuthUrl = '';
    const listeners = new Map();

    const plugins = {
      Browser: {
        async open() {
          throw new Error('Should prefer LabAndroid.openOAuthBrowser when present');
        },
        async close() {
          browserCloseCalled = true;
        }
      },
      App: {
        addListener(name, cb) {
          listeners.set(name, cb);
          return { remove() { listeners.delete(name); } };
        }
      },
      LabAndroid: {
        addListener(name, cb) {
          listeners.set(name, cb);
          return { remove() { listeners.delete(name); } };
        },
        async openOAuthBrowser({ url }) {
          openedAuthUrl = url;
          assert.equal(hasPendingPkceSession(), true);
          const u = new URL(url);
          const state = u.searchParams.get('state');
          const redirectUri = u.searchParams.get('redirect_uri');
          setTimeout(() => {
            listeners.get('oauthCallback')?.({
              url: `${redirectUri}?code=android-code-777&state=${encodeURIComponent(state)}`
            });
          }, 10);
        }
      }
    };

    let exchangedBody = null;
    const fetchImpl = async (_url, init) => {
      exchangedBody = new URLSearchParams(init.body);
      return {
        ok: true,
        async json() {
          return { access_token: 'atk-android', expires_in: 3600, refresh_token: 'rtk-android' };
        }
      };
    };

    const res = await authorizeNativePkce({
      runtime: { platform: 'capacitor' },
      clientId: '999-test.apps.googleusercontent.com',
      plugins,
      fetchImpl,
      timeoutMs: 2000
    });

    assert.equal(browserCloseCalled, false);
    assert.match(openedAuthUrl, /^https:\/\/accounts\.google\.com/);
    assert.equal(exchangedBody.get('code'), 'android-code-777');
    assert.equal(res.accessToken, 'atk-android');
    assert.equal(res.refreshToken, 'rtk-android');
    assert.equal(hasPendingPkceSession(), false);

    // Cold-start recovery after HyperOS WebView kill
    savePendingPkceSession({
      state: 'cold-state-1',
      codeVerifier: 'verifier-abc',
      redirectUri: 'com.googleusercontent.apps.999-test:/oauth2redirect',
      clientId: '999-test.apps.googleusercontent.com',
      clientSecret: ''
    });
    assert.equal(hasPendingPkceSession(), true);
    const coldRes = await completePendingAndroidOAuthCallback(
      'com.googleusercontent.apps.999-test:/oauth2redirect?code=cold-code-99&state=cold-state-1',
      { fetchImpl }
    );
    assert.equal(coldRes.accessToken, 'atk-android');
    assert.equal(hasPendingPkceSession(), false);

    savePendingPkceSession({ state: 's2', codeVerifier: 'v2', redirectUri: 'r2', clientId: 'c2' });
    assert.equal(hasPendingPkceSession(), true);
    clearPendingPkceSession();
    assert.equal(hasPendingPkceSession(), false);
  });
});

test('authorizeNativePkce uses LabAndroid.runLoopbackOAuth when clientSecret is supplied on Capacitor', async () => {
  await withMockLocalStorage(async () => {
    let seenTemplate = '';
    let tokenParams = null;
    const plugins = {
      LabAndroid: {
        async runLoopbackOAuth({ authUrlTemplate }) {
          seenTemplate = authUrlTemplate;
          const u = new URL(authUrlTemplate.replace('__REDIRECT_URI__', 'http://127.0.0.1:43210/callback'));
          return {
            code: 'loopback-code-55',
            state: u.searchParams.get('state'),
            redirectUri: 'http://127.0.0.1:43210/callback'
          };
        }
      }
    };

    const res = await authorizeNativePkce({
      runtime: { platform: 'capacitor' },
      clientId: 'desktop-cid.apps.googleusercontent.com',
      clientSecret: 'mock-loopback-client-secret',
      plugins,
      fetchImpl: async (_url, init) => {
        tokenParams = new URLSearchParams(init.body);
        return {
          ok: true,
          async json() {
            return { access_token: 'atk-loop', expires_in: 3600, refresh_token: 'rtk-loop' };
          }
        };
      }
    });

    assert.match(seenTemplate, /__REDIRECT_URI__/);
    assert.equal(tokenParams.get('client_secret'), 'mock-loopback-client-secret');
    assert.equal(tokenParams.get('code'), 'loopback-code-55');
    assert.equal(res.accessToken, 'atk-loop');
  });
});

test('GoogleDriveAdapter persists and restores OAuth session on capacitor-fs across APK updates', async () => {
  await withMockLocalStorage(async () => {
    const metaMap = new Map();
    const storageAdapter = {
      backend: 'capacitor-fs',
      async put(collection, doc) {
        metaMap.set(`${collection}:${doc.key}`, doc);
        return doc;
      },
      async get(collection, key) {
        return metaMap.get(`${collection}:${key}`) || null;
      }
    };

    const drive1 = new GoogleDriveAdapter({
      clientId: '999-test.apps.googleusercontent.com',
      runtime: { platform: 'capacitor' }
    });
    drive1.setAccessToken('atk-1', 3600, 'rtk-persisted-across-updates');
    const saved = await drive1.persistSession(storageAdapter);
    assert.equal(saved, true);

    globalThis.localStorage.clear();
    const drive2 = new GoogleDriveAdapter({ runtime: { platform: 'capacitor' } });
    const restored = await drive2.restorePersistedSession(storageAdapter);
    assert.equal(restored, true);
    assert.equal(drive2.clientId, '999-test.apps.googleusercontent.com');
    assert.equal(drive2.refreshToken, 'rtk-persisted-across-updates');
    assert.equal(drive2.isAuthorized(), true);
  });
});

test('buildTodayWidgetSnapshot and syncAndroidTodayWidget generate 2x4 Xiaomi widget payload', async () => {
  const now = new Date('2026-12-16T09:15:00');
  const schedules = [
    {
      scheduleId: 's1',
      title: 'WB 实验',
      steps: [
        {
          stepId: 'st1',
          title: '一抗孵育',
          status: 'in_progress',
          scheduledDate: '2026-12-16',
          startedAt: new Date('2026-12-16T09:05:00').toISOString(),
          durationMinutes: 45
        },
        {
          stepId: 'st2',
          title: '二抗显影',
          status: 'pending',
          scheduledDate: '2026-12-16',
          durationMinutes: 60
        },
        {
          stepId: 'st3',
          title: '已完成封闭',
          status: 'done',
          scheduledDate: '2026-12-16',
          durationMinutes: 30
        },
        {
          stepId: 'st4',
          title: '次日复检',
          status: 'pending',
          scheduledDate: '2026-12-17',
          durationMinutes: 20
        }
      ]
    }
  ];
  const cohorts = [
    {
      cohortId: 'c1',
      name: 'KO-1',
      cages: [
        { cageId: 'C-02', nextCheckAt: '2026-12-17', checkPurpose: '称重' },
        { cageId: 'C-01', nextCheckAt: '2026-12-15', checkPurpose: '分笼' }
      ]
    }
  ];

  const snapshot = buildTodayWidgetSnapshot({ schedules, cohorts, now });
  assert.equal(snapshot.generatedDate, '2026-12-16');
  assert.equal(snapshot.updatedTime, '09:15');
  assert.equal(snapshot.activeTimer?.title, '一抗孵育');
  assert.equal(snapshot.activeTimer?.durationMinutes, 45);
  assert.equal(snapshot.cages.length, 2);
  assert.equal(snapshot.cages[0].cageId, 'C-01');
  assert.equal(snapshot.days['2026-12-16'].length, 2);
  assert.equal(snapshot.days['2026-12-17'].length, 1);

  assert.equal(
    await syncAndroidTodayWidget({ schedules, cohorts, runtime: { platform: 'web' }, now }),
    false
  );

  let sentPayload = null;
  const ok = await syncAndroidTodayWidget({
    schedules,
    cohorts,
    runtime: { platform: 'capacitor' },
    plugins: {
      LabAndroid: {
        async updateTodayWidget({ payloadJson }) {
          sentPayload = JSON.parse(payloadJson);
        }
      }
    },
    now
  });
  assert.equal(ok, true);
  assert.deepEqual(sentPayload, snapshot);
});

test('Rust ALLOWED_COLLECTIONS and MCP COLLECTIONS stay strictly in sync with web adapter COLLECTIONS', async () => {
  const { COLLECTIONS } = await import('../src/storage/adapter.js');
  const { COLLECTIONS: MCP_COLLECTIONS } = await import('../../mcp-server/src/storage.js');
  const libRsPath = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../apps/desktop/src-tauri/src/lib.rs');
  const libRs = await fs.readFile(libRsPath, 'utf8');
  const match = libRs.match(/const\s+ALLOWED_COLLECTIONS:\s*\[&str;\s*(\d+)\]\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(match, 'ALLOWED_COLLECTIONS array declaration not found in lib.rs');
  const declaredLen = Number(match[1]);
  const rustCols = Array.from(match[2].matchAll(/"([^"]+)"/g)).map((m) => m[1]);
  assert.equal(rustCols.length, declaredLen, 'Rust ALLOWED_COLLECTIONS length annotation mismatch');
  for (const col of COLLECTIONS) {
    assert.ok(rustCols.includes(col), `Rust ALLOWED_COLLECTIONS missing collection: ${col}`);
    assert.ok(MCP_COLLECTIONS.includes(col), `MCP COLLECTIONS missing collection: ${col}`);
  }
  assert.ok(rustCols.includes('meta'), 'Rust ALLOWED_COLLECTIONS must include meta');
});

test('buildTodayWidgetSnapshot includes active un-weaned breeding P14/P21 milestones when not already scheduled', () => {
  const now = new Date(2026, 11, 16, 9, 0, 0);
  const breedings = [
    {
      breedingId: 'b1',
      name: 'B6-Het-01',
      cageLabel: 'IVC-A1',
      status: 'active',
      tailSnipDays: 14,
      weanDays: 21,
      litters: [
        { litterId: 'l1', dob: '2026-12-02', tailSnipDate: '2026-12-16', weanDate: '2026-12-23', weaned: false, scheduleId: null },
        { litterId: 'l2', dob: '2026-12-01', tailSnipDate: '2026-12-15', weanDate: '2026-12-22', weaned: false, scheduleId: 'sched-linked' },
        { litterId: 'l3', dob: '2026-11-01', tailSnipDate: '2026-11-15', weanDate: '2026-11-22', weaned: true, scheduleId: null }
      ]
    }
  ];
  const schedules = [{ scheduleId: 'sched-linked', title: 'linked', steps: [] }];
  const snap = buildTodayWidgetSnapshot({ schedules, cohorts: [], breedings, now });
  assert.equal(snap.cages.length, 2);
  assert.match(snap.cages[0].checkPurpose, /P14 剪尾/);
  assert.match(snap.cages[1].checkPurpose, /P21 离乳/);
});

test('LabStore emits scoped channels for toast, modal, cmd, and general state updates', () => {
  const store = new LabStore();
  const seen = [];
  store.subscribe((_state, channel) => {
    seen.push(channel);
  });

  store.toast('Non-destructive toast', 'info');
  store.setState({ modal: { type: 'settings' } });
  store.setState({ commandPaletteOpen: true, commandQuery: 'abc' });
  store.setState({ activeTab: 'molecular' });

  assert.deepEqual(seen, ['toast', 'modal', 'cmd', 'all']);
});

test('buildTodayWidgetSnapshot skips cages already checked today with future nextCheckAt', () => {
  const now = new Date(2026, 11, 25, 9, 0, 0);
  const cohorts = [
    {
      cohortId: 'c1',
      name: 'Cohort A',
      cages: [
        { cageId: 'C-DONE', nextCheckAt: '2026-12-26', lastCheckedAt: '2026-12-25', checkPurpose: '已巡检' },
        { cageId: 'C-TMR', nextCheckAt: '2026-12-26', lastCheckedAt: '2026-12-24', checkPurpose: '明天巡检' },
        { cageId: 'C-DUE', nextCheckAt: '2026-12-25', lastCheckedAt: '2026-12-25', checkPurpose: '改回今天' }
      ]
    }
  ];
  const snap = buildTodayWidgetSnapshot({ schedules: [], cohorts, breedings: [], now });
  const ids = snap.cages.map((c) => c.cageId);
  assert.equal(ids.includes('C-DONE'), false);
  assert.equal(ids.includes('C-TMR'), true);
  assert.equal(ids.includes('C-DUE'), true);
});

test('themes catalog provides 7 themes defaulting to tongji-light with dark scheme toggle', () => {
  assert.equal(THEME_CATALOG.length, 7);
  assert.equal(DEFAULT_THEME_ID, 'tongji-light');
  assert.equal(normalizeThemeId('unknown'), 'tongji-light');
  assert.equal(normalizeThemeId('tongji-dark'), 'tongji-dark');
  assert.equal(isDarkTheme('tongji-light'), false);
  assert.equal(isDarkTheme('tongji-dark'), true);
  assert.equal(isDarkTheme('dark'), true);
  assert.equal(isDarkTheme('academic-violet'), false);
  assert.equal(isDarkTheme('warm-sepia'), false);
  assert.equal(getToggledThemeId('tongji-light'), 'tongji-dark');
  assert.equal(getToggledThemeId('tongji-dark'), 'tongji-light');
  assert.equal(getToggledThemeId('light'), 'dark');
});

test('parseVisionCryoJson parses fenced JSON, filters invalid coords, and preserves confidence', () => {
  const raw = '```json\n' + JSON.stringify({
    boxName: 'Liver-Box-1',
    storageZone: '-80℃',
    freezerName: 'F1',
    shelfRack: 'R2',
    rows: 9,
    cols: 9,
    slots: [
      { coord: 'A1', label: 'M-01 Liver', animalId: 'M-01', tissueType: '肝脏', confidence: 0.92 },
      { coord: 'b2', label: 'M-02?', tissueType: '血清', confidence: 0.52 },
      { coord: 'Z99', label: 'Invalid', tissueType: 'RNA' },
      { coord: 'C1', label: '', tissueType: '', animalId: '' }
    ]
  }) + '\n```';
  const parsed = parseVisionCryoJson(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.boxName, 'Liver-Box-1');
  assert.equal(parsed.storageZone, '-80℃');
  assert.equal(parsed.count, 2);
  assert.equal(parsed.slots.A1.confidence, 0.92);
  assert.equal(parsed.slots.B2.confidence, 0.52);
  assert.equal(parsed.slots.Z99, undefined);
  assert.equal(parsed.slots.C1, undefined);

  const bad = parseVisionCryoJson('not json at all');
  assert.equal(bad.ok, false);
});

test('deriveGoogleClientIdFromReversed and resolveGoogleClientId honor custom override with default fallback', async () => {
  assert.equal(
    deriveGoogleClientIdFromReversed('com.googleusercontent.apps.123456-abc'),
    '123456-abc.apps.googleusercontent.com'
  );
  assert.equal(
    deriveGoogleClientIdFromReversed('com.googleusercontent.apps.123456-abc:/oauth2redirect'),
    '123456-abc.apps.googleusercontent.com'
  );
  assert.equal(
    deriveGoogleClientIdFromReversed('789-xyz.apps.googleusercontent.com'),
    '789-xyz.apps.googleusercontent.com'
  );
  assert.equal(deriveGoogleClientIdFromReversed(''), '');
  assert.equal(deriveGoogleClientIdFromReversed('com.labassistant.app'), '');

  const prevCfg = globalThis.__LAB_CONFIG__;
  const prevWin = globalThis.window;
  try {
    await withMockLocalStorage(async () => {
      globalThis.window = { localStorage: globalThis.localStorage };
      globalThis.__LAB_CONFIG__ = { googleClientId: 'builtin-default.apps.googleusercontent.com' };

      assert.equal(hasCustomGoogleClientId(), false);
      assert.equal(resolveGoogleClientId(), 'builtin-default.apps.googleusercontent.com');

      const adapter = new GoogleDriveAdapter({ runtime: { platform: 'capacitor' } });
      assert.equal(adapter.clientId, 'builtin-default.apps.googleusercontent.com');

      adapter.setClientId('custom-override.apps.googleusercontent.com');
      assert.equal(hasCustomGoogleClientId(), true);
      assert.equal(adapter.clientId, 'custom-override.apps.googleusercontent.com');
      assert.equal(resolveGoogleClientId(), 'custom-override.apps.googleusercontent.com');

      adapter.setClientId('');
      assert.equal(hasCustomGoogleClientId(), false);
      assert.equal(adapter.clientId, 'builtin-default.apps.googleusercontent.com');
    });
  } finally {
    if (prevCfg === undefined) delete globalThis.__LAB_CONFIG__;
    else globalThis.__LAB_CONFIG__ = prevCfg;
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
});

test('prepareWebDist emits privacy.html, .nojekyll, and injects window.__LAB_CONFIG__ only when configured', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lab-pages-config-test-'));
  try {
    const plainOut = path.join(tmpDir, 'plain');
    const plainRes = await prepareWebDist(plainOut);
    assert.equal(plainRes.hasBuiltInGoogleConfig, false);
    const plainHtml = await fs.readFile(path.join(plainOut, 'index.html'), 'utf8');
    assert.equal(plainHtml.includes('window.__LAB_CONFIG__'), false);
    assert.match(plainHtml, /privacy\.html/);

    const privacy = await fs.readFile(path.join(plainOut, 'privacy.html'), 'utf8');
    assert.match(privacy, /Google API Services User Data Policy/);
    assert.match(privacy, /drive\.file/);
    await fs.stat(path.join(plainOut, '.nojekyll'));

    const sw = await fs.readFile(path.join(plainOut, 'sw.js'), 'utf8');
    assert.match(sw, /lab-assistant-dist-v11/);
    assert.match(sw, /\.\/privacy\.html/);

    const ciOut = path.join(tmpDir, 'ci');
    const ciRes = await prepareWebDist(ciOut, {
      reversedClientId: 'com.googleusercontent.apps.555-ci'
    });
    assert.equal(ciRes.hasBuiltInGoogleConfig, true);
    const ciHtml = await fs.readFile(path.join(ciOut, 'index.html'), 'utf8');
    assert.match(ciHtml, /window\.__LAB_CONFIG__=\{"googleClientId":"555-ci\.apps\.googleusercontent\.com"\};/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('cryo-batch helpers sort naturally, fix typos via find/replace (full & scoped), and bulk update tissueType', () => {
  assert.deepEqual(sortCoordsNaturally(['A10', 'A2', 'B1', 'A1']), ['A1', 'A2', 'A10', 'B1']);

  const draft = createCryoBatchDraft({
    boxId: 'box-1',
    slots: {
      A1: { coord: 'A1', label: 's91-Liver', tissueType: '肝脏', animalId: 'M-1', notes: 'n1', status: 'stored', confidence: 0.5 },
      A2: { coord: 'A2', label: 's91-Serum', tissueType: '血清', animalId: 'M-2', notes: 's91 note', status: 'used', confidence: 0.6 },
      B1: { coord: 'B1', label: 'Ctrl', tissueType: '肝脏', animalId: '', notes: '', status: 'stored', confidence: 1 }
    }
  });
  assert.deepEqual(Object.keys(draft.rows), ['A1', 'A2', 'B1']);

  const allSlots = {
    A1: { label: 's91-Liver', tissueType: '肝脏', notes: 'n1', confidence: 0.5 },
    A2: { label: 's91-Serum', tissueType: '血清', notes: 's91 note', confidence: 0.6 },
    B1: { label: 'Ctrl', tissueType: '肝脏', notes: '', confidence: 1 }
  };

  // Scoped find/replace updates only A1 and resets confidence to 1
  const scoped = applyBatchFindReplace(allSlots, {
    findText: 's91',
    replaceText: 's1',
    coords: ['A1'],
    fields: ['label', 'notes']
  });
  assert.equal(scoped.replacedCount, 1);
  assert.equal(scoped.nextSlots.A1.label, 's1-Liver');
  assert.equal(scoped.nextSlots.A1.confidence, 1);
  assert.equal(scoped.nextSlots.A2.label, 's91-Serum');
  assert.equal(scoped.nextSlots.A2.confidence, 0.6);

  // Full find/replace across all coords and fields
  const full = applyBatchFindReplace(allSlots, {
    findText: 's91',
    replaceText: 's1',
    fields: ['label', 'notes']
  });
  assert.equal(full.replacedCount, 2);
  assert.equal(full.nextSlots.A1.label, 's1-Liver');
  assert.equal(full.nextSlots.A2.label, 's1-Serum');
  assert.equal(full.nextSlots.A2.notes, 's1 note');
  assert.equal(full.nextSlots.A2.confidence, 1);

  // Bulk tissueType update (full + scoped, counting only changed rows)
  const tissueAll = applyBatchTissueType(allSlots, { tissueType: '肝脏' });
  assert.equal(tissueAll.updatedCount, 1);
  assert.equal(tissueAll.nextSlots.A2.tissueType, '肝脏');
  assert.equal(tissueAll.nextSlots.A2.confidence, 1);
  assert.equal(tissueAll.nextSlots.A1.confidence, 0.5);

  const tissueScoped = applyBatchTissueType(allSlots, { tissueType: '脑组织', coords: ['A1', 'B1'] });
  assert.equal(tissueScoped.updatedCount, 2);
  assert.equal(tissueScoped.nextSlots.A1.tissueType, '脑组织');
  assert.equal(tissueScoped.nextSlots.A2.tissueType, '血清');
  assert.equal(tissueScoped.nextSlots.B1.tissueType, '脑组织');
});

test('LabStore.batchSaveCryoSlots persists updates/removals and reloads only the biobank collection', async () => {
  const mem = new Map();
  const listCalls = [];
  const boxId = 'box-batch-1';
  mem.set(`biobank/${boxId}`, {
    boxId,
    name: 'Batch Box',
    storageZone: '-80℃',
    freezerName: '1号 -80℃',
    shelfRack: '上层',
    freezerLocation: '-80℃ / 1号 -80℃ / 上层',
    rows: 9,
    cols: 9,
    specLabel: '9×9',
    slots: {
      A1: { sampleId: 'smp-1', coord: 'A1', label: 's91-A1', tissueType: '肝脏', animalId: null, harvestDate: '2026-12-20', color: '#3F6F58', status: 'stored', notes: '' },
      A2: { sampleId: 'smp-2', coord: 'A2', label: 's91-A2', tissueType: '血清', animalId: null, harvestDate: '2026-12-20', color: '#3F6F58', status: 'stored', notes: '' }
    }
  });

  const adapter = {
    async list(col) {
      listCalls.push(col);
      return Array.from(mem.entries())
        .filter(([k]) => k.startsWith(`${col}/`))
        .map(([, v]) => JSON.parse(JSON.stringify(v)));
    },
    async get(col, id) {
      const v = mem.get(`${col}/${id}`);
      return v ? JSON.parse(JSON.stringify(v)) : null;
    },
    async put(col, entity) {
      const id = entity.boxId || entity.id || entity.key;
      mem.set(`${col}/${id}`, JSON.parse(JSON.stringify(entity)));
      return entity;
    },
    async delete(col, id) {
      mem.delete(`${col}/${id}`);
    },
    async listMedia() {
      return [];
    },
    async clearAll() {
      mem.clear();
    }
  };

  const store = new LabStore();
  store.adapter = adapter;
  await store.reloadAll();
  listCalls.length = 0;

  const draft = createCryoBatchDraft(store.state.biobank[0]);
  draft.rows.A1.label = 's1-A1-Fixed';
  draft.rows.A1.tissueType = '脑组织';
  draft.rows.A1.status = 'used';
  delete draft.rows.A2;
  draft.removed = ['A2'];
  store.state.cryoBatchDraft = draft;

  const ok = await store.batchSaveCryoSlots(boxId, draft.rows, draft.removed);
  assert.equal(ok, true);
  assert.equal(store.state.cryoBatchDraft, null);
  assert.deepEqual(listCalls, ['biobank']);

  const savedBox = store.state.biobank.find((b) => b.boxId === boxId);
  assert.equal(savedBox.slots.A1.label, 's1-A1-Fixed');
  assert.equal(savedBox.slots.A1.tissueType, '脑组织');
  assert.equal(savedBox.slots.A1.status, 'used');
  assert.equal(savedBox.slots.A2, undefined);
});

test('LabStore.navigateBack steps out of CryoBox grid -> spatial -> hub on mobile and grid -> spatial only on desktop', () => {
  const store = new LabStore();

  // Mobile mode: Biobank 2-step back (grid -> spatial -> hub -> false), plus Animals/Molecular subpage -> hub
  store.state.isMobileViewport = true;
  store.state.activeTab = 'biobank';
  store.state.biobankSubTab = 'cryobox';
  store.state.biobankViewMode = 'grid';
  store.state.cryoBoxDisplayMode = 'table';
  store.state.cryoBatchDraft = { boxId: 'b1', rows: {}, removed: [], dirty: true };
  assert.equal(store.navigateBack(), true);
  assert.equal(store.state.biobankViewMode, 'spatial');
  assert.equal(store.state.cryoBoxDisplayMode, 'grid');
  assert.equal(store.state.cryoBatchDraft, null);
  assert.equal(store.navigateBack(), true);
  assert.equal(store.state.biobankSubTab, 'hub');
  assert.equal(store.navigateBack(), false);

  store.state.activeTab = 'animals';
  store.state.animalsSubTab = 'breeding';
  assert.equal(store.navigateBack(), true);
  assert.equal(store.state.animalsSubTab, 'hub');
  assert.equal(store.navigateBack(), false);

  store.state.activeTab = 'molecular';
  store.state.molecularSubTab = 'qpcr';
  assert.equal(store.navigateBack(), true);
  assert.equal(store.state.molecularSubTab, 'hub');
  assert.equal(store.navigateBack(), false);

  store.state.activeTab = 'today';
  assert.equal(store.navigateBack(), false);

  // Desktop mode: setViewportMode(false) converts 'hub' subtabs to defaults; navigateBack leaves grid -> spatial then returns false
  store.state.animalsSubTab = 'hub';
  store.state.molecularSubTab = 'hub';
  store.state.biobankSubTab = 'hub';
  store.setViewportMode(false);
  assert.equal(store.state.isMobileViewport, false);
  assert.equal(store.state.animalsSubTab, 'cohorts');
  assert.equal(store.state.molecularSubTab, 'gel');
  assert.equal(store.state.biobankSubTab, 'cryobox');

  store.state.activeTab = 'biobank';
  store.state.biobankSubTab = 'cryobox';
  store.state.biobankViewMode = 'grid';
  assert.equal(store.navigateBack(), true);
  assert.equal(store.state.biobankViewMode, 'spatial');
  assert.equal(store.navigateBack(), false);
  assert.equal(store.state.biobankSubTab, 'cryobox');
});

test('shortcuts utility resolves event.code (incl. macOS Alt+Digit), detects conflicts, persists, and formats labels', () => {
  assert.equal(DEFAULT_SHORTCUTS.length, 9);

  // macOS Option+1 sends key='¡' while code='Digit1'
  assert.equal(eventToShortcutCombo({ altKey: true, key: '¡', code: 'Digit1' }), 'Alt+1');
  assert.equal(eventToShortcutCombo({ ctrlKey: true, key: 'k', code: 'KeyK' }), 'Mod+K');
  assert.equal(eventToShortcutCombo({ metaKey: true, key: ',', code: 'Comma' }), 'Mod+,');
  assert.equal(eventToShortcutCombo({ key: 'Escape', code: 'Escape' }), 'Escape');
  assert.equal(eventToShortcutCombo({ key: 'Shift', code: 'ShiftLeft' }), '');

  assert.equal(matchesShortcut({ altKey: true, key: '™', code: 'Digit2' }, { combo: 'Alt+2', enabled: true }), true);
  assert.equal(matchesShortcut({ altKey: true, key: '™', code: 'Digit2' }, { combo: 'Alt+2', enabled: false }), false);

  assert.equal(formatShortcutLabel('Mod+K', true), '⌘K');
  assert.equal(formatShortcutLabel('Mod+K', false), 'Ctrl+K');
  assert.equal(formatShortcutLabel('Alt+2', true), '⌥2');
  assert.equal(formatShortcutLabel('Escape', false), 'Esc');

  const lsMem = new Map();
  const prevLS = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (lsMem.has(k) ? lsMem.get(k) : null),
    setItem: (k, v) => lsMem.set(k, String(v)),
    removeItem: (k) => lsMem.delete(k)
  };
  try {
    const saved = saveShortcuts({ new_schedule: { combo: 'Shift+N', enabled: true } });
    assert.equal(saved.new_schedule.combo, 'Shift+N');
    const loaded = loadShortcuts();
    assert.equal(loaded.new_schedule.combo, 'Shift+N');
    assert.equal(findShortcutConflict(loaded, 'open_search', 'Shift+N')?.id, 'new_schedule');
    assert.equal(findShortcutConflict(loaded, 'new_schedule', 'Shift+N'), null);
    const reset = resetShortcuts();
    assert.equal(reset.new_schedule.combo, 'N');
    assert.equal(loadShortcuts().new_schedule.combo, 'N');
  } finally {
    globalThis.localStorage = prevLS;
  }
});

test('LabStore.autoArchiveExpiredSchedules archives expired range schedules and toggleScheduleArchived keeps them restored', async () => {
  const mem = new Map();
  const key = (c, id) => `${c}::${id}`;
  const adapter = {
    async list(c) {
      return [...mem.entries()]
        .filter(([k]) => k.startsWith(`${c}::`))
        .map(([, v]) => structuredClone(v));
    },
    async get(c, id) {
      return mem.has(key(c, id)) ? structuredClone(mem.get(key(c, id))) : null;
    },
    async put(c, doc) {
      const id = doc.scheduleId || doc.id || 'x';
      mem.set(key(c, id), structuredClone(doc));
      return doc;
    },
    async delete(c, id) {
      mem.delete(key(c, id));
    },
    async clearAll() {
      mem.clear();
    }
  };
  mem.set(
    key('schedules', 'sched-exp-1'),
    {
      scheduleId: 'sched-exp-1',
      title: '历史过期排期',
      startDate: '2026-01-01',
      endDate: '2026-01-03',
      color: '#1E5A94',
      archived: false,
      archivedAt: null,
      autoArchiveDisabled: false,
      status: 'active',
      steps: []
    }
  );

  const store = new LabStore();
  store.adapter = adapter;

  await store.reloadCollections(['schedules']);
  assert.equal(store.state.schedules[0].archived, true);
  assert.ok(store.state.schedules[0].archivedAt);

  const restoredOk = await store.toggleScheduleArchived('sched-exp-1', false);
  assert.equal(restoredOk, true);
  assert.equal(store.state.schedules[0].archived, false);
  assert.equal(store.state.schedules[0].autoArchiveDisabled, true);

  // Reloading must NOT re-archive after explicit user restore
  await store.reloadCollections(['schedules']);
  assert.equal(store.state.schedules[0].archived, false);
  assert.equal(store.state.schedules[0].autoArchiveDisabled, true);
});


