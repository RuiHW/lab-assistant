import fs from 'node:fs/promises';
import path from 'node:path';
import { validateAuditLog } from '../../shared/src/index.js';

export const COLLECTIONS = [
  'cohorts',
  'biobank',
  'reagents',
  'breedings',
  'projects',
  'assays',
  'templates',
  'schedules',
  'recipes',
  'dilutions',
  'audit_logs'
];

export const ID_FIELDS = {
  cohorts: 'cohortId',
  biobank: 'boxId',
  reagents: 'reagentId',
  breedings: 'breedingId',
  projects: 'projectId',
  assays: 'assayId',
  templates: 'templateId',
  schedules: 'scheduleId',
  recipes: 'recipeId',
  dilutions: 'dilutionId',
  audit_logs: 'logId'
};

export function sanitizeId(id, label = 'entityId') {
  const val = String(id || '').trim();
  if (!val || val === '.' || val === '..' || val.includes('..') || !/^[A-Za-z0-9._-]+$/.test(val)) {
    throw new Error(`非法的 ${label}: "${id}"（仅允许字母、数字、下划线、点与连字符）`);
  }
  return val;
}

export function validateCollectionName(collection) {
  if (!COLLECTIONS.includes(collection)) {
    throw new Error(`不支持的集合名称: ${collection}（允许: ${COLLECTIONS.join(', ')}）`);
  }
  return collection;
}

export class FileShardedStorage {
  constructor({ dataDir, mode = 'read-write', allowDelete = false } = {}) {
    if (!dataDir) {
      throw new Error('必须指定 LAB_DATA_DIR 数据目录');
    }
    this.dataDir = path.resolve(dataDir);
    this.mode = mode === 'read-only' ? 'read-only' : 'read-write';
    this.allowDelete = Boolean(allowDelete);
  }

  assertWritable(opName = '写入') {
    if (this.mode === 'read-only') {
      throw new Error(`权限拒绝: 当前 MCP_MODE=read-only，禁止执行${opName}操作`);
    }
  }

  assertDeletable(opName = '删除') {
    this.assertWritable(opName);
    if (!this.allowDelete) {
      throw new Error(`权限拒绝: 当前未开启 ALLOW_DELETE=true，禁止执行${opName}操作`);
    }
  }

  async ensureDirs() {
    await fs.mkdir(this.dataDir, { recursive: true });
    await Promise.all([
      ...COLLECTIONS.map((c) => fs.mkdir(path.join(this.dataDir, c), { recursive: true })),
      fs.mkdir(path.join(this.dataDir, 'media'), { recursive: true })
    ]);
  }

  resolveEntityPath(collection, id) {
    validateCollectionName(collection);
    const safeId = sanitizeId(id, ID_FIELDS[collection] || 'id');
    const colDir = path.resolve(this.dataDir, collection);
    const target = path.resolve(colDir, `${safeId}.json`);
    if (!target.startsWith(colDir + path.sep)) {
      throw new Error(`路径越界: ${target}`);
    }
    return { safeId, target };
  }

  async writeJsonAtomic(filePath, payload) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmp = path.join(
      path.dirname(filePath),
      `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
    );
    await fs.writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    await fs.rename(tmp, filePath);
  }

  async getEntity(collection, id) {
    const { target } = this.resolveEntityPath(collection, id);
    try {
      const raw = await fs.readFile(target, 'utf8');
      return JSON.parse(raw);
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      throw err;
    }
  }

  async listEntities(collection) {
    validateCollectionName(collection);
    const colDir = path.join(this.dataDir, collection);
    let entries;
    try {
      entries = await fs.readdir(colDir, { withFileTypes: true });
    } catch (err) {
      if (err && err.code === 'ENOENT') return [];
      throw err;
    }
    const files = entries
      .filter(
        (e) =>
          e.isFile() &&
          e.name.endsWith('.json') &&
          !e.name.startsWith('.tmp-') &&
          !e.name.includes('_conflict_')
      )
      .map((e) => e.name)
      .sort();

    const items = [];
    for (const file of files) {
      const raw = await fs.readFile(path.join(colDir, file), 'utf8');
      items.push(JSON.parse(raw));
    }
    if (collection === 'audit_logs') {
      items.sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
    }
    return items;
  }

  async putWithAudit(collection, entity, meta = {}) {
    this.assertWritable(meta.toolName || '写入');
    await this.ensureDirs();

    const idField = ID_FIELDS[validateCollectionName(collection)];
    const entityId = sanitizeId(entity?.[idField], idField);
    const { target } = this.resolveEntityPath(collection, entityId);
    const existing = await this.getEntity(collection, entityId);

    let auditLogId = null;
    if (existing && collection !== 'audit_logs') {
      const iso = new Date().toISOString();
      const compactTs = iso.replace(/[:.]/g, '-');
      auditLogId = `audit-${compactTs}-${Math.random().toString(36).slice(2, 7)}`;
      const logCheck = validateAuditLog({
        logId: auditLogId,
        timestamp: iso,
        actor: meta.actor || 'MCP Desktop AI',
        toolName: meta.toolName || 'unknown_write',
        targetPath: `${collection}/${entityId}.json`,
        entityType: collection,
        entityId,
        summary: meta.summary || `更新 ${collection}/${entityId}.json`,
        afterSummary: meta.afterSummary || '',
        beforeSnapshot: existing,
        rolledBack: false,
        rolledBackAt: null
      });
      if (!logCheck.ok) {
        throw new Error(`审计日志校验失败: ${logCheck.errors.join('; ')}`);
      }
      const { target: logTarget } = this.resolveEntityPath('audit_logs', auditLogId);
      await this.writeJsonAtomic(logTarget, logCheck.data);
    }

    await this.writeJsonAtomic(target, entity);
    return {
      entity,
      targetPath: `${collection}/${entityId}.json`,
      auditLogId,
      hadPrevious: Boolean(existing)
    };
  }

  async deleteEntity(collection, id, meta = {}) {
    this.assertDeletable(meta.toolName || '删除');
    const { safeId, target } = this.resolveEntityPath(collection, id);
    const existing = await this.getEntity(collection, safeId);
    if (!existing) {
      throw new Error(`未找到要删除的实体: ${collection}/${safeId}.json`);
    }

    let auditLogId = null;
    if (collection !== 'audit_logs') {
      const iso = new Date().toISOString();
      const compactTs = iso.replace(/[:.]/g, '-');
      auditLogId = `audit-${compactTs}-${Math.random().toString(36).slice(2, 7)}`;
      const logCheck = validateAuditLog({
        logId: auditLogId,
        timestamp: iso,
        actor: meta.actor || 'MCP Desktop AI',
        toolName: meta.toolName || 'delete_entity',
        targetPath: `${collection}/${safeId}.json`,
        entityType: collection,
        entityId: safeId,
        summary: meta.summary || `删除 ${collection}/${safeId}.json`,
        afterSummary: '实体文件已删除（可通过此日志恢复）',
        beforeSnapshot: existing,
        rolledBack: false,
        rolledBackAt: null
      });
      if (!logCheck.ok) {
        throw new Error(`审计日志校验失败: ${logCheck.errors.join('; ')}`);
      }
      const { target: logTarget } = this.resolveEntityPath('audit_logs', auditLogId);
      await this.writeJsonAtomic(logTarget, logCheck.data);
    }

    await fs.unlink(target);
    return { deleted: `${collection}/${safeId}.json`, auditLogId };
  }

  async rollbackAuditLog(logId) {
    this.assertWritable('回滚');
    const safeLogId = sanitizeId(logId, 'logId');
    const log = await this.getEntity('audit_logs', safeLogId);
    if (!log) {
      throw new Error(`未找到审计日志: ${safeLogId}`);
    }
    if (log.rolledBack) {
      throw new Error(`审计日志 ${safeLogId} 已经于 ${log.rolledBackAt} 执行过回滚`);
    }
    const collection = validateCollectionName(log.entityType);
    const idField = ID_FIELDS[collection];
    if (!log.beforeSnapshot || !log.beforeSnapshot[idField]) {
      throw new Error(`审计日志 ${safeLogId} 的 beforeSnapshot 不完整，无法回滚`);
    }
    const { target } = this.resolveEntityPath(collection, log.entityId);
    await this.writeJsonAtomic(target, log.beforeSnapshot);

    const rolledBackAt = new Date().toISOString();
    const updatedLog = {
      ...log,
      rolledBack: true,
      rolledBackAt
    };
    const { target: logTarget } = this.resolveEntityPath('audit_logs', safeLogId);
    await this.writeJsonAtomic(logTarget, updatedLog);

    return {
      logId: safeLogId,
      targetPath: `${collection}/${log.entityId}.json`,
      entityType: collection,
      entityId: log.entityId,
      rolledBackAt
    };
  }
}
