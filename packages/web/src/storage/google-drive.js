import { COLLECTIONS, ID_FIELDS } from './adapter.js';
import { detectRuntime, getCapacitorPlugins, getTauriInvoke } from '../platform/runtime.js';
import {
  authorizeNativePkce,
  completePendingAndroidOAuthCallback,
  isGoogleTokenRevokedError,
  refreshGoogleAccessToken
} from '../platform/oauth-pkce.js';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const ROOT_FOLDER_NAME = 'LabAssistant';
export const SUBFOLDERS = [...COLLECTIONS, 'media'];

const LS_CLIENT_ID_KEY = 'lab_google_client_id';
const LS_CLIENT_SECRET_KEY = 'lab_google_client_secret';
const LS_REFRESH_TOKEN_KEY = 'lab_google_refresh_token';
const LS_DEVICE_ID_KEY = 'lab_device_id';
const SYNC_META_KEY = 'drive_sync_meta_v1';
const SYNC_PENDING_KEY = 'drive_sync_pending_v1';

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

function canonicalizeForHash(value) {
  if (value === null || typeof value !== 'object') return value;
  if (typeof value.toJSON === 'function') {
    return canonicalizeForHash(value.toJSON());
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : canonicalizeForHash(item)));
  }
  const out = {};
  const keys = Object.keys(value).sort();
  for (const k of keys) {
    const v = value[k];
    if (v !== undefined && typeof v !== 'function' && typeof v !== 'symbol') {
      out[k] = canonicalizeForHash(v);
    }
  }
  return out;
}

export function computeEntityHash(entity) {
  const canonical = JSON.stringify(canonicalizeForHash(entity)) || '';
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}-${(h2 >>> 0).toString(16).padStart(8, '0')}-${canonical.length}`;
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

export function hasCustomGoogleCredentials() {
  return Boolean(safeStorageGet(LS_CLIENT_ID_KEY) || safeStorageGet(LS_CLIENT_SECRET_KEY));
}

export function reconcileBuiltInGoogleCredentials() {
  const builtInId = getDefaultGoogleClientId();
  if (!builtInId) return false;
  const savedId = (safeStorageGet(LS_CLIENT_ID_KEY) || '').trim();
  if (savedId && savedId === builtInId) {
    safeStorageSet(LS_CLIENT_ID_KEY, '');
    safeStorageSet(LS_CLIENT_SECRET_KEY, '');
    return true;
  }
  return false;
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
    clientId = undefined,
    clientSecret = undefined,
    fetchImpl = typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null,
    deviceId = getOrCreateDeviceId(),
    runtime = detectRuntime(),
    invoke = getTauriInvoke(),
    plugins = getCapacitorPlugins(),
    onAuthInvalidated = null
  } = {}) {
    if (clientId === undefined && clientSecret === undefined) {
      reconcileBuiltInGoogleCredentials();
    }
    this.clientId = clientId !== undefined ? clientId : resolveGoogleClientId();
    this.clientSecret = clientSecret !== undefined ? clientSecret : resolveGoogleClientSecret();
    this.fetch = fetchImpl;
    this.deviceId = deviceId;
    this.runtime = runtime;
    this.invoke = invoke;
    this.plugins = plugins;
    this.onAuthInvalidated = typeof onAuthInvalidated === 'function' ? onAuthInvalidated : null;
    this.accessToken = null;
    this.refreshToken = safeStorageGet(LS_REFRESH_TOKEN_KEY) || null;
    this.tokenExpiresAt = 0;
    this.folderCache = new Map(); // folderName -> driveFileId
    this.rootFolderId = null;
    this.conflicts = [];
    this.remoteConflicts = [];
  }

  getAllConflicts() {
    const merged = new Map();
    for (const c of [...(this.conflicts || []), ...(this.remoteConflicts || [])]) {
      const key = c?.conflictFileId || c?.conflictFilename;
      if (key && !merged.has(key)) {
        merged.set(key, c);
      }
    }
    return Array.from(merged.values());
  }

  async archiveConflictFile(conflictFileId, { collection } = {}) {
    if (!conflictFileId) return { status: 'already_absent' };
    await this.ensureFolderHierarchy();
    let archiveId = this.folderCache.get('_conflict_archive');
    if (!archiveId) {
      archiveId =
        (await this._findFolder('_conflict_archive', this.rootFolderId)) ||
        (await this._createFolder('_conflict_archive', this.rootFolderId));
      this.folderCache.set('_conflict_archive', archiveId);
    }
    const oldParentId = collection ? this.folderCache.get(collection) : null;
    const qs = new URLSearchParams({ addParents: archiveId, fields: 'id,parents' });
    if (oldParentId) qs.set('removeParents', oldParentId);
    let status = 'archived';
    try {
      await this._api(`https://www.googleapis.com/drive/v3/files/${conflictFileId}?${qs.toString()}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
    } catch (err) {
      if (err?.status === 404 || /Drive API 404\b/.test(String(err?.message || ''))) {
        status = 'already_absent';
      } else {
        throw err;
      }
    }
    this.conflicts = (this.conflicts || []).filter((c) => c.conflictFileId !== conflictFileId);
    this.remoteConflicts = (this.remoteConflicts || []).filter((c) => c.conflictFileId !== conflictFileId);
    return { status, fileId: conflictFileId, archiveFolderId: archiveId };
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
    this.remoteConflicts = [];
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
      try {
        const refreshed = await refreshGoogleAccessToken({
          clientId: this.clientId,
          clientSecret: this.clientSecret,
          refreshToken: this.refreshToken,
          fetchImpl: this.fetch
        });
        this.setAccessToken(refreshed.accessToken, refreshed.expiresIn, refreshed.refreshToken);
        return this.accessToken;
      } catch (err) {
        if (isGoogleTokenRevokedError(err)) {
          this.disconnect();
          this.onAuthInvalidated?.(err);
          const reauthErr = new Error('Google 授权已过期或已撤销，请重新点击「连接并授权 Google Drive」');
          reauthErr.code = 'invalid_grant';
          throw reauthErr;
        }
        throw err;
      }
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

  async _api(url, options = {}, _retried = false) {
    await this.ensureValidAccessToken();
    if (!this.fetch) throw new Error('缺少 fetch 实现');
    const headers = {
      Authorization: `Bearer ${this.accessToken}`,
      ...(options.headers || {})
    };
    const res = await this.fetch(url, { ...options, headers });
    if (res.status === 401 && !_retried) {
      this.accessToken = null;
      this.tokenExpiresAt = 0;
      if (this.refreshToken && this.isConfigured()) {
        return this._api(url, options, true);
      }
      this.disconnect();
      this.onAuthInvalidated?.();
      throw new Error('Google 登录会话已失效，请重新点击「连接并授权 Google Drive」');
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      const err = new Error(`Drive API ${res.status}: ${txt.slice(0, 200)}`);
      err.status = res.status;
      throw err;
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
    const out = [];
    let pageToken = '';
    do {
      const tokenPart = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const data = await this._api(
        `https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,modifiedTime,size)&pageSize=200${tokenPart}`
      );
      if (Array.isArray(data?.files)) {
        out.push(...data.files);
      }
      pageToken = data?.nextPageToken || '';
    } while (pageToken);
    return out;
  }

  async downloadJson(fileId) {
    return this._api(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`);
  }

  async trashEntity(collection, entityId, { fileId = null, remoteFiles = null } = {}) {
    const filename = `${entityId}.json`;
    let list = remoteFiles;
    let targetId = fileId;
    if (!targetId) {
      list = list || (await this.listFolderFiles(collection));
      targetId = list.find((f) => f.name === filename)?.id || null;
    }
    if (!targetId) {
      return { status: 'already_absent' };
    }
    try {
      await this._api(`https://www.googleapis.com/drive/v3/files/${targetId}?fields=id,trashed`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true })
      });
    } catch (err) {
      if (err?.status === 404 || /Drive API 404\b/.test(String(err?.message || ''))) {
        if (Array.isArray(list)) {
          const idx = list.findIndex((f) => f.id === targetId);
          if (idx >= 0) list.splice(idx, 1);
        }
        return { status: 'already_absent' };
      }
      throw err;
    }
    if (Array.isArray(list)) {
      const idx = list.findIndex((f) => f.id === targetId);
      if (idx >= 0) list.splice(idx, 1);
    }
    return { status: 'trashed', fileId: targetId };
  }

  /**
   * Push one sharded entity JSON with strict modifiedTime/contentHash conflict check.
   * Never silently overwrites concurrent remote edits: saves `*_conflict_{device}.json` instead.
   */
  async pushEntity(collection, entity, syncState = {}, { remoteFiles = null } = {}) {
    await this.ensureFolderHierarchy();
    const folderId = this.folderCache.get(collection);
    const idField = ID_FIELDS[collection];
    const entityId = entity[idField];
    const filename = `${entityId}.json`;

    const existingList = remoteFiles || (await this.listFolderFiles(collection));
    const remoteFile = existingList.find((f) => f.name === filename);
    const jsonText = JSON.stringify(entity, null, 2);

    const metaKey = `${collection}/${entityId}`;
    const lastKnownMod = syncState[metaKey]?.modifiedTime || null;

    const saveConflictCopy = async () => {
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
    };

    if (remoteFile) {
      if (lastKnownMod && remoteFile.modifiedTime && remoteFile.modifiedTime !== lastKnownMod) {
        return saveConflictCopy();
      }
      if (!lastKnownMod) {
        const remoteEntity = await this.downloadJson(remoteFile.id);
        if (computeEntityHash(remoteEntity) === computeEntityHash(entity)) {
          return {
            status: 'unchanged',
            fileId: remoteFile.id,
            modifiedTime: remoteFile.modifiedTime
          };
        }
        return saveConflictCopy();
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
      remoteFile.modifiedTime = updated.modifiedTime;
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
    if (Array.isArray(remoteFiles)) {
      remoteFiles.push({
        id: created.id,
        name: created.name || filename,
        modifiedTime: created.modifiedTime
      });
    }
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
 * Tracks persistent dirty & delete queues so offline changes and deletions propagate cleanly.
 */
export class DebouncedSyncManager {
  constructor({ storageAdapter, driveAdapter, debounceMs = 5000, onStateChange = null } = {}) {
    this.storage = storageAdapter;
    this.drive = driveAdapter;
    this.debounceMs = debounceMs;
    this.onStateChange = onStateChange;
    this.dirtyQueue = new Map(); // `${collection}/${entityId}` -> { collection, entityId }
    this.deleteQueue = new Map(); // `${collection}/${entityId}` -> { collection, entityId, deletedAt }
    this.timer = null;
    this.syncing = false;
    this.pulling = false;
    this.suspendTracking = false;
    this.lastSyncAt = null;
    this.lastError = null;
    this.syncMeta = {}; // `${collection}/${entityId}` -> { fileId, modifiedTime, contentHash }
    this._metaLoaded = false;
    this._pendingLoaded = false;
  }

  async loadSyncMeta() {
    if (!this._metaLoaded) {
      const rec = await this.storage.get('meta', SYNC_META_KEY);
      if (rec?.value && typeof rec.value === 'object') {
        this.syncMeta = { ...rec.value, ...this.syncMeta };
      }
      this._metaLoaded = true;
    }
    if (!this._pendingLoaded) {
      const pending = await this.storage.get('meta', SYNC_PENDING_KEY);
      if (pending?.dirty && typeof pending.dirty === 'object') {
        for (const [k, v] of Object.entries(pending.dirty)) {
          if (!this.dirtyQueue.has(k) && !this.deleteQueue.has(k) && v?.collection && v?.entityId) {
            this.dirtyQueue.set(k, v);
          }
        }
      }
      if (pending?.deleted && typeof pending.deleted === 'object') {
        for (const [k, v] of Object.entries(pending.deleted)) {
          if (!this.dirtyQueue.has(k) && !this.deleteQueue.has(k) && v?.collection && v?.entityId) {
            this.deleteQueue.set(k, v);
          }
        }
      }
      this._pendingLoaded = true;
    }
    return this.syncMeta;
  }

  async saveSyncMeta() {
    await this.storage.put('meta', { key: SYNC_META_KEY, value: this.syncMeta });
  }

  async saveSyncPending() {
    await this.storage.put('meta', {
      key: SYNC_PENDING_KEY,
      dirty: Object.fromEntries(this.dirtyQueue.entries()),
      deleted: Object.fromEntries(this.deleteQueue.entries())
    });
  }

  resetLocalSyncState() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.dirtyQueue.clear();
    this.deleteQueue.clear();
    this.syncMeta = {};
    this._metaLoaded = false;
    this._pendingLoaded = false;
    this.onStateChange?.(this.getStatus());
  }

  _scheduleFlush() {
    if (!this.drive?.isAuthorized()) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush().catch(() => {});
    }, this.debounceMs);
  }

  markDirty(collection, entityId) {
    if (this.pulling || this.suspendTracking) return;
    const key = `${collection}/${entityId}`;
    this.deleteQueue.delete(key);
    this.dirtyQueue.set(key, { collection, entityId });
    void this.saveSyncPending().catch(() => {});
    this._scheduleFlush();
    if (this.drive?.isAuthorized()) {
      this.onStateChange?.(this.getStatus());
    }
  }

  markDeleted(collection, entityId) {
    if (this.pulling || this.suspendTracking) return;
    const key = `${collection}/${entityId}`;
    this.dirtyQueue.delete(key);
    this.deleteQueue.set(key, {
      collection,
      entityId,
      deletedAt: new Date().toISOString()
    });
    void this.saveSyncPending().catch(() => {});
    this._scheduleFlush();
    if (this.drive?.isAuthorized()) {
      this.onStateChange?.(this.getStatus());
    }
  }

  getStatus() {
    return {
      configured: Boolean(this.drive?.isConfigured()),
      authorized: Boolean(this.drive?.isAuthorized()),
      pendingCount: this.dirtyQueue.size + this.deleteQueue.size,
      syncing: this.syncing,
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
      conflicts:
        typeof this.drive?.getAllConflicts === 'function'
          ? this.drive.getAllConflicts()
          : this.drive?.conflicts || []
    };
  }

  async archiveAllConflicts() {
    if (!this.drive?.isAuthorized()) {
      throw new Error('请先授权连接 Google Drive');
    }
    const list =
      typeof this.drive?.getAllConflicts === 'function'
        ? this.drive.getAllConflicts()
        : [...(this.drive?.conflicts || [])];
    let archived = 0;
    for (const c of list) {
      if (!c?.conflictFileId) continue;
      const res = await this.drive.archiveConflictFile(c.conflictFileId, { collection: c.collection });
      if (res.status === 'archived') archived += 1;
    }
    this.onStateChange?.(this.getStatus());
    return { archived };
  }

  async flush() {
    if (!this.drive?.isAuthorized() || this.syncing) {
      return { pushed: 0, deletedRemote: 0, conflicts: [] };
    }
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.syncing = true;
    this.lastError = null;
    this.onStateChange?.(this.getStatus());

    let pushed = 0;
    let deletedRemote = 0;
    const conflicts = [];
    const remoteFilesCache = new Map();
    const getRemoteFiles = async (col) => {
      if (!remoteFilesCache.has(col)) {
        remoteFilesCache.set(col, await this.drive.listFolderFiles(col));
      }
      return remoteFilesCache.get(col);
    };

    try {
      await this.loadSyncMeta();

      // Step A: Propagate queued local deletions to Drive Trash
      const deleteBatch = Array.from(this.deleteQueue.values());
      for (const { collection, entityId } of deleteBatch) {
        const key = `${collection}/${entityId}`;
        const meta = this.syncMeta[key];
        const remoteFiles =
          remoteFilesCache.get(collection) || (meta?.fileId ? null : await getRemoteFiles(collection));
        const res = await this.drive.trashEntity(collection, entityId, {
          fileId: meta?.fileId || null,
          remoteFiles
        });
        this.deleteQueue.delete(key);
        delete this.syncMeta[key];
        if (res.status === 'trashed') {
          deletedRemote += 1;
        }
      }

      // Step B: Push queued local creates/updates
      const dirtyBatch = Array.from(this.dirtyQueue.values());
      for (const { collection, entityId } of dirtyBatch) {
        const key = `${collection}/${entityId}`;
        const entity = await this.storage.get(collection, entityId);
        if (!entity) {
          this.dirtyQueue.delete(key);
          continue;
        }
        const remoteFiles = await getRemoteFiles(collection);
        const res = await this.drive.pushEntity(collection, entity, this.syncMeta, { remoteFiles });
        if (res.status === 'conflict') {
          conflicts.push(res.conflict);
          this.dirtyQueue.delete(key);
        } else {
          this.syncMeta[key] = {
            fileId: res.fileId,
            modifiedTime: res.modifiedTime,
            contentHash: computeEntityHash(entity)
          };
          this.dirtyQueue.delete(key);
          if (res.status !== 'unchanged') {
            pushed += 1;
          }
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

      this.lastSyncAt = new Date().toISOString();
      return { pushed, deletedRemote, conflicts };
    } catch (err) {
      this.lastError = err.message;
      throw err;
    } finally {
      await this.saveSyncMeta().catch(() => {});
      await this.saveSyncPending().catch(() => {});
      this.syncing = false;
      this.onStateChange?.(this.getStatus());
    }
  }

  async syncAllNow() {
    if (!this.drive?.isAuthorized()) {
      throw new Error('请先授权连接 Google Drive');
    }
    await this.loadSyncMeta();
    for (const c of COLLECTIONS) {
      const items = await this.storage.list(c);
      const liveIds = new Set();
      for (const item of items) {
        const id = item[ID_FIELDS[c]];
        if (!id) continue;
        liveIds.add(id);
        const key = `${c}/${id}`;
        if (this.deleteQueue.has(key)) {
          this.deleteQueue.delete(key);
        }
        const meta = this.syncMeta[key];
        if (!meta) {
          this.dirtyQueue.set(key, { collection: c, entityId: id });
        } else if (meta.contentHash && computeEntityHash(item) !== meta.contentHash) {
          this.dirtyQueue.set(key, { collection: c, entityId: id });
        }
      }
      // Detect prior/external local deletions (e.g., deleted before v1.3.1 or via MCP Server)
      const prefix = `${c}/`;
      for (const key of Object.keys(this.syncMeta)) {
        if (!key.startsWith(prefix)) continue;
        const eid = key.slice(prefix.length);
        if (!liveIds.has(eid) && !this.dirtyQueue.has(key) && !this.deleteQueue.has(key)) {
          this.deleteQueue.set(key, {
            collection: c,
            entityId: eid,
            deletedAt: new Date().toISOString()
          });
        }
      }
    }
    const pushRes = await this.flush();
    const pullRes = await this.pullRemoteChanges();
    return {
      ...pushRes,
      pulled: pullRes.pulled,
      deletedLocal: pullRes.deletedLocal,
      remoteConflictCount: pullRes.remoteConflictCount
    };
  }

  async pullRemoteChanges() {
    if (!this.drive?.isAuthorized()) return { pulled: 0, deletedLocal: 0, remoteConflictCount: 0 };
    this.pulling = true;
    let pulled = 0;
    let deletedLocal = 0;
    const discoveredConflicts = [];
    try {
      await this.loadSyncMeta();

      for (const c of COLLECTIONS) {
        const files = await this.drive.listFolderFiles(c);
        const remoteLiveIds = new Set();
        for (const f of files) {
          if (!f.name.endsWith('.json')) continue;
          if (f.name.includes('_conflict_')) {
            const baseId = f.name.split('_conflict_')[0];
            discoveredConflicts.push({
              collection: c,
              entityId: baseId,
              filename: `${baseId}.json`,
              conflictFilename: f.name,
              conflictFileId: f.id,
              remoteModifiedTime: f.modifiedTime,
              source: 'remote'
            });
            continue;
          }
          const entityId = f.name.replace(/\.json$/, '');
          remoteLiveIds.add(entityId);
          const key = `${c}/${entityId}`;
          if (this.dirtyQueue.has(key) || this.deleteQueue.has(key)) continue;
          const localMod = this.syncMeta[key]?.modifiedTime;
          if (!localMod || (f.modifiedTime && f.modifiedTime > localMod)) {
            const remoteEntity = await this.drive.downloadJson(f.id);
            if (remoteEntity && remoteEntity[ID_FIELDS[c]]) {
              await this.storage.put(c, remoteEntity);
              this.syncMeta[key] = {
                fileId: f.id,
                modifiedTime: f.modifiedTime,
                contentHash: computeEntityHash(remoteEntity)
              };
              pulled += 1;
            }
          } else if (this.syncMeta[key] && !this.syncMeta[key].contentHash) {
            const localEntity = await this.storage.get(c, entityId);
            if (localEntity) {
              this.syncMeta[key].contentHash = computeEntityHash(localEntity);
            }
          }
        }

        // Propagate remote deletions to local storage
        const prefix = `${c}/`;
        for (const key of Object.keys(this.syncMeta)) {
          if (!key.startsWith(prefix)) continue;
          const entityId = key.slice(prefix.length);
          if (!remoteLiveIds.has(entityId) && !this.dirtyQueue.has(key) && !this.deleteQueue.has(key)) {
            await this.storage.delete(c, entityId);
            delete this.syncMeta[key];
            deletedLocal += 1;
          }
        }
      }
      if (this.drive) {
        this.drive.remoteConflicts = discoveredConflicts;
      }
      this.lastSyncAt = new Date().toISOString();
      return { pulled, deletedLocal, remoteConflictCount: discoveredConflicts.length };
    } catch (err) {
      this.lastError = err.message;
      throw err;
    } finally {
      this.pulling = false;
      await this.saveSyncMeta().catch(() => {});
      await this.saveSyncPending().catch(() => {});
      this.onStateChange?.(this.getStatus());
    }
  }
}
