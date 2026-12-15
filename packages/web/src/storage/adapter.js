import { createDemoDataset } from '../../../shared/src/index.js';

export const COLLECTIONS = [
  'cohorts',
  'biobank',
  'assays',
  'templates',
  'schedules',
  'recipes',
  'audit_logs'
];

export const ID_FIELDS = {
  cohorts: 'cohortId',
  biobank: 'boxId',
  assays: 'assayId',
  templates: 'templateId',
  schedules: 'scheduleId',
  recipes: 'recipeId',
  audit_logs: 'logId'
};

const DB_NAME = 'lab_assistant_mvp_v1';
const DB_VERSION = 2; // v2 adds dedicated `media` Blob store
const LS_KEY = 'lab_assistant_mvp_fallback_v1';

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function getId(collection, entity) {
  const key = ID_FIELDS[collection];
  if (!key || !entity || !entity[key]) {
    throw new Error(`实体缺少主键字段 ${key} (${collection})`);
  }
  return entity[key];
}

/**
 * IndexedDB StorageAdapter (v2 with `media` Blob store) + transparent LocalStorage/memory fallback.
 */
export class IndexedDbStorageAdapter {
  constructor() {
    this.backend = 'memory';
    this.db = null;
    this.memStores = new Map();
    for (const c of [...COLLECTIONS, 'meta', 'media']) {
      this.memStores.set(c, new Map());
    }
  }

  async init() {
    try {
      const idb = typeof window !== 'undefined' ? window.indexedDB : null;
      if (idb) {
        this.db = await new Promise((resolve, reject) => {
          const req = idb.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = (event) => {
            const db = event.target.result;
            for (const c of COLLECTIONS) {
              if (!db.objectStoreNames.contains(c)) {
                db.createObjectStore(c, { keyPath: ID_FIELDS[c] });
              }
            }
            if (!db.objectStoreNames.contains('meta')) {
              db.createObjectStore('meta', { keyPath: 'key' });
            }
            if (!db.objectStoreNames.contains('media')) {
              db.createObjectStore('media', { keyPath: 'mediaId' });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
          req.onblocked = () => reject(new Error('IndexedDB blocked'));
        });
        await this._idbList('meta');
        this.backend = 'indexeddb';
        return this.getBackendInfo();
      }
    } catch (_err) {
      this.db = null;
    }

    try {
      const ls = typeof window !== 'undefined' ? window.localStorage : null;
      if (ls) {
        const testKey = '__lab_ls_probe__';
        ls.setItem(testKey, '1');
        ls.removeItem(testKey);
        this.backend = 'localstorage';
        this._loadFromLocalStorage();
        return this.getBackendInfo();
      }
    } catch (_err) {
      // Sandboxed iframe without allow-same-origin throws SecurityError on window.localStorage getter
    }

    this.backend = 'memory';
    return this.getBackendInfo();
  }

  getBackendInfo() {
    if (this.backend === 'indexeddb') {
      return {
        backend: 'indexeddb',
        label: 'IndexedDB v2 (含原图 Blob 独立仓)',
        persistent: true
      };
    }
    if (this.backend === 'localstorage') {
      return {
        backend: 'localstorage',
        label: 'LocalStorage 本地持久化（降级兼容模式）',
        persistent: true
      };
    }
    return {
      backend: 'memory',
      label: '内存临时会话存储（沙盒隔离环境）',
      persistent: false
    };
  }

  _loadFromLocalStorage() {
    try {
      const raw = window.localStorage.getItem(LS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      for (const c of [...COLLECTIONS, 'meta']) {
        const map = new Map();
        const items = Array.isArray(parsed[c]) ? parsed[c] : [];
        for (const item of items) {
          const id = c === 'meta' ? item.key : item[ID_FIELDS[c]];
          if (id) map.set(id, item);
        }
        this.memStores.set(c, map);
      }
    } catch (_err) {
      // Ignore
    }
  }

  _flushToLocalStorage() {
    if (this.backend !== 'localstorage') return;
    try {
      const payload = {};
      for (const c of [...COLLECTIONS, 'meta']) {
        payload[c] = Array.from(this.memStores.get(c).values());
      }
      window.localStorage.setItem(LS_KEY, JSON.stringify(payload));
    } catch (_err) {
      // Ignore quota errors
    }
  }

  _idbList(storeName) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  _idbGet(storeName, id) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  _idbPut(storeName, entity) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.put(entity);
      req.onsuccess = () => resolve(entity);
      req.onerror = () => reject(req.error);
    });
  }

  _idbDelete(storeName, id) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.delete(id);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  _idbClear(storeName) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.clear();
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  async list(collection) {
    if (this.backend === 'indexeddb') {
      return clone(await this._idbList(collection));
    }
    return clone(Array.from(this.memStores.get(collection)?.values() || []));
  }

  async get(collection, id) {
    if (this.backend === 'indexeddb') {
      const item = await this._idbGet(collection, id);
      return item ? clone(item) : null;
    }
    const item = this.memStores.get(collection)?.get(id);
    return item ? clone(item) : null;
  }

  async put(collection, entity) {
    const copy = clone(entity);
    if (this.backend === 'indexeddb') {
      await this._idbPut(collection, copy);
      return copy;
    }
    const id = collection === 'meta' ? copy.key : getId(collection, copy);
    this.memStores.get(collection).set(id, copy);
    this._flushToLocalStorage();
    return copy;
  }

  async delete(collection, id) {
    if (this.backend === 'indexeddb') {
      await this._idbDelete(collection, id);
      return true;
    }
    this.memStores.get(collection)?.delete(id);
    this._flushToLocalStorage();
    return true;
  }

  // --- Dedicated Media Blob API (original gel images never rewritten on JSON saves) ---
  async putMedia(mediaRecord) {
    if (!mediaRecord || !mediaRecord.mediaId) {
      throw new Error('mediaRecord 必须包含 mediaId');
    }
    if (this.backend === 'indexeddb') {
      await this._idbPut('media', mediaRecord);
      return mediaRecord;
    }
    this.memStores.get('media').set(mediaRecord.mediaId, mediaRecord);
    return mediaRecord;
  }

  async getMedia(mediaId) {
    if (!mediaId) return null;
    if (this.backend === 'indexeddb') {
      return this._idbGet('media', mediaId);
    }
    return this.memStores.get('media')?.get(mediaId) || null;
  }

  async deleteMedia(mediaId) {
    if (!mediaId) return false;
    if (this.backend === 'indexeddb') {
      await this._idbDelete('media', mediaId);
      return true;
    }
    this.memStores.get('media')?.delete(mediaId);
    return true;
  }

  async listMediaMeta() {
    const raw =
      this.backend === 'indexeddb'
        ? await this._idbList('media')
        : Array.from(this.memStores.get('media')?.values() || []);
    return raw.map((r) => ({
      mediaId: r.mediaId,
      name: r.name,
      sha256: r.sha256,
      width: r.width,
      height: r.height,
      dpiX: r.dpiX,
      dpiY: r.dpiY,
      mimeType: r.mimeType,
      sizeBytes: r.blob?.size || r.sizeBytes || 0,
      createdAt: r.createdAt
    }));
  }

  async clearAll() {
    for (const c of [...COLLECTIONS, 'meta', 'media']) {
      if (this.backend === 'indexeddb') {
        await this._idbClear(c);
      } else {
        this.memStores.get(c).clear();
      }
    }
    this._flushToLocalStorage();
  }

  async exportAll() {
    const bundle = {
      schemaVersion: '1.1.0-mvp',
      exportedAt: new Date().toISOString(),
      collections: {}
    };
    for (const c of COLLECTIONS) {
      bundle.collections[c] = await this.list(c);
    }
    return bundle;
  }

  async importAll(bundle) {
    if (!bundle || typeof bundle !== 'object' || !bundle.collections) {
      throw new Error('无效的备份 JSON 格式：缺少 collections 字段');
    }
    await this.clearAll();
    for (const c of COLLECTIONS) {
      const items = Array.isArray(bundle.collections[c]) ? bundle.collections[c] : [];
      for (const item of items) {
        await this.put(c, item);
      }
    }
    await this.put('meta', { key: 'seeded_v1', value: true, importedAt: new Date().toISOString() });
  }
}

export async function seedIfEmpty(adapter) {
  const marker = await adapter.get('meta', 'seeded_v1');
  if (marker && marker.value) {
    const cohorts = await adapter.list('cohorts');
    const biobank = await adapter.list('biobank');
    if (cohorts.length > 0 || biobank.length > 0) {
      return false;
    }
  }
  await writeDemoDataset(adapter);
  return true;
}

export async function resetToDemoData(adapter) {
  await adapter.clearAll();
  await writeDemoDataset(adapter);
}

async function writeDemoDataset(adapter) {
  const demo = createDemoDataset(new Date());
  for (const c of COLLECTIONS) {
    const items = demo[c] || [];
    for (const item of items) {
      await adapter.put(c, item);
    }
  }
  await adapter.put('meta', { key: 'seeded_v1', value: true, seededAt: new Date().toISOString() });
}
