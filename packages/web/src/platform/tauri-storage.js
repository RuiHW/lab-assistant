import { COLLECTIONS, ID_FIELDS } from '../storage/adapter.js';
import { base64ToBytes, bytesToBase64, getTauriInvoke } from './runtime.js';

function getId(collection, entity) {
  if (collection === 'meta') return entity?.key;
  const key = ID_FIELDS[collection];
  if (!key || !entity || !entity[key]) {
    throw new Error(`实体缺少主键字段 ${key} (${collection})`);
  }
  return entity[key];
}

export class TauriFsStorageAdapter {
  constructor({ invoke = getTauriInvoke() } = {}) {
    this.invoke = invoke;
    this.backend = 'tauri-fs';
    this.dataDir = '';
  }

  async init() {
    if (!this.invoke) {
      throw new Error('缺少 Tauri invoke 桥接接口');
    }
    this.dataDir = (await this.invoke('get_data_dir')) || '';
    return this.getBackendInfo();
  }

  getBackendInfo() {
    return {
      backend: 'tauri-fs',
      label: '桌面本地分片目录（与 MCP 共享）',
      dataDir: this.dataDir,
      persistent: true
    };
  }

  async pickDataDir() {
    if (!this.invoke) return null;
    const picked = await this.invoke('pick_data_dir');
    if (picked) this.dataDir = picked;
    return picked || null;
  }

  async getMcpConfigSnippet() {
    if (!this.invoke) return '';
    return this.invoke('get_mcp_config_snippet');
  }

  async list(collection) {
    const items = await this.invoke('fs_list_collection', { collection });
    return Array.isArray(items) ? items : [];
  }

  async get(collection, id) {
    return this.invoke('fs_get_entity', { collection, id });
  }

  async put(collection, entity) {
    const id = getId(collection, entity);
    await this.invoke('fs_put_entity', { collection, id, entity });
    return JSON.parse(JSON.stringify(entity));
  }

  async delete(collection, id) {
    return Boolean(await this.invoke('fs_delete_entity', { collection, id }));
  }

  async putMedia(mediaRecord) {
    if (!mediaRecord || !mediaRecord.mediaId) {
      throw new Error('mediaRecord 必须包含 mediaId');
    }
    let bytes;
    if (mediaRecord.blob && typeof mediaRecord.blob.arrayBuffer === 'function') {
      bytes = new Uint8Array(await mediaRecord.blob.arrayBuffer());
    } else if (mediaRecord.bytes) {
      bytes = mediaRecord.bytes instanceof Uint8Array ? mediaRecord.bytes : new Uint8Array(mediaRecord.bytes);
    } else {
      throw new Error('mediaRecord 缺少可序列化的二进制数据');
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

    await this.invoke('fs_put_media', {
      mediaId: mediaRecord.mediaId,
      base64Data: bytesToBase64(bytes),
      meta
    });
    return mediaRecord;
  }

  async getMedia(mediaId) {
    if (!mediaId) return null;
    const res = await this.invoke('fs_get_media', { mediaId });
    if (!res) return null;
    const bytes = base64ToBytes(res.base64Data || '');
    const mimeType = res.meta?.mimeType || 'image/png';
    const blob = typeof Blob !== 'undefined' ? new Blob([bytes], { type: mimeType }) : { size: bytes.byteLength, type: mimeType };
    return {
      ...(res.meta || {}),
      mediaId,
      blob
    };
  }

  async deleteMedia(mediaId) {
    if (!mediaId) return false;
    await this.invoke('fs_delete_media', { mediaId });
    return true;
  }

  async listMediaMeta() {
    const list = await this.invoke('fs_list_media');
    return Array.isArray(list) ? list : [];
  }

  async clearAll() {
    await this.invoke('fs_clear_all');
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
