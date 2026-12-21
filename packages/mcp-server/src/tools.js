import fs from 'node:fs/promises';
import path from 'node:path';
import {
  addDaysToDateString,
  instantiateSopTemplate,
  planEndpointHarvest,
  toLocalDateString,
  validateAssay,
  validateBreeding,
  validateCohort,
  validateCryoBox,
  validateDilution,
  validateProject,
  validateReagent,
  validateSchedule
} from '../../shared/src/index.js';
import {
  DEFAULT_MARKER_PROFILES,
  DEFAULT_PROCESSING,
  GelImagePipeline,
  buildGelNoteResultSidecar,
  detectMarkerRegion,
  inspectImageHeader,
  rectToLaneCorners
} from '../../gelnote-core/src/index.js';
import { decodePngBuffer } from './png-decode.js';
import { validateCollectionName } from './storage.js';

export const TOOL_DEFINITIONS = [
  {
    name: 'list_entities',
    description:
      '列出指定集合中的全部实体（cohorts / biobank / reagents / breedings / projects / assays / templates / schedules / recipes / dilutions / audit_logs）。只读操作。',
    inputSchema: {
      type: 'object',
      properties: {
        collection: {
          type: 'string',
          enum: ['cohorts', 'biobank', 'reagents', 'breedings', 'projects', 'assays', 'templates', 'schedules', 'recipes', 'dilutions', 'audit_logs']
        },
        summaryOnly: { type: 'boolean', description: '为 true 时只返回核心摘要字段' }
      },
      required: ['collection']
    }
  },
  {
    name: 'get_entity',
    description: '按集合与 ID 读取单个分片 JSON 实体详情。只读操作。',
    inputSchema: {
      type: 'object',
      properties: {
        collection: {
          type: 'string',
          enum: ['cohorts', 'biobank', 'reagents', 'breedings', 'projects', 'assays', 'templates', 'schedules', 'recipes', 'dilutions', 'audit_logs']
        },
        entityId: { type: 'string' }
      },
      required: ['collection', 'entityId']
    }
  },
  {
    name: 'search_samples',
    description: '按关键词、animalId、组织类型或状态搜索所有 -80℃ 冻存盒中的样本坐标与溯源信息。只读操作。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        animalId: { type: 'string' },
        tissueType: { type: 'string' },
        status: { type: 'string', enum: ['stored', 'used'] }
      }
    }
  },
  {
    name: 'upsert_cohort',
    description: '创建或更新动物批次 JSON（cohorts/{cohortId}.json），强制通过 Zod 校验并在修改已有文件前写快照到 audit_logs/。',
    inputSchema: {
      type: 'object',
      properties: {
        cohort: { type: 'object', description: '完整 cohort 对象（包含 cohortId, name, strain, modelingMethod, cages, animals）' },
        summary: { type: 'string' }
      },
      required: ['cohort']
    }
  },
  {
    name: 'log_animal_measurements',
    description: '记录指定动物笼位的巡检打卡或批量更新个体基因型/状态/测量记录（修改前自动写入 audit_logs 快照）。',
    inputSchema: {
      type: 'object',
      properties: {
        cohortId: { type: 'string' },
        cageId: { type: 'string' },
        markCageChecked: { type: 'boolean' },
        checkNote: { type: 'string' },
        nextCheckAt: { type: 'string' },
        animalUpdates: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              animalId: { type: 'string' },
              genotype: { type: 'string' },
              status: { type: 'string', enum: ['alive', 'harvested', 'euthanized', 'dead'] },
              notes: { type: 'string' },
              weightG: { type: 'number' },
              measurementNote: { type: 'string' }
            },
            required: ['animalId']
          }
        }
      },
      required: ['cohortId']
    }
  },
  {
    name: 'batch_store_samples',
    description: '终点取材批量入库：按顺序为多只小鼠的多类组织分配指定 -80℃ 冻存盒空位，并可选同步将小鼠标为 harvested（带写前快照）。',
    inputSchema: {
      type: 'object',
      properties: {
        boxId: { type: 'string' },
        cohortId: { type: 'string' },
        animalIds: { type: 'array', items: { type: 'string' } },
        tissues: { type: 'array', items: { type: 'string' } },
        harvestDate: { type: 'string' },
        markHarvested: { type: 'boolean' }
      },
      required: ['boxId', 'cohortId', 'animalIds', 'tissues']
    }
  },
  {
    name: 'create_assay',
    description: '创建或更新分子实验（支持自定义行列孔板 plate_96、核酸电泳 dna_gel 或 CRISPR 纳米孔测序质控 crispr_qc）。',
    inputSchema: {
      type: 'object',
      properties: {
        assay: { type: 'object' },
        summary: { type: 'string' }
      },
      required: ['assay']
    }
  },
  {
    name: 'apply_sop_template',
    description: '套用相对时间 SOP 模板生成带具体日期/时间的排期计划写入 schedules/。',
    inputSchema: {
      type: 'object',
      properties: {
        templateId: { type: 'string' },
        startDate: { type: 'string', description: 'YYYY-MM-DD' },
        title: { type: 'string' },
        linkedCohortId: { type: 'string' },
        linkedCageIds: { type: 'array', items: { type: 'string' } }
      },
      required: ['templateId']
    }
  },
  {
    name: 'rollback_audit_log',
    description: '根据 audit_logs/{logId}.json 中的 beforeSnapshot 完整旧文件快照一键回滚实体。',
    inputSchema: {
      type: 'object',
      properties: {
        logId: { type: 'string' }
      },
      required: ['logId']
    }
  },
  {
    name: 'save_dilution',
    description: '保存稀释计算记录 JSON（dilutions/{dilutionId}.json），强制通过 Schema 校验并在覆盖前写快照到 audit_logs/。',
    inputSchema: {
      type: 'object',
      properties: {
        dilution: { type: 'object', description: '完整 dilution 记录对象（包含 dilutionId, title, targetConc, targetUnit, items 等）' },
        summary: { type: 'string' }
      },
      required: ['dilution']
    }
  },
  {
    name: 'save_reagent',
    description: '创建或更新抗体与试剂记录（reagents/{reagentId}.json），强制通过 Schema 校验并在覆盖前写快照到 audit_logs/。',
    inputSchema: {
      type: 'object',
      properties: {
        reagent: { type: 'object', description: '完整 reagent 对象（包含 reagentId, name, category 等）' },
        summary: { type: 'string' }
      },
      required: ['reagent']
    }
  },
  {
    name: 'save_breeding',
    description: '创建或更新小鼠繁育配笼与产仔记录（breedings/{breedingId}.json），强制通过 Schema 校验并在覆盖前写快照到 audit_logs/。',
    inputSchema: {
      type: 'object',
      properties: {
        breeding: { type: 'object', description: '完整 breeding 对象（包含 breedingId, name, fatherEarTag/motherEarTag, litters 等）' },
        summary: { type: 'string' }
      },
      required: ['breeding']
    }
  },
  {
    name: 'save_project',
    description: '创建或更新课题与 ELN 实验记录（projects/{projectId}.json），强制通过 Schema 校验并在覆盖前写快照到 audit_logs/。',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'object', description: '完整 project 对象（包含 projectId, name, entries 等）' },
        summary: { type: 'string' }
      },
      required: ['project']
    }
  },
  {
    name: 'gelnote_list_marker_profiles',
    description: '列出 GelNote 内置全部 DNA Marker 标准条带库（DL2000 Plus / Marker I-IV / NEB 1kb 等）。只读操作。',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'gelnote_inspect_image',
    description: '检查指定胶图文件头信息、尺寸、DPI 与 SHA-256 指纹，不修改原图。只读操作。',
    inputSchema: {
      type: 'object',
      properties: {
        imagePath: { type: 'string', description: '胶图路径（绝对路径或相对于 LAB_DATA_DIR/media 的路径）' }
      },
      required: ['imagePath']
    }
  },
  {
    name: 'gelnote_detect_lane',
    description: '对 PNG 胶图的指定矩形框执行 GelNote 自动峰检测与保守 bp 映射。条带数不匹配时严禁猜值，强制标记 needsReview=true。只读操作。',
    inputSchema: {
      type: 'object',
      properties: {
        imagePath: { type: 'string', description: 'PNG 图片路径' },
        imageBase64: { type: 'string', description: '可选：直接传入 PNG Base64 编码内容' },
        profileId: { type: 'string', description: 'Marker 型号 ID（见 gelnote_list_marker_profiles）' },
        laneRect: {
          type: 'object',
          properties: {
            x1: { type: 'number' },
            y1: { type: 'number' },
            x2: { type: 'number' },
            y2: { type: 'number' }
          },
          required: ['x1', 'y1', 'x2', 'y2']
        },
        processing: { type: 'object' },
        labelSide: { type: 'string', enum: ['left', 'right'] },
        sensitivity: { type: 'number' },
        polarity: { type: 'string', enum: ['auto', 'light-on-dark', 'dark-on-light'] }
      },
      required: ['profileId', 'laneRect']
    }
  },
  {
    name: 'gelnote_record_result',
    description: '将胶图 Marker/sidecar/泳道结果写回 assays/{assayId}.json（绝不内嵌原图像素），并可选同步基因型到 cohorts/，写入前自动留存快照。',
    inputSchema: {
      type: 'object',
      properties: {
        assayId: { type: 'string' },
        marker: { type: 'object' },
        sidecar: { type: 'object' },
        annotations: { type: 'array', items: { type: 'object' } },
        processing: { type: 'object' },
        laneCalls: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              laneNumber: { type: 'number' },
              animalId: { type: 'string' },
              cohortId: { type: 'string' },
              observedBandsBp: { type: 'array', items: { type: 'number' } },
              calledGenotype: { type: 'string' }
            },
            required: ['laneNumber']
          }
        },
        writeBackGenotypes: { type: 'boolean' },
        reviewedBy: { type: 'string' },
        reviewedAt: { type: 'string' }
      },
      required: ['assayId']
    }
  }
];

async function resolveImageBytes(storage, imagePath, imageBase64) {
  if (imageBase64) {
    const clean = String(imageBase64).replace(/^data:image\/[^;]+;base64,/, '');
    return { bytes: Buffer.from(clean, 'base64'), name: imagePath || 'inline.png' };
  }
  const rawPath = String(imagePath || '').trim();
  if (!rawPath || rawPath.includes('\0')) {
    throw new Error('请提供有效的 imagePath 或 imageBase64');
  }
  const candidates = path.isAbsolute(rawPath)
    ? [rawPath]
    : [path.resolve(storage.dataDir, 'media', rawPath), path.resolve(storage.dataDir, rawPath)];

  for (const candidate of candidates) {
    try {
      const bytes = await fs.readFile(candidate);
      return { bytes, name: path.basename(candidate) };
    } catch (err) {
      if (err && err.code !== 'ENOENT') throw err;
    }
  }
  throw new Error(`未找到胶图文件: ${rawPath}`);
}

export function createToolExecutor(storage) {
  return async function executeTool(name, args = {}) {
    switch (name) {
      case 'list_entities': {
        const col = validateCollectionName(args.collection);
        const items = await storage.listEntities(col);
        if (!args.summaryOnly) {
          return { collection: col, count: items.length, items };
        }
        const summaries = items.map((item) => {
          if (col === 'cohorts') {
            return {
              cohortId: item.cohortId,
              name: item.name,
              strain: item.strain,
              cages: item.cages?.length || 0,
              animals: item.animals?.length || 0
            };
          }
          if (col === 'biobank') {
            const occupied = Object.values(item.slots || {}).filter((s) => s.status !== 'used').length;
            return {
              boxId: item.boxId,
              name: item.name,
              specLabel: item.specLabel,
              storageZone: item.storageZone,
              freezerName: item.freezerName,
              shelfRack: item.shelfRack,
              freezerLocation: item.freezerLocation,
              occupiedSlots: occupied,
              totalSlots: item.rows * item.cols
            };
          }
          if (col === 'reagents') {
            return {
              reagentId: item.reagentId,
              name: item.name,
              category: item.category,
              targetProtein: item.targetProtein,
              expectedKda: item.expectedKda,
              catalogNo: item.catalogNo,
              storageZone: item.storageZone,
              stockStatus: item.stockStatus
            };
          }
          if (col === 'breedings') {
            return {
              breedingId: item.breedingId,
              name: item.name,
              strain: item.strain,
              status: item.status,
              litterCount: item.litters?.length || 0,
              updatedAt: item.updatedAt
            };
          }
          if (col === 'projects') {
            return {
              projectId: item.projectId,
              name: item.name,
              status: item.status,
              entryCount: item.entries?.length || 0,
              updatedAt: item.updatedAt
            };
          }
          if (col === 'assays') {
            return {
              assayId: item.assayId,
              name: item.name,
              type: item.type,
              hasGelNote: Boolean(item.gelNote?.mediaId || item.gelNote?.sidecar)
            };
          }
          if (col === 'dilutions') {
            return {
              dilutionId: item.dilutionId,
              title: item.title,
              targetConc: item.targetConc,
              targetUnit: item.targetUnit,
              itemCount: item.items?.length || 0,
              createdAt: item.createdAt
            };
          }
          return item;
        });
        return { collection: col, count: summaries.length, items: summaries };
      }

      case 'get_entity': {
        const col = validateCollectionName(args.collection);
        const entity = await storage.getEntity(col, args.entityId);
        if (!entity) {
          throw new Error(`实体不存在: ${col}/${args.entityId}.json`);
        }
        return entity;
      }

      case 'search_samples': {
        const boxes = await storage.listEntities('biobank');
        const q = String(args.query || '').trim().toLowerCase();
        const matches = [];
        for (const box of boxes) {
          for (const slot of Object.values(box.slots || {})) {
            if (args.animalId && slot.animalId !== args.animalId) continue;
            if (args.tissueType && slot.tissueType !== args.tissueType) continue;
            if (args.status && slot.status !== args.status) continue;
            if (q) {
              const hay = [
                slot.label,
                slot.animalId,
                slot.sampleId,
                slot.tissueType,
                slot.coord,
                slot.notes,
                box.name
              ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();
              if (!hay.includes(q)) continue;
            }
            matches.push({
              boxId: box.boxId,
              boxName: box.name,
              freezerLocation: box.freezerLocation,
              ...slot
            });
          }
        }
        return { count: matches.length, matches };
      }

      case 'upsert_cohort': {
        const res = validateCohort(args.cohort);
        if (!res.ok) {
          throw new Error(`Cohort 数据校验失败: ${res.errors.join('; ')}`);
        }
        return storage.putWithAudit('cohorts', res.data, {
          toolName: 'upsert_cohort',
          summary: args.summary || `写入或更新动物批次 ${res.data.cohortId}`,
          afterSummary: `${res.data.cages.length} 笼, ${res.data.animals.length} 只动物`
        });
      }

      case 'log_animal_measurements': {
        storage.assertWritable('log_animal_measurements');
        const cohort = await storage.getEntity('cohorts', args.cohortId);
        if (!cohort) throw new Error(`未找到动物批次: ${args.cohortId}`);
        const updated = JSON.parse(JSON.stringify(cohort));
        const notes = [];

        if (args.cageId) {
          const cage = (updated.cages || []).find((c) => c.cageId === args.cageId);
          if (!cage) throw new Error(`未找到笼位: ${args.cageId}`);
          if (args.markCageChecked) {
            const today = toLocalDateString(new Date());
            cage.lastCheckedAt = today;
            cage.nextCheckAt = args.nextCheckAt || addDaysToDateString(today, cage.checkIntervalDays || 3);
            cage.checkHistory = [
              {
                checkedAt: new Date().toISOString(),
                note: args.checkNote || 'MCP AI 辅助记录巡检完成'
              },
              ...(cage.checkHistory || [])
            ];
            notes.push(`笼位 ${args.cageId} 巡检打卡`);
          } else if (args.nextCheckAt) {
            cage.nextCheckAt = args.nextCheckAt;
          }
        }

        if (Array.isArray(args.animalUpdates)) {
          for (const upd of args.animalUpdates) {
            const animal = (updated.animals || []).find((a) => a.animalId === upd.animalId);
            if (!animal) throw new Error(`未找到小鼠个体: ${upd.animalId}`);
            if (upd.genotype !== undefined) animal.genotype = upd.genotype;
            if (upd.status !== undefined) animal.status = upd.status;
            const extraParts = [];
            if (upd.weightG !== undefined) extraParts.push(`体重=${upd.weightG}g`);
            if (upd.measurementNote) extraParts.push(upd.measurementNote);
            if (upd.notes !== undefined) {
              animal.notes = upd.notes;
            } else if (extraParts.length > 0) {
              animal.notes = [animal.notes, extraParts.join(' ')].filter(Boolean).join('；');
            }
            notes.push(`${upd.animalId}`);
          }
        }

        const res = validateCohort(updated);
        if (!res.ok) throw new Error(`数据校验失败: ${res.errors.join('; ')}`);
        return storage.putWithAudit('cohorts', res.data, {
          toolName: 'log_animal_measurements',
          summary: `更新 ${args.cohortId}: ${notes.join(', ') || '记录更新'}`,
          afterSummary: `完成 ${notes.length} 项记录更新`
        });
      }

      case 'batch_store_samples': {
        storage.assertWritable('batch_store_samples');
        const box = await storage.getEntity('biobank', args.boxId);
        if (!box) throw new Error(`未找到冻存盒: ${args.boxId}`);
        const cohort = await storage.getEntity('cohorts', args.cohortId);
        if (!cohort) throw new Error(`未找到动物批次: ${args.cohortId}`);

        const targetAnimals = (cohort.animals || []).filter((a) => args.animalIds.includes(a.animalId));
        if (targetAnimals.length !== args.animalIds.length) {
          throw new Error('部分 animalIds 不存在于指定 cohort 中');
        }
        const harvestDate = args.harvestDate || toLocalDateString(new Date());
        const plan = planEndpointHarvest(box, targetAnimals, args.tissues, harvestDate);
        if (!plan.ok) {
          throw new Error(`冻存分配失败: ${plan.errors.join('; ')}`);
        }

        const nextBox = JSON.parse(JSON.stringify(box));
        for (const entry of plan.entries) {
          nextBox.slots[entry.coord] = entry;
        }
        nextBox.updatedAt = harvestDate;

        const boxCheck = validateCryoBox(nextBox);
        if (!boxCheck.ok) throw new Error(`冻存盒校验失败: ${boxCheck.errors.join('; ')}`);

        const coordsList = plan.entries.map((e) => e.coord);
        const boxRes = await storage.putWithAudit('biobank', boxCheck.data, {
          toolName: 'batch_store_samples',
          summary: `向 ${args.boxId} 批量入库 ${plan.entries.length} 管样本 (${coordsList.join(', ')})`,
          afterSummary: `写入槽位: ${coordsList.join(', ')}`
        });

        let cohortAuditId = null;
        if (args.markHarvested !== false) {
          const nextCohort = JSON.parse(JSON.stringify(cohort));
          nextCohort.animals = (nextCohort.animals || []).map((a) =>
            args.animalIds.includes(a.animalId) ? { ...a, status: 'harvested' } : a
          );
          const cohortCheck = validateCohort(nextCohort);
          if (!cohortCheck.ok) throw new Error(`队列校验失败: ${cohortCheck.errors.join('; ')}`);
          const cRes = await storage.putWithAudit('cohorts', cohortCheck.data, {
            toolName: 'batch_store_samples',
            summary: `标记终点取材小鼠状态为 harvested: ${args.animalIds.join(', ')}`,
            afterSummary: `${args.animalIds.length} 只小鼠状态 -> harvested`
          });
          cohortAuditId = cRes.auditLogId;
        }

        return {
          storedCount: plan.entries.length,
          coords: coordsList,
          boxTargetPath: boxRes.targetPath,
          boxAuditLogId: boxRes.auditLogId,
          cohortAuditLogId: cohortAuditId
        };
      }

      case 'create_assay': {
        const res = validateAssay(args.assay);
        if (!res.ok) {
          throw new Error(`Assay 数据校验失败: ${res.errors.join('; ')}`);
        }
        return storage.putWithAudit('assays', res.data, {
          toolName: 'create_assay',
          summary: args.summary || `创建或更新分子实验 ${res.data.assayId} (${res.data.type})`,
          afterSummary: res.data.name
        });
      }

      case 'apply_sop_template': {
        storage.assertWritable('apply_sop_template');
        const tpl = await storage.getEntity('templates', args.templateId);
        if (!tpl) throw new Error(`未找到 SOP 模板: ${args.templateId}`);
        const sched = instantiateSopTemplate(tpl, {
          startDate: args.startDate || toLocalDateString(new Date()),
          title: args.title,
          linkedCohortId: args.linkedCohortId || null,
          linkedCageIds: args.linkedCageIds || []
        });
        const check = validateSchedule(sched);
        if (!check.ok) throw new Error(`日程校验失败: ${check.errors.join('; ')}`);
        return storage.putWithAudit('schedules', check.data, {
          toolName: 'apply_sop_template',
          summary: `套用模板 ${tpl.name} 生成排期 ${check.data.scheduleId}`,
          afterSummary: `${check.data.steps.length} 个带日期步骤`
        });
      }

      case 'rollback_audit_log':
        return storage.rollbackAuditLog(args.logId);

      case 'save_dilution': {
        storage.assertWritable('save_dilution');
        const check = validateDilution(args.dilution);
        if (!check.ok) {
          throw new Error(`Dilution 数据校验失败: ${check.errors.join('; ')}`);
        }
        return storage.putWithAudit('dilutions', check.data, {
          toolName: 'save_dilution',
          summary: args.summary || `保存稀释记录 ${check.data.title}`,
          afterSummary: `${check.data.items.length} 条 → ${check.data.targetConc} ${check.data.targetUnit}`
        });
      }

      case 'save_reagent': {
        storage.assertWritable('save_reagent');
        const check = validateReagent(args.reagent);
        if (!check.ok) {
          throw new Error(`Reagent 数据校验失败: ${check.errors.join('; ')}`);
        }
        return storage.putWithAudit('reagents', check.data, {
          toolName: 'save_reagent',
          summary: args.summary || `保存抗体/试剂 ${check.data.name}`,
          afterSummary: `${check.data.category} · ${check.data.storageZone} · ${check.data.stockStatus}`
        });
      }

      case 'save_breeding': {
        storage.assertWritable('save_breeding');
        const check = validateBreeding(args.breeding);
        if (!check.ok) {
          throw new Error(`Breeding 数据校验失败: ${check.errors.join('; ')}`);
        }
        return storage.putWithAudit('breedings', check.data, {
          toolName: 'save_breeding',
          summary: args.summary || `保存繁育配笼 ${check.data.name}`,
          afterSummary: `${check.data.status} · ${check.data.litters.length} 胎`
        });
      }

      case 'save_project': {
        storage.assertWritable('save_project');
        const check = validateProject(args.project);
        if (!check.ok) {
          throw new Error(`Project 数据校验失败: ${check.errors.join('; ')}`);
        }
        return storage.putWithAudit('projects', check.data, {
          toolName: 'save_project',
          summary: args.summary || `保存课题 ${check.data.name}`,
          afterSummary: `${check.data.status} · ${check.data.entries.length} 条记录`
        });
      }

      case 'gelnote_list_marker_profiles':
        return {
          count: DEFAULT_MARKER_PROFILES.length,
          profiles: DEFAULT_MARKER_PROFILES
        };

      case 'gelnote_inspect_image': {
        const { bytes, name: fileName } = await resolveImageBytes(storage, args.imagePath);
        const header = inspectImageHeader(bytes);
        let decoded = null;
        try {
          decoded = decodePngBuffer(bytes);
        } catch (_e) {
          decoded = null;
        }
        return {
          imageName: fileName,
          format: header.format,
          width: decoded?.width || header.width,
          height: decoded?.height || header.height,
          dpiX: decoded?.dpiX || header.dpiX || 300,
          dpiY: decoded?.dpiY || header.dpiY || 300,
          sha256: decoded?.sha256 || null,
          colorType: decoded?.colorType ?? null,
          decodableForDetection: Boolean(decoded),
          suggestedProfiles: DEFAULT_MARKER_PROFILES.map((p) => ({
            id: p.id,
            displayName: p.displayName,
            bandCount: p.bands.length
          }))
        };
      }

      case 'gelnote_detect_lane': {
        const profile = DEFAULT_MARKER_PROFILES.find((p) => p.id === args.profileId);
        if (!profile) {
          throw new Error(`未知 Marker profileId: ${args.profileId}`);
        }
        const { bytes, name: fileName } = await resolveImageBytes(storage, args.imagePath, args.imageBase64);
        const decoded = decodePngBuffer(bytes);
        const pipeline = new GelImagePipeline();
        pipeline.setBaseImage({ width: decoded.width, height: decoded.height, data: decoded.data });
        const processing = { ...DEFAULT_PROCESSING, ...(args.processing || {}) };
        const processed = pipeline.getProcessedImageData(processing);

        const rect = args.laneRect;
        const unit = Math.min(processed.width, processed.height);
        const fontPx = Math.max(10, 0.022 * unit);
        const region = {
          id: args.markerId || 'marker-mcp-1',
          corners: rectToLaneCorners(rect.x1, rect.y1, rect.x2, rect.y2),
          profileId: profile.id,
          status: 'confirmed',
          labelSide: args.labelSide || profile.labelSide || 'right',
          polarity: args.polarity || 'auto',
          sensitivity: args.sensitivity ?? 60,
          fontSize: 0.022,
          visible: true,
          locked: false
        };
        const marker = detectMarkerRegion(region, processed, profile, fontPx);
        const sidecar = buildGelNoteResultSidecar({
          imageName: fileName,
          imageSha256: decoded.sha256,
          marker,
          profile,
          manualEdits: 0,
          processing
        });
        return {
          image: {
            width: processed.width,
            height: processed.height,
            dpiX: decoded.dpiX,
            dpiY: decoded.dpiY,
            sha256: decoded.sha256
          },
          profile: {
            id: profile.id,
            displayName: profile.displayName,
            expectedBands: profile.bands.length
          },
          marker,
          sidecar
        };
      }

      case 'gelnote_record_result': {
        storage.assertWritable('gelnote_record_result');
        const existingAssay = await storage.getEntity('assays', args.assayId);
        if (!existingAssay || existingAssay.type !== 'dna_gel') {
          throw new Error(`未找到核酸电泳实验: ${args.assayId}`);
        }

        const updatedAssay = JSON.parse(JSON.stringify(existingAssay));
        const prevGn = updatedAssay.gelNote || {
          mediaId: null,
          imageName: '',
          imageSha256: '',
          width: 0,
          height: 0,
          dpiX: 300,
          dpiY: 300,
          syncImageToCloud: false,
          processing: { ...DEFAULT_PROCESSING },
          markers: [],
          annotations: [],
          sidecar: null
        };

        if (args.processing) prevGn.processing = { ...DEFAULT_PROCESSING, ...args.processing };
        if (args.marker) {
          const rest = (prevGn.markers || []).filter((m) => m.id !== args.marker.id);
          prevGn.markers = [...rest, args.marker];
        }
        if (Array.isArray(args.annotations)) prevGn.annotations = args.annotations;
        if (args.sidecar) {
          prevGn.sidecar = {
            ...args.sidecar,
            ...(args.reviewedBy ? { reviewedBy: args.reviewedBy } : {}),
            ...(args.reviewedAt ? { reviewedAt: args.reviewedAt } : {})
          };
        } else if (args.reviewedBy || args.reviewedAt) {
          prevGn.sidecar = {
            ...(prevGn.sidecar || {}),
            reviewedBy: args.reviewedBy || prevGn.sidecar?.reviewedBy || null,
            reviewedAt: args.reviewedAt || new Date().toISOString()
          };
        }
        // Strictly guarantee NO raw base64 / image pixels leak into JSON
        delete prevGn.imageBase64;
        delete prevGn.dataUrl;
        updatedAssay.gelNote = prevGn;

        if (Array.isArray(args.laneCalls)) {
          for (const call of args.laneCalls) {
            const lane = (updatedAssay.lanes || []).find((l) => l.laneNumber === call.laneNumber);
            if (!lane) continue;
            if (call.animalId !== undefined) lane.animalId = call.animalId;
            if (call.cohortId !== undefined) lane.cohortId = call.cohortId;
            if (Array.isArray(call.observedBandsBp)) lane.observedBandsBp = call.observedBandsBp;
            if (call.calledGenotype !== undefined) {
              lane.calledGenotype = call.calledGenotype;
              lane.syncedToAnimal = Boolean(args.writeBackGenotypes && lane.animalId && call.calledGenotype);
            }
          }
        }

        const cohortAuditIds = [];
        const updatedAnimals = [];
        if (args.writeBackGenotypes) {
          const cohortsMap = new Map();
          const allCohorts = await storage.listEntities('cohorts');
          for (const c of allCohorts) cohortsMap.set(c.cohortId, JSON.parse(JSON.stringify(c)));

          const dirtyCohortIds = new Set();
          for (const lane of updatedAssay.lanes || []) {
            if (lane.isLadder || !lane.animalId || !lane.calledGenotype) continue;
            for (const c of cohortsMap.values()) {
              if (lane.cohortId && c.cohortId !== lane.cohortId) continue;
              const animal = (c.animals || []).find((a) => a.animalId === lane.animalId);
              if (animal) {
                animal.genotype = lane.calledGenotype;
                lane.syncedToAnimal = true;
                dirtyCohortIds.add(c.cohortId);
                updatedAnimals.push({ animalId: animal.animalId, genotype: animal.genotype });
              }
            }
          }

          for (const cid of dirtyCohortIds) {
            const c = cohortsMap.get(cid);
            const cCheck = validateCohort(c);
            if (!cCheck.ok) throw new Error(`基因型回写校验失败: ${cCheck.errors.join('; ')}`);
            const cRes = await storage.putWithAudit('cohorts', cCheck.data, {
              toolName: 'gelnote_record_result',
              summary: `从胶图 ${args.assayId} 回写小鼠基因型 (${updatedAnimals.map((u) => `${u.animalId}=${u.genotype}`).join(', ')})`,
              afterSummary: `已更新 ${updatedAnimals.length} 只小鼠基因型`
            });
            if (cRes.auditLogId) cohortAuditIds.push(cRes.auditLogId);
          }
        }

        const assayCheck = validateAssay(updatedAssay);
        if (!assayCheck.ok) throw new Error(`Assay 校验失败: ${assayCheck.errors.join('; ')}`);

        const assayRes = await storage.putWithAudit('assays', assayCheck.data, {
          toolName: 'gelnote_record_result',
          summary: `记录 GelNote 胶图结果至 ${args.assayId}`,
          afterSummary: `needsReview=${String(assayCheck.data.gelNote?.sidecar?.needsReview ?? true)}, 回写动物=${updatedAnimals.length}只`
        });

        return {
          assayTargetPath: assayRes.targetPath,
          assayAuditLogId: assayRes.auditLogId,
          updatedAnimals,
          cohortAuditIds
        };
      }

      default:
        throw new Error(`未知工具名称: ${name}`);
    }
  };
}
