import {
  deepClone,
  findEmptyCoords,
  formatFreezerLocation,
  instantiateSopTemplate,
  parseFreezerLocation,
  parseSopStepsText,
  toLocalDateString,
  validateCryoBox,
  validateGridDimensions,
  validateReagent,
  validateRecipe,
  validateSchedule,
  validateTemplate
} from '../../../shared/src/index.js';
import { COLLECTIONS, ID_FIELDS } from '../storage/adapter.js';
import { uid } from '../utils/dom.js';

const clone = deepClone;

export const biobankMethods = {
  async createCustomCryoBox({ name, freezerLocation, storageZone = '-80℃', freezerName = '', shelfRack = '', rows, cols, notes = '' }) {
    const dim = validateGridDimensions(Number(rows), Number(cols));
    if (!dim.ok) {
      this.toast(dim.errors.join('；'), 'error');
      return false;
    }
    const today = toLocalDateString(new Date());
    const boxId = uid('box');
    const composedLoc = formatFreezerLocation({ storageZone, freezerName, shelfRack, freezerLocation });
    const parsed = parseFreezerLocation(composedLoc, { storageZone, freezerName, shelfRack });
    const box = {
      boxId,
      name: (name || '').trim() || `冻存盒 (${dim.data.rows}×${dim.data.cols})`,
      freezerLocation: composedLoc,
      storageZone: parsed.storageZone,
      freezerName: parsed.freezerName,
      shelfRack: parsed.shelfRack,
      rows: dim.data.rows,
      cols: dim.data.cols,
      specLabel: `${dim.data.rows}×${dim.data.cols}`,
      createdAt: today,
      updatedAt: today,
      notes: (notes || '').trim(),
      slots: {}
    };

    const res = validateCryoBox(box);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('biobank', res.data);
    this.state.selectedBoxId = boxId;
    this.state.selectedSlotCoord = 'A1';
    this.state.highlightedSlotCoords = [];
    this.state.boxSelectedCoords = [];
    this.state.cryoBatchDraft = null;
    await this.reloadCollections(['biobank']);
    this.toast(`已新建 ${dim.data.rows}×${dim.data.cols} 冻存盒「${res.data.name}」`, 'success');
    return true;
  },

  async commitCryoPhotoImport(draft) {
    if (!draft) return false;
    const today = toLocalDateString(new Date());
    const defaultTissue = String(draft.defaultTissueType || '').trim() || '冻存样本';
    const rawSlots = Object.values(draft.slots || {}).filter(
      (s) => s && s.coord && (String(s.label || '').trim() || String(s.tissueType || '').trim() || String(s.animalId || '').trim())
    );

    if (draft.mode === 'append') {
      const box = clone(this.state.biobank.find((b) => b.boxId === draft.targetBoxId));
      if (!box) {
        this.toast('未找到目标冻存盒', 'error');
        return false;
      }
      let added = 0;
      let skipped = 0;
      const strategy = draft.mergeStrategy === 'overwrite' ? 'overwrite' : 'fill_empty';
      for (const s of rawSlots) {
        const existing = box.slots?.[s.coord];
        if (existing && existing.status !== 'used' && strategy === 'fill_empty') {
          skipped += 1;
          continue;
        }
        const tissueType = String(s.tissueType || '').trim() || defaultTissue;
        const animalId = String(s.animalId || '').trim() || null;
        box.slots[s.coord] = {
          sampleId: existing?.sampleId || uid('smp'),
          coord: s.coord,
          label: String(s.label || '').trim() || `${animalId || ''} ${tissueType}`.trim(),
          cohortId: existing?.cohortId || null,
          animalId,
          tissueType,
          harvestDate: String(s.harvestDate || '').trim() || existing?.harvestDate || today,
          color: existing?.color || '#1E5A94',
          status: 'stored',
          notes: String(s.notes || '').trim()
        };
        added += 1;
      }
      box.updatedAt = today;
      const res = validateCryoBox(box);
      if (!res.ok) {
        this.toast(res.errors.join('；'), 'error');
        return false;
      }
      await this.adapter.put('biobank', res.data);
      this.state.selectedBoxId = box.boxId;
      this.state.biobankViewMode = 'grid';
      this.state.cryoBatchDraft = null;
      await this.reloadCollections(['biobank']);
      this.toast(`已补充导入 ${added} 个样本${skipped > 0 ? `（保留原有 ${skipped} 格）` : ''}`, 'success');
      return true;
    }

    // mode === 'new'
    const rows = Number(draft.rows || 9);
    const cols = Number(draft.cols || 9);
    const dim = validateGridDimensions(rows, cols);
    if (!dim.ok) {
      this.toast(dim.errors.join('；'), 'error');
      return false;
    }
    const storageZone = draft.storageZone || '-80℃';
    const freezerName = String(draft.freezerName || '').trim();
    const shelfRack = String(draft.shelfRack || '').trim();
    const composedLoc = formatFreezerLocation({ storageZone, freezerName, shelfRack });
    const parsed = parseFreezerLocation(composedLoc, { storageZone, freezerName, shelfRack });
    const boxId = uid('box');
    const slots = {};
    for (const s of rawSlots) {
      const tissueType = String(s.tissueType || '').trim() || defaultTissue;
      const animalId = String(s.animalId || '').trim() || null;
      slots[s.coord] = {
        sampleId: uid('smp'),
        coord: s.coord,
        label: String(s.label || '').trim() || `${animalId || ''} ${tissueType}`.trim(),
        cohortId: null,
        animalId,
        tissueType,
        harvestDate: String(s.harvestDate || '').trim() || today,
        color: '#1E5A94',
        status: 'stored',
        notes: String(s.notes || '').trim()
      };
    }
    const box = {
      boxId,
      name: String(draft.boxName || '').trim() || `拍照导入冻存盒 (${dim.data.rows}×${dim.data.cols})`,
      freezerLocation: composedLoc,
      storageZone: parsed.storageZone,
      freezerName: parsed.freezerName,
      shelfRack: parsed.shelfRack,
      rows: dim.data.rows,
      cols: dim.data.cols,
      specLabel: `${dim.data.rows}×${dim.data.cols}`,
      createdAt: today,
      updatedAt: today,
      notes: String(draft.notes || '').trim(),
      slots
    };
    const res = validateCryoBox(box);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('biobank', res.data);
    this.state.selectedBoxId = boxId;
    this.state.biobankViewMode = 'grid';
    this.state.selectedSlotCoord = Object.keys(slots)[0] || 'A1';
    this.state.highlightedSlotCoords = [];
    this.state.boxSelectedCoords = [];
    this.state.cryoBatchDraft = null;
    await this.reloadCollections(['biobank']);
    this.toast(`已创建冻存盒「${res.data.name}」并导入 ${Object.keys(slots).length} 个样本`, 'success');
    return true;
  },

  async updateCryoSlot(boxId, coord, payload) {
    const box = clone(this.state.biobank.find((b) => b.boxId === boxId));
    if (!box) return false;
    const today = toLocalDateString(new Date());
    const existing = box.slots[coord];
    const tissueType = (payload.tissueType || '').trim();
    if (!tissueType) {
      this.toast('请填写组织/样本类型', 'error');
      return false;
    }
    const animalId = (payload.animalId || '').trim() || null;
    box.slots[coord] = {
      sampleId: existing?.sampleId || uid('smp'),
      coord,
      label: (payload.label || '').trim() || `${animalId || ''} ${tissueType}`.trim(),
      cohortId: payload.cohortId || existing?.cohortId || null,
      animalId,
      tissueType,
      harvestDate: payload.harvestDate || existing?.harvestDate || today,
      color: payload.color || existing?.color || '#3F6F58',
      status: payload.status || 'stored',
      notes: (payload.notes || '').trim()
    };
    box.updatedAt = today;

    const res = validateCryoBox(box);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('biobank', res.data);
    this.state.cryoBatchDraft = null;
    await this.reloadCollections(['biobank']);
    this.toast(`冻存格 ${coord} 已保存`, 'success');
    return true;
  },

  async batchSaveCryoSlots(boxId, draftRows = {}, removedCoords = []) {
    const box = clone(this.state.biobank.find((b) => b.boxId === boxId));
    if (!box) {
      this.toast('未找到目标冻存盒', 'error');
      return false;
    }
    const today = toLocalDateString(new Date());
    let updatedCount = 0;
    let removedCount = 0;

    for (const coord of removedCoords || []) {
      if (box.slots[coord]) {
        delete box.slots[coord];
        removedCount += 1;
      }
    }

    for (const [coord, row] of Object.entries(draftRows || {})) {
      if (!row) continue;
      const existing = box.slots[coord];
      const tissueType = String(row.tissueType || '').trim() || existing?.tissueType || '冻存样本';
      const animalId = String(row.animalId || '').trim() || null;
      const label = String(row.label || '').trim() || `${animalId || ''} ${tissueType}`.trim();
      const notes = String(row.notes || '').trim();
      const status = row.status === 'used' ? 'used' : 'stored';
      const changed =
        !existing ||
        existing.label !== label ||
        existing.tissueType !== tissueType ||
        (existing.animalId || null) !== animalId ||
        (existing.notes || '') !== notes ||
        (existing.status === 'used' ? 'used' : 'stored') !== status;
      if (changed) {
        box.slots[coord] = {
          sampleId: existing?.sampleId || uid('smp'),
          coord,
          label,
          cohortId: existing?.cohortId || null,
          animalId,
          tissueType,
          harvestDate: existing?.harvestDate || today,
          color: existing?.color || '#3F6F58',
          status,
          notes
        };
        updatedCount += 1;
      }
    }

    if (updatedCount === 0 && removedCount === 0) {
      this.toast('没有需要保存的改动', 'info');
      return true;
    }

    box.updatedAt = today;
    const res = validateCryoBox(box);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('biobank', res.data);
    this.state.cryoBatchDraft = null;
    await this.reloadCollections(['biobank']);
    this.toast(
      `已批量保存 ${updatedCount} 条修改${removedCount > 0 ? `，移除 ${removedCount} 格` : ''}`,
      'success'
    );
    return true;
  },

  async batchUpdateSlotStatus(boxId, coords, targetStatus) {
    const box = clone(this.state.biobank.find((b) => b.boxId === boxId));
    if (!box) return;
    let count = 0;
    for (const coord of coords) {
      if (box.slots[coord]) {
        if (targetStatus === 'empty') {
          delete box.slots[coord];
        } else {
          box.slots[coord].status = targetStatus;
        }
        count += 1;
      }
    }
    if (count === 0) {
      this.toast('选中的格子中没有可操作的样本', 'info');
      return;
    }
    box.updatedAt = toLocalDateString(new Date());
    await this.adapter.put('biobank', box);
    this.state.boxSelectedCoords = [];
    this.state.cryoBatchDraft = null;
    await this.reloadCollections(['biobank']);
    const label = targetStatus === 'used' ? '已标记为已用完' : targetStatus === 'empty' ? '已清空' : '已恢复为在库';
    this.toast(`已对 ${count} 个冻存格完成「${label}」`, 'success');
  },

  async batchMoveSlots(sourceBoxId, coords, targetBoxId) {
    const sourceBox = clone(this.state.biobank.find((b) => b.boxId === sourceBoxId));
    if (!sourceBox) return false;

    const movableCoords = coords.filter((c) => sourceBox.slots[c] && sourceBox.slots[c].status !== 'used');
    if (movableCoords.length === 0) {
      this.toast('请选择包含在库样本的格子后再批量移动', 'info');
      return false;
    }

    const targetBox =
      sourceBoxId === targetBoxId
        ? sourceBox
        : clone(this.state.biobank.find((b) => b.boxId === targetBoxId));

    if (!targetBox) {
      this.toast('未找到目标冻存盒', 'error');
      return false;
    }

    const empty = findEmptyCoords(targetBox.rows, targetBox.cols, targetBox.slots, movableCoords.length);
    if (!empty.ok) {
      this.toast(empty.errors.join('；'), 'error');
      return false;
    }

    const movedEntries = movableCoords.map((c) => sourceBox.slots[c]);
    for (const c of movableCoords) {
      delete sourceBox.slots[c];
    }
    movedEntries.forEach((entry, idx) => {
      const destCoord = empty.coords[idx];
      targetBox.slots[destCoord] = {
        ...entry,
        coord: destCoord
      };
    });

    const today = toLocalDateString(new Date());
    sourceBox.updatedAt = today;
    targetBox.updatedAt = today;

    await this.adapter.put('biobank', sourceBox);
    if (sourceBoxId !== targetBoxId) {
      await this.adapter.put('biobank', targetBox);
    }
    this.state.boxSelectedCoords = [];
    this.state.boxMultiSelectMode = false;
    this.state.selectedBoxId = targetBox.boxId;
    this.state.highlightedSlotCoords = empty.coords;
    this.state.cryoBatchDraft = null;
    await this.reloadCollections(['biobank']);
    this.toast(`已将 ${movedEntries.length} 个样本移入「${targetBox.name}」(${empty.coords.join(', ')})`, 'success');
    return true;
  },

  async updateCryoBoxInfo(boxId, patch) {
    const box = clone(this.state.biobank.find((b) => b.boxId === boxId));
    if (!box) return false;
    box.name = (patch.name || '').trim();
    const composedLoc = formatFreezerLocation({
      storageZone: patch.storageZone || box.storageZone || '-80℃',
      freezerName: patch.freezerName ?? '',
      shelfRack: patch.shelfRack ?? '',
      freezerLocation: patch.freezerLocation || box.freezerLocation
    });
    const parsed = parseFreezerLocation(composedLoc, {
      storageZone: patch.storageZone || box.storageZone,
      freezerName: patch.freezerName,
      shelfRack: patch.shelfRack
    });
    box.freezerLocation = composedLoc;
    box.storageZone = parsed.storageZone;
    box.freezerName = parsed.freezerName;
    box.shelfRack = parsed.shelfRack;
    box.notes = (patch.notes || '').trim();
    box.updatedAt = toLocalDateString(new Date());
    const res = validateCryoBox(box);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('biobank', res.data);
    await this.reloadCollections(['biobank']);
    this.toast(`已更新冻存盒「${res.data.name}」`, 'success');
    return true;
  },

  async deleteCryoBox(boxId) {
    await this.adapter.delete('biobank', boxId);
    if (this.state.selectedBoxId === boxId) {
      this.state.selectedBoxId = null;
      this.state.selectedSlotCoord = 'A1';
      this.state.highlightedSlotCoords = [];
      this.state.boxSelectedCoords = [];
      this.state.cryoBatchDraft = null;
    }
    await this.reloadCollections(['biobank']);
    this.toast('已删除冻存盒', 'info');
    return true;
  },

  async addRecipe(payload) {
    const recipe = {
      recipeId: uid('rec'),
      name: (payload.name || '').trim(),
      category: (payload.category || '').trim() || '常用缓冲液',
      baseVolumeMl: Number(payload.baseVolumeMl),
      ph: (payload.ph || '').trim(),
      storage: (payload.storage || '').trim() || '室温',
      benchTip: (payload.benchTip || '').trim(),
      components: payload.components
    };
    const res = validateRecipe(recipe);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('recipes', res.data);
    this.state.selectedRecipeId = res.data.recipeId;
    this.state.recipeTargetVolumeMl = res.data.baseVolumeMl;
    await this.reloadCollections(['recipes']);
    this.toast(`已新增配方「${res.data.name}」`, 'success');
    return true;
  },

  async updateRecipe(recipeId, payload) {
    const existing = this.state.recipes.find((r) => r.recipeId === recipeId);
    if (!existing) return false;
    const recipe = {
      ...clone(existing),
      name: (payload.name || '').trim(),
      category: (payload.category || '').trim() || '常用缓冲液',
      baseVolumeMl: Number(payload.baseVolumeMl),
      ph: (payload.ph || '').trim(),
      storage: (payload.storage || '').trim() || '室温',
      benchTip: (payload.benchTip || '').trim(),
      components: payload.components
    };
    const res = validateRecipe(recipe);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('recipes', res.data);
    this.state.recipeTargetVolumeMl = res.data.baseVolumeMl;
    await this.reloadCollections(['recipes']);
    this.toast(`已更新配方「${res.data.name}」`, 'success');
    return true;
  },

  async deleteRecipe(recipeId) {
    await this.adapter.delete('recipes', recipeId);
    if (this.state.selectedRecipeId === recipeId) {
      this.state.selectedRecipeId = null;
      this.state.recipeTargetVolumeMl = null;
    }
    await this.reloadCollections(['recipes']);
    this.toast('已删除配方', 'info');
    return true;
  },

  async addTemplate({ name, category, description, stepsText }) {
    let steps;
    try {
      steps = parseSopStepsText(stepsText);
    } catch (err) {
      this.toast((err?.message || String(err)), 'error');
      return false;
    }
    const tpl = {
      templateId: uid('tpl'),
      name: (name || '').trim(),
      category: (category || '').trim() || '常规实验',
      description: (description || '').trim(),
      steps
    };
    const res = validateTemplate(tpl);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('templates', res.data);
    await this.reloadCollections(['templates']);
    this.toast(`已新增 SOP 模板「${res.data.name}」`, 'success');
    return true;
  },

  async updateTemplate(templateId, { name, category, description, stepsText }) {
    const existing = this.state.templates.find((t) => t.templateId === templateId);
    if (!existing) return false;
    let steps;
    try {
      steps = parseSopStepsText(stepsText);
    } catch (err) {
      this.toast((err?.message || String(err)), 'error');
      return false;
    }
    const tpl = {
      ...clone(existing),
      name: (name || '').trim(),
      category: (category || '').trim() || '常规实验',
      description: (description || '').trim(),
      steps
    };
    const res = validateTemplate(tpl);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('templates', res.data);
    await this.reloadCollections(['templates']);
    this.toast(`已更新 SOP 模板「${res.data.name}」`, 'success');
    return true;
  },

  async deleteTemplate(templateId) {
    await this.adapter.delete('templates', templateId);
    await this.reloadCollections(['templates']);
    this.toast('已删除 SOP 模板', 'info');
    return true;
  },

  async deleteEntityConfirmed({ entityType, entityId, parentId } = {}) {
    if (entityType === 'schedules') return this.deleteSchedule(entityId);
    if (entityType === 'schedule_step') return this.deleteScheduleStep(parentId, entityId);
    if (entityType === 'cohorts') return this.deleteCohort(entityId);
    if (entityType === 'cages') return this.deleteCage(parentId, entityId);
    if (entityType === 'animals') return this.deleteAnimal(parentId, entityId);
    if (entityType === 'breedings') return this.deleteBreeding(entityId);
    if (entityType === 'breeding-litter') return this.deleteBreedingLitter(parentId, entityId);
    if (entityType === 'projects') return this.deleteProject(entityId);
    if (entityType === 'project-entry') return this.deleteProjectEntry(parentId, entityId);
    if (entityType === 'assays') return this.deleteAssay(entityId);
    if (entityType === 'gel_lane') return this.deleteGelLane(parentId, Number(entityId));
    if (entityType === 'biobank') return this.deleteCryoBox(entityId);
    if (entityType === 'reagents') return this.deleteReagent(entityId);
    if (entityType === 'recipes') return this.deleteRecipe(entityId);
    if (entityType === 'templates') return this.deleteTemplate(entityId);
    if (entityType === 'dilutions') return this.deleteDilutionRecord(entityId);
    return false;
  },

  async applySopTemplate(templateId, options) {
    const tpl = this.state.templates.find((t) => t.templateId === templateId);
    if (!tpl) return false;
    const sched = instantiateSopTemplate(tpl, {
      scheduleId: uid('sched'),
      startDate: options.startDate || toLocalDateString(new Date()),
      title: (options.title || '').trim() || `${tpl.name} (${options.startDate || toLocalDateString(new Date())})`,
      linkedCohortId: options.linkedCohortId || null,
      linkedCageIds: options.linkedCageIds || []
    });

    const res = validateSchedule(sched);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('schedules', res.data);
    await this.reloadCollections(['schedules']);
    this.toast(`已套用 SOP「${tpl.name}」，生成 ${res.data.steps.length} 个排期步骤`, 'success', {
      label: '去今天页查看',
      onClick: () => this.setActiveTab('today')
    });
    return true;
  },

  async rollbackAuditLog(logId) {
    const log = clone(this.state.audit_logs.find((l) => l.logId === logId));
    if (!log) return;
    if (log.rolledBack) {
      this.toast('该日志已经执行过回滚', 'info');
      return;
    }
    const collection = log.entityType;
    if (!COLLECTIONS.includes(collection)) {
      this.toast(`不支持回滚实体类型: ${collection}`, 'error');
      return;
    }

    const snapshot = clone(log.beforeSnapshot);
    const idField = ID_FIELDS[collection];
    if (!snapshot || !snapshot[idField]) {
      this.toast('旧快照数据不完整，无法回滚', 'error');
      return;
    }

    await this.adapter.put(collection, snapshot);
    log.rolledBack = true;
    log.rolledBackAt = new Date().toISOString();
    await this.adapter.put('audit_logs', log);
    await this.reloadCollections([collection, 'audit_logs']);
    this.toast(`已回滚「${log.targetPath}」至操作前完整快照！`, 'success');
  },

  async addReagent(payload) {
    const check = validateReagent({
      reagentId: uid('reag'),
      ...payload,
      updatedAt: new Date().toISOString()
    });
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('reagents', check.data);
    await this.reloadCollections(['reagents']);
    this.toast(`已录入「${check.data.name}」`, 'success');
    return true;
  },

  async updateReagent(reagentId, payload) {
    const existing = this.state.reagents.find((r) => r.reagentId === reagentId);
    if (!existing) return false;
    const check = validateReagent({
      ...existing,
      ...payload,
      reagentId,
      updatedAt: new Date().toISOString()
    });
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('reagents', check.data);
    await this.reloadCollections(['reagents']);
    this.toast(`已更新「${check.data.name}」`, 'success');
    return true;
  },

  async deleteReagent(reagentId) {
    await this.adapter.delete('reagents', reagentId);
    await this.reloadCollections(['reagents']);
    this.toast('已删除抗体/试剂记录', 'info');
    return true;
  },

  async cycleReagentStockStatus(reagentId) {
    const existing = this.state.reagents.find((r) => r.reagentId === reagentId);
    if (!existing) return false;
    const order = ['ok', 'low', 'empty'];
    const next = order[(order.indexOf(existing.stockStatus) + 1) % order.length];
    return this.updateReagent(reagentId, { stockStatus: next });
  }
};
