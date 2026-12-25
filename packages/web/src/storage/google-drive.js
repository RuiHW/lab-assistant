import { COLLECTIONS, ID_FIELDS } from './adapter.js';
import { detectRuntime, getCapacitorPlugins, getTauriInvoke } from '../platform/runtime.js';
import {
  authorizeNativePkce,
  completePendingAndroidOAuthCallback,
  refreshGoogleAccessToken
} from '../platform/oauth-pkce.js';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const ROOT_FOLDER_NAME = 'LabAssistant';
export const SUBFOLDERS = [...COLLECTIONS, 'media'];

const LS_CLIENT_ID_KEY = 'lab_google_client_id';
const LS_CLIENT_SECRET_KEY = 'lab_google_client_secret';
const LS_REFRESH_TOKEN_KEY = 'lab_google_refresh_token';
const LS_DEVICE_ID_KEY = 'lab_device_id';

function safeStorageGet(key) {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage.getItem(key) : null;
  } catch (_e) {
    return null;
  }
}

function safeStorageSet(key, val) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (val) window.localStorage.setItem(key, val);
      else window.localStorage.removeItem(key);
    }
  } catch (_e) {
    // Ignore
  }
}

export function getOrCreateDeviceId() {
  const existing = safeStorageGet(LS_DEVICE_ID_KEY);
  if (existing) return existing;
  const created = `dev-${Math.random().toString(36).slice(2, 8)}`;
  safeStorageSet(LS_DEVICE_ID_KEY, created);
  return created;
}

export function deriveGoogleClientIdFromReversed(reversedClientId) {
  const clean = String(reversedClientId || '').trim();
  const prefix = 'com.googleusercontent.apps.';
  if (!clean) return '';
  if (clean.toLowerCase().endsWith('.apps.googleusercontent.com')) return clean;
  if (clean.toLowerCase().startsWith(prefix)) {
    const body = clean.slice(prefix.length).replace(/:\/.*$/, '').trim();
    return body ? `${body}.apps.googleusercontent.com` : '';
  }
  return '';
}

export function getDefaultGoogleClientId() {
  return (
    (typeof globalThis !== 'undefined' &&
      (globalThis.__LAB_CONFIG__?.googleClientId || globalThis.VITE_GOOGLE_CLIENT_ID)) ||
    ''
  ).trim();
}

export function getDefaultGoogleClientSecret() {
  return (
    (typeof globalThis !== 'undefined' &&
      (globalThis.__LAB_CONFIG__?.googleClientSecret || globalThis.VITE_GOOGLE_CLIENT_SECRET)) ||
    ''
  ).trim();
}

export function hasCustomGoogleClientId() {
  return Boolean(safeStorageGet(LS_CLIENT_ID_KEY));
}

export function resolveGoogleClientId() {
  return (safeStorageGet(LS_CLIENT_ID_KEY) || getDefaultGoogleClientId() || '').trim();
}

export function resolveGoogleClientSecret() {
  return (safeStorageGet(LS_CLIENT_SECRET_KEY) || getDefaultGoogleClientSecret() || '').trim();
}

export function saveGoogleClientId(clientId) {
  const clean = String(clientId || '').trim();
  safeStorageSet(LS_CLIENT_ID_KEY, clean);
  return clean;
}

export function saveGoogleClientSecret(clientSecret) {
  const clean = String(clientSecret || '').trim();
  safeStorageSet(LS_CLIENT_SECRET_KEY, clean);
  return clean;
}

function buildMultipartBody(metadata, content, mimeType = 'application/json') {
  const boundary = `lab_boundary_${Date.now().toString(36)}`;
  const metaJson = JSON.stringify(metadata);
  if (typeof content === 'string') {
    const body =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${metaJson}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n` +
      `${content}\r\n` +
      `--${boundary}--`;
    return {
      contentType: `multipart/related; boundary=${boundary}`,
      body
    };
  }
  // Binary Blob / Uint8Array support in browser/Node
  return {
    contentType: `multipart/related; boundary=${boundary}`,
    body: new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaJson}\r\n`,
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
      content,
      `\r\n--${boundary}--`
    ])
  };
}

export class GoogleDriveAdapter {
  constructor({
    clientId = resolveGoogleClientId(),
    clientSecret = resolveGoogleClientSecret(),
    fetchImpl = typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null,
    deviceId = getOrCreateDeviceId(),
    runtime = detectRuntime(),
    invoke = getTauriInvoke(),
    plugins = getCapacitorPlugins()
  } = {}) {
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.fetch = fetchImpl;
    this.deviceId = deviceId;
    this.runtime = runtime;
    this.invoke = invoke;
    this.plugins = plugins;
    this.accessToken = null;
    this.refreshToken = safeStorageGet(LS_REFRESH_TOKEN_KEY) || null;
    this.tokenExpiresAt = 0;
    this.folderCache = new Map(); // folderName -> driveFileId
    this.rootFolderId = null;
    this.conflicts = [];
  }

  getOAuthMode() {
    if (this.runtime?.platform === 'tauri') return 'tauri-pkce';
    if (this.runtime?.platform === 'capacitor') return 'capacitor-pkce';
    return 'web-gis';
  }

  setClientId(clientId) {
    const clean = saveGoogleClientId(clientId);
    this.clientId = clean || getDefaultGoogleClientId();
  }

  setClientSecret(clientSecret) {
    const clean = saveGoogleClientSecret(clientSecret);
    this.clientSecret = clean || getDefaultGoogleClientSecret();
  }

  setCredentials({ clientId, clientSecret } = {}) {
    if (clientId !== undefined) this.setClientId(clientId);
    if (clientSecret !== undefined) this.setClientSecret(clientSecret);
  }

  isConfigured() {
    return Boolean(this.clientId);
  }

  isAuthorized() {
    return Boolean((this.accessToken && Date.now() < this.tokenExpiresAt) || this.refreshToken);
  }

  setAccessToken(token, expiresInSeconds = 3600, refreshToken = undefined) {
    this.accessToken = token;
    this.tokenExpiresAt = Date.now() + Math.max(60, expiresInSeconds - 30) * 1000;
    if (refreshToken) {
      this.refreshToken = refreshToken;
      safeStorageSet(LS_REFRESH_TOKEN_KEY, refreshToken);
    }
  }

  disconnect() {
    this.accessToken = null;
    this.refreshToken = null;
    this.tokenExpiresAt = 0;
    safeStorageSet(LS_REFRESH_TOKEN_KEY, '');
    this.folderCache.clear();
    this.rootFolderId = null;
  }

  async persistSession(storageAdapter, { clearRefresh = false } = {}) {
    if (!storageAdapter || storageAdapter.backend !== 'capacitor-fs' || typeof storageAdapter.put !== 'function') {
      return false;
    }
    await storageAdapter.put('meta', {
      key: 'oauth_session',
      clientId: this.clientId || '',
      clientSecret: this.clientSecret || '',
      refreshToken: clearRefresh ? '' : this.refreshToken || '',
      updatedAt: new Date().toISOString()
    });
    return true;
  }

  async restorePersistedSession(storageAdapter) {
    if (!storageAdapter || storageAdapter.backend !== 'capacitor-fs' || typeof storageAdapter.get !== 'function') {
      return false;
    }
    const rec = await storageAdapter.get('meta', 'oauth_session').catch(() => null);
    if (!rec) return false;
    let changed = false;
    if (!this.clientId && rec.clientId) {
      this.setClientId(rec.clientId);
      changed = true;
    }
    if (!this.clientSecret && rec.clientSecret) {
      this.setClientSecret(rec.clientSecret);
      changed = true;
    }
    if (!this.refreshToken && rec.refreshToken) {
      this.refreshToken = rec.refreshToken;
      safeStorageSet(LS_REFRESH_TOKEN_KEY, rec.refreshToken);
      changed = true;
    }
    return changed;
  }

  async completePendingOAuthCallback(rawUrl) {
    const tokenRes = await completePendingAndroidOAuthCallback(rawUrl, { fetchImpl: this.fetch });
    if (!this.clientId && tokenRes.clientId) {
      this.setClientId(tokenRes.clientId);
    }
    if (!this.clientSecret && tokenRes.clientSecret) {
      this.setClientSecret(tokenRes.clientSecret);
    }
    this.setAccessToken(tokenRes.accessToken, tokenRes.expiresIn, tokenRes.refreshToken);
    return tokenRes;
  }

  async ensureValidAccessToken() {
    if (this.accessToken && Date.now() < this.tokenExpiresAt) {
      return this.accessToken;
    }
    if (this.refreshToken && this.isConfigured() && this.fetch) {
      const refreshed = await refreshGoogleAccessToken({
        clientId: this.clientId,
        clientSecret: this.clientSecret,
        refreshToken: this.refreshToken,
        fetchImpl: this.fetch
      });
      this.setAccessToken(refreshed.accessToken, refreshed.expiresIn, refreshed.refreshToken);
      return this.accessToken;
    }
    throw new Error('尚未登录 Google Drive');
  }

  async ensureGisLoaded() {
    if (typeof window === 'undefined') throw new Error('GIS 仅支持浏览器环境');
    if (window.google?.accounts?.oauth2) return window.google.accounts.oauth2;
    await new Promise((resolve, reject) => {
      const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
      if (existing) {
        existing.addEventListener('load', resolve, { once: true });
        existing.addEventListener('error', () => reject(new Error('无法加载 Google Identity Services')), { once: true });
        return;
      }
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.defer = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error('无法加载 Google Identity Services（请检查网络）'));
      document.head.appendChild(s);
    });
    if (!window.google?.accounts?.oauth2) {
      throw new Error('Google OAuth2 初始化失败');
    }
    return window.google.accounts.oauth2;
  }

  async authorize({ prompt = 'consent' } = {}) {
    if (!this.isConfigured()) {
      throw new Error('请先配置 Google Cloud Client ID (VITE_GOOGLE_CLIENT_ID)');
    }
    if (this.runtime?.platform === 'tauri' || this.runtime?.platform === 'capacitor') {
      const tokenRes = await authorizeNativePkce({
        runtime: this.runtime,
        clientId: this.clientId,
        clientSecret: this.clientSecret,
        scope: DRIVE_SCOPE,
        invoke: this.invoke,
        plugins: this.plugins,
        fetchImpl: this.fetch
      });
      this.setAccessToken(tokenRes.accessToken, tokenRes.expiresIn, tokenRes.refreshToken);
      return tokenRes.accessToken;
    }

    const oauth2 = await this.ensureGisLoaded();
    return new Promise((resolve, reject) => {
      const client = oauth2.initTokenClient({
        client_id: this.clientId,
        scope: DRIVE_SCOPE,
        callback: (resp) => {
          if (resp?.error) {
            reject(new Error(resp.error_description || resp.error));
            return;
          }
          this.setAccessToken(resp.access_token, Number(resp.expires_in || 3600));
          resolve(resp.access_token);
        }
      });
      client.requestAccessToken({ prompt });
    });
  }

  async _api(url, options = {}) {
    await this.ensureValidAccessToken();
    if (!this.fetch) throw new Error('缺少 fetch 实现');
    const headers = {
      Authorization: `Bearer ${this.accessToken}`,
      ...(options.headers || {})
    };
    const res = await this.fetch(url, { ...options, headers });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Drive API ${res.status}: ${txt.slice(0, 200)}`);
    }
    const ct = res.headers?.get?.('content-type') || '';
    if (ct.includes('application/json')) return res.json();
    return res;
  }

  async _findFolder(name, parentId = null) {
    const qParts = [
      `name = '${name.replace(/'/g, "\\'")}'`,
      `mimeType = 'application/vnd.google-apps.folder'`,
      'trashed = false'
    ];
    if (parentId) qParts.push(`'${parentId}' in parents`);
    const q = encodeURIComponent(qParts.join(' and '));
    const data = await this._api(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&spaces=drive`
    );
    return data.files?.[0]?.id || null;
  }

  async _createFolder(name, parentId = null) {
    const meta = {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {})
    };
    const data = await this._api('https://www.googleapis.com/drive/v3/files?fields=id,name', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(meta)
    });
    return data.id;
  }

  async ensureFolderHierarchy() {
    if (!this.rootFolderId) {
      this.rootFolderId =
        (await this._findFolder(ROOT_FOLDER_NAME)) ||
        (await this._createFolder(ROOT_FOLDER_NAME));
    }
    for (const sub of SUBFOLDERS) {
      if (!this.folderCache.has(sub)) {
        const id =
          (await this._findFolder(sub, this.rootFolderId)) ||
          (await this._createFolder(sub, this.rootFolderId));
        this.folderCache.set(sub, id);
      }
    }
    return {
      rootFolderId: this.rootFolderId,
      subfolders: Object.fromEntries(this.folderCache.entries())
    };
  }

  async listFolderFiles(collection) {
    await this.ensureFolderHierarchy();
    const folderId = this.folderCache.get(collection);
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const data = await this._api(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime,size)&pageSize=200`
    );
    return data.files || [];
  }

  async downloadJson(fileId) {
    return this._api(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`);
  }

  /**
   * Push one sharded entity JSON with strict modifiedTime conflict check.
   * Never silently overwrites concurrent remote edits: saves `*_conflict_{device}.json` instead.
   */
  async pushEntity(collection, entity, syncState = {}) {
    await this.ensureFolderHierarchy();
    const folderId = this.folderCache.get(collection);
    const idField = ID_FIELDS[collection];
    const entityId = entity[idField];
    const filename = `${entityId}.json`;

    const existingList = await this.listFolderFiles(collection);
    const remoteFile = existingList.find((f) => f.name === filename);
    const jsonText = JSON.stringify(entity, null, 2);

    const metaKey = `${collection}/${entityId}`;
    const lastKnownMod = syncState[metaKey]?.modifiedTime || null;

    if (remoteFile) {
      if (lastKnownMod && remoteFile.modifiedTime && remoteFile.modifiedTime !== lastKnownMod) {
        // Concurrent conflict detected! Save conflict copy instead of overwriting remote.
        const conflictName = `${entityId}_conflict_${this.deviceId}.json`;
        const mp = buildMultipartBody(
          { name: conflictName, parents: [folderId], mimeType: 'application/json' },
          jsonText
        );
        const created = await this._api(
          'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime',
          {
            method: 'POST',
            headers: { 'Content-Type': mp.contentType },
            body: mp.body
          }
        );
        const conflict = {
          collection,
          entityId,
          filename,
          conflictFilename: conflictName,
          conflictFileId: created.id,
          remoteModifiedTime: remoteFile.modifiedTime,
          localModifiedTime: lastKnownMod,
          detectedAt: new Date().toISOString()
        };
        this.conflicts.push(conflict);
        return { status: 'conflict', conflict };
      }

      const mp = buildMultipartBody({ name: filename, mimeType: 'application/json' }, jsonText);
      const updated = await this._api(
        `https://www.googleapis.com/upload/drive/v3/files/${remoteFile.id}?uploadType=multipart&fields=id,name,modifiedTime`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': mp.contentType },
          body: mp.body
        }
      );
      return { status: 'updated', fileId: updated.id, modifiedTime: updated.modifiedTime };
    }

    const mp = buildMultipartBody(
      { name: filename, parents: [folderId], mimeType: 'application/json' },
      jsonText
    );
    const created = await this._api(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime',
      {
        method: 'POST',
        headers: { 'Content-Type': mp.contentType },
        body: mp.body
      }
    );
    return { status: 'created', fileId: created.id, modifiedTime: created.modifiedTime };
  }

  /**
   * Media Boundary (Section 10.6): ONLY upload gel image binary if user explicitly opted in!
   */
  async pushMediaIfAllowed(mediaRecord, { syncImageToCloud = false } = {}) {
    if (!syncImageToCloud) {
      return { status: 'skipped_local_only', mediaId: mediaRecord?.mediaId || null };
    }
    if (!mediaRecord || !mediaRecord.mediaId || !mediaRecord.blob) {
      return { status: 'missing_blob' };
    }
    await this.ensureFolderHierarchy();
    const folderId = this.folderCache.get('media');
    const filename = `${mediaRecord.mediaId}_${mediaRecord.name || 'gel.png'}`;
    const existingList = await this.listFolderFiles('media');
    const existing = existingList.find((f) => f.name.startsWith(`${mediaRecord.mediaId}_`));
    if (existing) {
      return { status: 'already_uploaded', fileId: existing.id };
    }
    const mp = buildMultipartBody(
      { name: filename, parents: [folderId], mimeType: mediaRecord.mimeType || 'image/png' },
      mediaRecord.blob,
      mediaRecord.mimeType || 'image/png'
    );
    const created = await this._api(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime',
      {
        method: 'POST',
        headers: { 'Content-Type': mp.contentType },
        body: mp.body
      }
    );
    return { status: 'uploaded', fileId: created.id, modifiedTime: created.modifiedTime };
  }
}

/**
 * 5-second debounced sync orchestrator for IndexedDB <-> Google Drive.
 */
export class DebouncedSyncManager {
  constructor({ storageAdapter, driveAdapter, debounceMs = 5000, onStateChange = null } = {}) {
    this.storage = storageAdapter;
    this.drive = driveAdapter;
    this.debounceMs = debounceMs;
    this.onStateChange = onStateChange;
    this.dirtyQueue = new Map(); // `${collection}/${entityId}` -> { collection, entityId }
    this.timer = null;
    this.syncing = false;
    this.pulling = false;
    this.lastSyncAt = null;
    this.lastError = null;
    this.syncMeta = {}; // `${collection}/${entityId}` -> { fileId, modifiedTime }
  }

  async loadSyncMeta() {
    const rec = await this.storage.get('meta', 'drive_sync_meta_v1');
    if (rec?.value) this.syncMeta = rec.value;
    return this.syncMeta;
  }

  async saveSyncMeta() {
    await this.storage.put('meta', { key: 'drive_sync_meta_v1', value: this.syncMeta });
  }

  markDirty(collection, entityId) {
    if (this.pulling || !this.drive?.isAuthorized()) return;
    this.dirtyQueue.set(`${collection}/${entityId}`, { collection, entityId });
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.debounceMs);
    this.onStateChange?.(this.getStatus());
  }

  getStatus() {
    return {
      configured: Boolean(this.drive?.isConfigured()),
      authorized: Boolean(this.drive?.isAuthorized()),
      pendingCount: this.dirtyQueue.size,
      syncing: this.syncing,
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
      conflicts: this.drive?.conflicts || []
    };
  }

  async flush() {
    if (!this.drive?.isAuthorized() || this.syncing) return { pushed: 0, conflicts: [] };
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.syncing = true;
    this.lastError = null;
    this.onStateChange?.(this.getStatus());

    let pushed = 0;
    const conflicts = [];
    try {
      await this.loadSyncMeta();
      const batch = Array.from(this.dirtyQueue.values());
      this.dirtyQueue.clear();

      for (const { collection, entityId } of batch) {
        const entity = await this.storage.get(collection, entityId);
        if (!entity) continue;
        const res = await this.drive.pushEntity(collection, entity, this.syncMeta);
        if (res.status === 'conflict') {
          conflicts.push(res.conflict);
        } else {
          this.syncMeta[`${collection}/${entityId}`] = {
            fileId: res.fileId,
            modifiedTime: res.modifiedTime
          };
          pushed += 1;
        }
        // Respect Section 10.6 media boundary for dna_gel assays
        if (collection === 'assays' && entity.type === 'dna_gel' && entity.gelNote?.mediaId) {
          const mediaRec = await this.storage.getMedia?.(entity.gelNote.mediaId);
          if (mediaRec) {
            await this.drive.pushMediaIfAllowed(mediaRec, {
              syncImageToCloud: Boolean(entity.gelNote.syncImageToCloud)
            });
          }
        }
      }

      await this.saveSyncMeta();
      this.lastSyncAt = new Date().toISOString();
      return { pushed, conflicts };
    } catch (err) {
      this.lastError = err.message;
      throw err;
    } finally {
      this.syncing = false;
      this.onStateChange?.(this.getStatus());
    }
  }

  async syncAllNow() {
    if (!this.drive?.isAuthorized()) {
      throw new Error('请先授权连接 Google Drive');
    }
    // Enqueue all current local entities and flush + pull remote updates
    for (const c of COLLECTIONS) {
      const items = await this.storage.list(c);
      for (const item of items) {
        const id = item[ID_FIELDS[c]];
        if (id) this.dirtyQueue.set(`${c}/${id}`, { collection: c, entityId: id });
      }
    }
    const pushRes = await this.flush();
    const pullRes = await this.pullRemoteChanges();
    return { ...pushRes, pulled: pullRes.pulled };
  }

  async pullRemoteChanges() {
    if (!this.drive?.isAuthorized()) return { pulled: 0 };
    this.pulling = true;
    let pulled = 0;
    try {
      await this.loadSyncMeta();

      for (const c of COLLECTIONS) {
        const files = await this.drive.listFolderFiles(c);
        for (const f of files) {
          if (!f.name.endsWith('.json') || f.name.includes('_conflict_')) continue;
          const entityId = f.name.replace(/\.json$/, '');
          const key = `${c}/${entityId}`;
          const localMod = this.syncMeta[key]?.modifiedTime;
          if (!localMod || (f.modifiedTime && f.modifiedTime > localMod)) {
            const remoteEntity = await this.drive.downloadJson(f.id);
            if (remoteEntity && remoteEntity[ID_FIELDS[c]]) {
              await this.storage.put(c, remoteEntity);
              this.syncMeta[key] = { fileId: f.id, modifiedTime: f.modifiedTime };
              pulled += 1;
            }
          }
        }
      }
    } finally {
      this.pulling = false;
    }
    await this.saveSyncMeta();
    this.lastSyncAt = new Date().toISOString();
    this.onStateChange?.(this.getStatus());
    return { pulled };
  }
}
