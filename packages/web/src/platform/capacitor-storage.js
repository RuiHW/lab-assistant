import { COLLECTIONS, ID_FIELDS } from '../storage/adapter.js';
import { base64ToBytes, bytesToBase64, getCapacitorPlugins } from './runtime.js';

const ROOT_DIR = 'LabAssistant';
const DATA_DIRECTORY = 'DATA';

function getId(collection, entity) {
  if (collection === 'meta') return entity?.key;
  const key = ID_FIELDS[collection];
  if (!key || !entity || !entity[key]) {
    throw new Error(`实体缺少主键字段 ${key} (${collection})`);
  }
  return entity[key];
}

export class CapacitorFsStorageAdapter {
  constructor({ plugins = getCapacitorPlugins() } = {}) {
    this.fs = plugins?.Filesystem || null;
    this.backend = 'capacitor-fs';
  }

  async _ensureDir(relPath) {
    try {
      await this.fs.mkdir({
        path: relPath,
        directory: DATA_DIRECTORY,
        recursive: true
      });
    } catch (_err) {
      // Ignore already-exists error on Android/iOS
    }
  }

  async init() {
    if (!this.fs) {
      throw new Error('缺少 Capacitor Filesystem 插件');
    }
    await this._ensureDir(ROOT_DIR);
    for (const col of [...COLLECTIONS, 'meta', 'media']) {
      await this._ensureDir(`${ROOT_DIR}/${col}`);
    }
    return this.getBackendInfo();
  }

  getBackendInfo() {
    return {
      backend: 'capacitor-fs',
      label: 'Android 原生持久存储（防清缓存）',
      persistent: true
    };
  }

  async list(collection) {
    try {
      const dirRes = await this.fs.readdir({
        path: `${ROOT_DIR}/${collection}`,
        directory: DATA_DIRECTORY
      });
      const files = (dirRes?.files || [])
        .map((f) => (typeof f === 'string' ? f : f.name))
        .filter((name) => name && name.endsWith('.json') && !name.includes('_conflict_') && !name.startsWith('.tmp-'))
        .sort();

      const items = await Promise.all(
        files.map(async (name) => {
          try {
            const res = await this.fs.readFile({
              path: `${ROOT_DIR}/${collection}/${name}`,
              directory: DATA_DIRECTORY,
              encoding: 'utf8'
            });
            return res?.data ? JSON.parse(res.data) : null;
          } catch (_e) {
            return null;
          }
        })
      );
      return items.filter(Boolean);
    } catch (_err) {
      return [];
    }
  }

  async get(collection, id) {
    try {
      const res = await this.fs.readFile({
        path: `${ROOT_DIR}/${collection}/${id}.json`,
        directory: DATA_DIRECTORY,
        encoding: 'utf8'
      });
      return res?.data ? JSON.parse(res.data) : null;
    } catch (_err) {
      return null;
    }
  }

  async put(collection, entity) {
    const id = getId(collection, entity);
    await this._ensureDir(`${ROOT_DIR}/${collection}`);
    await this.fs.writeFile({
      path: `${ROOT_DIR}/${collection}/${id}.json`,
      data: JSON.stringify(entity, null, 2),
      directory: DATA_DIRECTORY,
      encoding: 'utf8'
    });
    return JSON.parse(JSON.stringify(entity));
  }

  async delete(collection, id) {
    try {
      await this.fs.deleteFile({
        path: `${ROOT_DIR}/${collection}/${id}.json`,
        directory: DATA_DIRECTORY
      });
      return true;
    } catch (_err) {
      return false;
    }
  }

  async putMedia(mediaRecord) {
    if (!mediaRecord || !mediaRecord.mediaId) {
      throw new Error('mediaRecord 必须包含 mediaId');
    }
    await this._ensureDir(`${ROOT_DIR}/media`);
    let bytes;
    if (mediaRecord.blob && typeof mediaRecord.blob.arrayBuffer === 'function') {
      bytes = new Uint8Array(await mediaRecord.blob.arrayBuffer());
    } else if (mediaRecord.bytes) {
      bytes = mediaRecord.bytes instanceof Uint8Array ? mediaRecord.bytes : new Uint8Array(mediaRecord.bytes);
    } else {
      throw new Error('mediaRecord 缺少图片数据');
    }

    const meta = {
      mediaId: mediaRecord.mediaId,
      name: mediaRecord.name || `${mediaRecord.mediaId}.png`,
      sha256: mediaRecord.sha256 || '',
      width: mediaRecord.width || 0,
      height: mediaRecord.height || 0,
      dpiX: mediaRecord.dpiX || 300,
      dpiY: mediaRecord.dpiY || 300,
      mimeType: mediaRecord.mimeType || 'image/png',
      sizeBytes: bytes.byteLength,
      createdAt: mediaRecord.createdAt || new Date().toISOString()
    };

    // Binary write without encoding:'utf8' writes base64 payload directly to file
    await this.fs.writeFile({
      path: `${ROOT_DIR}/media/${mediaRecord.mediaId}.bin`,
      data: bytesToBase64(bytes),
      directory: DATA_DIRECTORY
    });
    await this.fs.writeFile({
      path: `${ROOT_DIR}/media/${mediaRecord.mediaId}.meta.json`,
      data: JSON.stringify(meta, null, 2),
      directory: DATA_DIRECTORY,
      encoding: 'utf8'
    });
    return mediaRecord;
  }

  async getMedia(mediaId) {
    if (!mediaId) return null;
    try {
      const metaRes = await this.fs.readFile({
        path: `${ROOT_DIR}/media/${mediaId}.meta.json`,
        directory: DATA_DIRECTORY,
        encoding: 'utf8'
      });
      const binRes = await this.fs.readFile({
        path: `${ROOT_DIR}/media/${mediaId}.bin`,
        directory: DATA_DIRECTORY
      });
      const meta = metaRes?.data ? JSON.parse(metaRes.data) : {};
      const bytes = base64ToBytes(binRes?.data || '');
      const mimeType = meta.mimeType || 'image/png';
      const blob = typeof Blob !== 'undefined' ? new Blob([bytes], { type: mimeType }) : { size: bytes.byteLength, type: mimeType };
      return { ...meta, mediaId, blob };
    } catch (_err) {
      return null;
    }
  }

  async deleteMedia(mediaId) {
    if (!mediaId) return false;
    try {
      await this.fs.deleteFile({ path: `${ROOT_DIR}/media/${mediaId}.bin`, directory: DATA_DIRECTORY });
    } catch (_e) {}
    try {
      await this.fs.deleteFile({ path: `${ROOT_DIR}/media/${mediaId}.meta.json`, directory: DATA_DIRECTORY });
    } catch (_e) {}
    return true;
  }

  async listMediaMeta() {
    try {
      const dirRes = await this.fs.readdir({
        path: `${ROOT_DIR}/media`,
        directory: DATA_DIRECTORY
      });
      const metaFiles = (dirRes?.files || [])
        .map((f) => (typeof f === 'string' ? f : f.name))
        .filter((name) => name && name.endsWith('.meta.json'));
      const out = [];
      for (const f of metaFiles) {
        const res = await this.fs.readFile({
          path: `${ROOT_DIR}/media/${f}`,
          directory: DATA_DIRECTORY,
          encoding: 'utf8'
        });
        if (res?.data) out.push(JSON.parse(res.data));
      }
      return out;
    } catch (_err) {
      return [];
    }
  }

  async clearAll() {
    for (const col of [...COLLECTIONS, 'meta']) {
      const items = await this.list(col);
      for (const item of items) {
        const id = col === 'meta' ? item.key : item[ID_FIELDS[col]];
        if (id) await this.delete(col, id);
      }
    }
    const medias = await this.listMediaMeta();
    for (const m of medias) {
      await this.deleteMedia(m.mediaId);
    }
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
    const customProfilesRec = await this.get('meta', 'custom_marker_profiles_v1').catch(() => null);
    if (Array.isArray(customProfilesRec?.value) && customProfilesRec.value.length > 0) {
      bundle.meta = { customMarkerProfiles: customProfilesRec.value };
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
    if (Array.isArray(bundle.meta?.customMarkerProfiles)) {
      await this.put('meta', {
        key: 'custom_marker_profiles_v1',
        value: bundle.meta.customMarkerProfiles
      });
    }
  }
}
