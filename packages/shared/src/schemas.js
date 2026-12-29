import { parseCoord, validateGridDimensions } from './grid.js';
import { clamp } from './utils.js';

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function isOptionalString(v) {
  return v === undefined || v === null || typeof v === 'string';
}

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function fail(errors) {
  return { ok: false, data: null, errors };
}

function pass(data) {
  return { ok: true, data, errors: [] };
}

const clampNum = clamp;

export const STORAGE_ZONES = ['-80℃', '-20℃', '4℃', 'LN2'];
export const REAGENT_CATEGORIES = ['primary_ab', 'secondary_ab', 'primer_sgrna', 'plasmid_virus'];
export const REAGENT_STOCK_STATES = ['ok', 'low', 'empty'];

export function parseFreezerLocation(freezerLocation = '', explicit = {}) {
  const raw = String(freezerLocation || '').trim();
  let storageZone = STORAGE_ZONES.includes(explicit?.storageZone) ? explicit.storageZone : '';
  if (!storageZone) {
    if (/LN2|液氮/i.test(raw)) storageZone = 'LN2';
    else if (/-20/.test(raw)) storageZone = '-20℃';
    else if (/4\s*[℃°]|冷藏/i.test(raw)) storageZone = '4℃';
    else storageZone = '-80℃';
  }

  const parts = raw
    .split(/[·/|｜]/)
    .map((s) => s.trim())
    .filter(Boolean);

  const freezerName = isNonEmptyString(explicit?.freezerName)
    ? explicit.freezerName.trim()
    : parts[0] || `${storageZone} 设备`;

  const shelfRack = isNonEmptyString(explicit?.shelfRack)
    ? explicit.shelfRack.trim()
    : parts.length > 1
      ? parts.slice(1).join(' · ')
      : '待分配架位';

  return { storageZone, freezerName, shelfRack };
}

export function formatFreezerLocation({ storageZone = '-80℃', freezerName = '', shelfRack = '', freezerLocation = '' } = {}) {
  const zone = STORAGE_ZONES.includes(storageZone) ? storageZone : '-80℃';
  const fName = String(freezerName || '').trim();
  const sRack = String(shelfRack || '').trim();
  if (fName || sRack) {
    const head = fName
      ? /LN2|液氮|-80|-20|4\s*[℃°]|冷藏/i.test(fName)
        ? fName
        : `${zone} ${fName}`
      : zone;
    return [head, sRack].filter(Boolean).join(' · ');
  }
  const raw = String(freezerLocation || '').trim();
  return raw || `${zone} · 待分配架位`;
}

/**
 * 1. 动物批次 (cohorts/{cohortId}.json)
 */
export function validateCohort(input) {
  const errors = [];
  if (!isPlainObject(input)) return fail(['cohort 必须为对象']);

  if (!isNonEmptyString(input.cohortId)) errors.push('cohortId 不能为空');
  if (!isNonEmptyString(input.name)) errors.push('批次名称 name 不能为空');
  if (!isNonEmptyString(input.strain)) errors.push('品系 strain 不能为空');
  if (!isNonEmptyString(input.modelingMethod)) errors.push('造模方式 modelingMethod 不能为空');
  if (!isOptionalString(input.startDate)) errors.push('startDate 必须为字符串');

  const validStatuses = ['active', 'completed', 'archived'];
  const status = input.status || 'active';
  if (!validStatuses.includes(status)) {
    errors.push(`status 必须为 ${validStatuses.join(' / ')}`);
  }

  if (!Array.isArray(input.cages)) {
    errors.push('cages 必须为数组');
  } else {
    const cageIds = new Set();
    input.cages.forEach((cage, idx) => {
      if (!isPlainObject(cage)) {
        errors.push(`cages[${idx}] 必须为对象`);
        return;
      }
      if (!isNonEmptyString(cage.cageId)) errors.push(`cages[${idx}].cageId 不能为空`);
      if (cageIds.has(cage.cageId)) errors.push(`cageId 重复: ${cage.cageId}`);
      cageIds.add(cage.cageId);
      if (!isNonEmptyString(cage.label)) errors.push(`cages[${idx}].label 不能为空`);
      if (!isNonEmptyString(cage.nextCheckAt)) errors.push(`cages[${idx}].nextCheckAt 不能为空`);
      if (cage.checkIntervalDays !== undefined && (!isFiniteNumber(cage.checkIntervalDays) || cage.checkIntervalDays < 1)) {
        errors.push(`cages[${idx}].checkIntervalDays 必须 >= 1`);
      }
      if (cage.checkHistory !== undefined && !Array.isArray(cage.checkHistory)) {
        errors.push(`cages[${idx}].checkHistory 必须为数组`);
      }
    });
  }

  if (!Array.isArray(input.animals)) {
    errors.push('animals 必须为数组');
  } else {
    const animalIds = new Set();
    const validAnimalStatuses = ['alive', 'harvested', 'euthanized', 'dead'];
    input.animals.forEach((animal, idx) => {
      if (!isPlainObject(animal)) {
        errors.push(`animals[${idx}] 必须为对象`);
        return;
      }
      if (!isNonEmptyString(animal.animalId)) errors.push(`animals[${idx}].animalId 不能为空`);
      if (animalIds.has(animal.animalId)) errors.push(`animalId 重复: ${animal.animalId}`);
      animalIds.add(animal.animalId);
      if (!isNonEmptyString(animal.cageId)) errors.push(`animals[${idx}].cageId 不能为空`);
      if (!isNonEmptyString(animal.earTag)) errors.push(`animals[${idx}].earTag 不能为空`);
      if (animal.status && !validAnimalStatuses.includes(animal.status)) {
        errors.push(`animals[${idx}].status 非法: ${animal.status}`);
      }
    });
  }

  if (errors.length > 0) return fail(errors);

  return pass({
    ...input,
    status,
    notes: input.notes || '',
    cages: input.cages.map((c) => ({
      ...c,
      location: c.location || '',
      group: c.group || '',
      checkIntervalDays: c.checkIntervalDays ?? 3,
      checkPurpose: c.checkPurpose || '常规巡检',
      lastCheckedAt: c.lastCheckedAt || null,
      checkHistory: Array.isArray(c.checkHistory) ? c.checkHistory : []
    })),
    animals: input.animals.map((a) => {
      const weights = Array.isArray(a.weights)
        ? a.weights
            .filter((w) => isPlainObject(w) && isNonEmptyString(w.date) && isFiniteNumber(Number(w.grams)) && Number(w.grams) > 0)
            .map((w) => ({
              date: String(w.date).trim(),
              grams: Math.round(Number(w.grams) * 100) / 100,
              note: String(w.note || '').trim()
            }))
            .sort((x, y) => x.date.localeCompare(y.date))
        : [];
      return {
        ...a,
        sex: a.sex || 'M',
        group: a.group || '',
        genotype: a.genotype || '待鉴定',
        status: a.status || 'alive',
        dob: isNonEmptyString(a.dob) ? String(a.dob).trim() : '',
        fatherId: isNonEmptyString(a.fatherId) ? String(a.fatherId).trim() : null,
        motherId: isNonEmptyString(a.motherId) ? String(a.motherId).trim() : null,
        breedingId: isNonEmptyString(a.breedingId) ? String(a.breedingId).trim() : null,
        litterId: isNonEmptyString(a.litterId) ? String(a.litterId).trim() : null,
        weights,
        notes: a.notes || ''
      };
    })
  });
}

/**
 * 2. 冻存样本盒 (biobank/{boxId}.json)
 */
export function validateCryoBox(input) {
  const errors = [];
  if (!isPlainObject(input)) return fail(['cryoBox 必须为对象']);

  if (!isNonEmptyString(input.boxId)) errors.push('boxId 不能为空');
  if (!isNonEmptyString(input.name)) errors.push('冻存盒名称 name 不能为空');
  if (!isNonEmptyString(input.freezerLocation)) errors.push('冰箱位置 freezerLocation 不能为空');

  const dim = validateGridDimensions(input.rows, input.cols);
  if (!dim.ok) errors.push(...dim.errors);

  if (!isPlainObject(input.slots)) {
    errors.push('slots 必须为坐标映射对象');
  } else if (dim.ok) {
    for (const [key, slot] of Object.entries(input.slots)) {
      const parsed = parseCoord(key);
      if (!parsed || parsed.row >= input.rows || parsed.col >= input.cols) {
        errors.push(`冻存盒坐标 ${key} 超出 ${input.rows}×${input.cols} 范围`);
        continue;
      }
      if (!isPlainObject(slot)) {
        errors.push(`slots[${key}] 必须为对象`);
        continue;
      }
      if (!isNonEmptyString(slot.sampleId)) errors.push(`slots[${key}].sampleId 不能为空`);
      if (!isNonEmptyString(slot.tissueType)) errors.push(`slots[${key}].tissueType 不能为空`);
      if (slot.status && !['stored', 'used'].includes(slot.status)) {
        errors.push(`slots[${key}].status 必须为 stored 或 used`);
      }
    }
  }

  if (errors.length > 0) return fail(errors);

  const normalizedSlots = {};
  for (const [key, slot] of Object.entries(input.slots)) {
    const parsed = parseCoord(key);
    normalizedSlots[parsed.coord] = {
      ...slot,
      coord: parsed.coord,
      label: slot.label || `${slot.animalId || ''} ${slot.tissueType}`.trim(),
      cohortId: slot.cohortId || null,
      animalId: slot.animalId || null,
      harvestDate: slot.harvestDate || '',
      color: slot.color || '#3F6F58',
      status: slot.status || 'stored',
      notes: slot.notes || ''
    };
  }

  const parsedLoc = parseFreezerLocation(input.freezerLocation, input);
  return pass({
    ...input,
    storageZone: parsedLoc.storageZone,
    freezerName: parsedLoc.freezerName,
    shelfRack: parsedLoc.shelfRack,
    specLabel: input.specLabel || `${input.rows}×${input.cols}`,
    notes: input.notes || '',
    slots: normalizedSlots
  });
}

/**
 * 3. 分子实验设计 (assays/{assayId}.json) - plate_96 | dna_gel | wb_gel | crispr_qc
 */
export function validateAssay(input) {
  const errors = [];
  if (!isPlainObject(input)) return fail(['assay 必须为对象']);

  if (!isNonEmptyString(input.assayId)) errors.push('assayId 不能为空');
  if (!isNonEmptyString(input.name)) errors.push('实验名称 name 不能为空');
  if (
    input.type !== 'plate_96' &&
    input.type !== 'dna_gel' &&
    input.type !== 'wb_gel' &&
    input.type !== 'crispr_qc'
  ) {
    errors.push(`assay.type 必须为 plate_96、dna_gel、wb_gel 或 crispr_qc，当前为: ${input.type}`);
    return fail(errors);
  }

  if (input.type === 'plate_96') {
    const rows = input.rows ?? 8;
    const cols = input.cols ?? 12;
    const dim = validateGridDimensions(rows, cols);
    if (!dim.ok) errors.push(...dim.errors);

    if (!Array.isArray(input.groups)) {
      errors.push('groups 必须为数组');
    }
    if (!isPlainObject(input.wells)) {
      errors.push('wells 必须为对象');
    } else if (dim.ok) {
      for (const [key, well] of Object.entries(input.wells)) {
        const parsed = parseCoord(key);
        if (!parsed || parsed.row >= rows || parsed.col >= cols) {
          errors.push(`孔位坐标 ${key} 超出 ${rows}×${cols} 范围`);
          continue;
        }
        if (!isPlainObject(well)) {
          errors.push(`wells[${key}] 必须为对象`);
          continue;
        }
        if (typeof well.checked !== 'boolean') {
          errors.push(`wells[${key}].checked 必须为布尔值`);
        }
      }
    }

    if (!isPlainObject(input.masterMix)) {
      errors.push('masterMix 配置对象不能为空');
    } else {
      if (!isFiniteNumber(input.masterMix.reactionVolumeUl) || input.masterMix.reactionVolumeUl <= 0) {
        errors.push('masterMix.reactionVolumeUl 必须为正数');
      }
      if (!isFiniteNumber(input.masterMix.overagePercent) || input.masterMix.overagePercent < 0) {
        errors.push('masterMix.overagePercent 必须 >= 0');
      }
      if (!Array.isArray(input.masterMix.reagents)) {
        errors.push('masterMix.reagents 必须为数组');
      }
    }

    if (errors.length > 0) return fail(errors);

    const normalizedWells = {};
    for (const [key, well] of Object.entries(input.wells)) {
      const parsed = parseCoord(key);
      const ctRaw = well.ct;
      const ctNum = ctRaw !== undefined && ctRaw !== null && String(ctRaw).trim() !== '' ? Number(ctRaw) : null;
      const validCt = ctNum !== null && Number.isFinite(ctNum) && ctNum > 0 && ctNum <= 55 ? Math.round(ctNum * 1000) / 1000 : null;
      const rawTask = String(well.task || '').trim().toUpperCase();
      const task = rawTask === 'N' || rawTask === 'S' ? rawTask : 'U';
      const qtyRaw = well.quantity;
      const qtyNum = qtyRaw !== undefined && qtyRaw !== null && String(qtyRaw).trim() !== '' ? Number(qtyRaw) : null;
      const quantity = task === 'S' && qtyNum !== null && Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : null;
      normalizedWells[parsed.coord] = {
        ...well,
        coord: parsed.coord,
        label: well.label || '',
        groupId: well.groupId || '',
        concentration: well.concentration || '',
        sampleId: well.sampleId || null,
        animalId: well.animalId || null,
        cohortId: well.cohortId || null,
        gene: String(well.gene || '').trim(),
        sampleName: String(well.sampleName || '').trim(),
        sampleGroup: String(well.sampleGroup || '').trim(),
        task,
        quantity,
        reporter: String(well.reporter || '').trim(),
        quencher: String(well.quencher || '').trim(),
        ct: validCt,
        undetermined: Boolean(well.undetermined),
        excluded: Boolean(well.excluded),
        checked: Boolean(well.checked),
        notes: well.notes || ''
      };
    }

    const qpcrCfg = isPlainObject(input.qpcr) ? input.qpcr : {};
    const sampleGroups = {};
    if (isPlainObject(qpcrCfg.sampleGroups)) {
      for (const [sk, sv] of Object.entries(qpcrCfg.sampleGroups)) {
        if (isNonEmptyString(sk)) sampleGroups[sk.trim()] = String(sv || '').trim();
      }
    }
    const geneEfficiencies = {};
    if (isPlainObject(qpcrCfg.geneEfficiencies)) {
      for (const [gk, gv] of Object.entries(qpcrCfg.geneEfficiencies)) {
        const effNum = Number(gv);
        if (isNonEmptyString(gk) && Number.isFinite(effNum)) {
          geneEfficiencies[gk.trim()] = Math.round(clampNum(effNum, 50, 130) * 10) / 10;
        }
      }
    }
    const targets = [];
    const seenTargetIds = new Set();
    if (Array.isArray(qpcrCfg.targets)) {
      for (const t of qpcrCfg.targets) {
        if (!isPlainObject(t)) continue;
        const targetId = String(t.targetId || '').trim();
        if (!targetId || seenTargetIds.has(targetId)) continue;
        seenTargetIds.add(targetId);
        targets.push({
          targetId,
          name: String(t.name || '').trim(),
          color: String(t.color || '#1E5A94').trim() || '#1E5A94',
          isRef: Boolean(t.isRef),
          reporter: String(t.reporter || '').trim(),
          quencher: String(t.quencher || '').trim(),
          comments: String(t.comments || '').trim()
        });
      }
    }
    const samples = [];
    const seenSampleIds = new Set();
    if (Array.isArray(qpcrCfg.samples)) {
      for (const s of qpcrCfg.samples) {
        if (!isPlainObject(s)) continue;
        const sampleId = String(s.sampleId || '').trim();
        if (!sampleId || seenSampleIds.has(sampleId)) continue;
        seenSampleIds.add(sampleId);
        samples.push({
          sampleId,
          name: String(s.name || '').trim(),
          color: String(s.color || '#4A6E8A').trim() || '#4A6E8A',
          group: String(s.group || '').trim(),
          comments: String(s.comments || '').trim()
        });
      }
    }

    return pass({
      ...input,
      rows,
      cols,
      specLabel: input.specLabel || `${rows}×${cols}`,
      assaySubtype: input.assaySubtype || 'qPCR',
      date: input.date || '',
      notes: input.notes || '',
      qpcr: {
        refGenes: Array.isArray(qpcrCfg.refGenes) ? qpcrCfg.refGenes.map((g) => String(g || '').trim()).filter(Boolean) : [],
        controlGroup: String(qpcrCfg.controlGroup || '').trim(),
        sdThreshold: clampNum(qpcrCfg.sdThreshold ?? 0.5, 0.1, 5),
        sampleGroups,
        geneEfficiencies,
        strictRefComplete: qpcrCfg.strictRefComplete !== false,
        chartScale: qpcrCfg.chartScale === 'log2' ? 'log2' : 'fc',
        showProbeCols: Boolean(qpcrCfg.showProbeCols),
        targets,
        samples
      },
      wells: normalizedWells
    });
  }

  if (input.type === 'crispr_qc') {
    if (!isNonEmptyString(input.sampleName)) errors.push('crispr_qc 缺少 sampleName');
    if (!isNonEmptyString(input.refSeq)) errors.push('crispr_qc 缺少 refSeq');
    if (!isNonEmptyString(input.sgrna)) errors.push('crispr_qc 缺少 sgrna');
    if (!isPlainObject(input.sgInfo)) errors.push('crispr_qc 缺少 sgInfo');
    if (!isPlainObject(input.windows)) errors.push('crispr_qc 缺少 windows');
    if (!isPlainObject(input.qcSummary)) errors.push('crispr_qc 缺少 qcSummary');
    if (!isPlainObject(input.editingMetrics)) errors.push('crispr_qc 缺少 editingMetrics');
    if (!Array.isArray(input.perBaseRates)) errors.push('crispr_qc perBaseRates 必须为数组');
    if (!isPlainObject(input.indelSizeDistribution)) errors.push('crispr_qc indelSizeDistribution 必须为对象');
    if (!Array.isArray(input.topAlleles)) errors.push('crispr_qc topAlleles 必须为数组');
    if (errors.length > 0) return fail(errors);

    const refSeqClean = input.refSeq.trim().toUpperCase();
    return pass({
      ...input,
      sampleName: input.sampleName.trim(),
      refSeq: refSeqClean,
      refLength: input.refLength ?? refSeqClean.length,
      sgrna: input.sgrna.trim().toUpperCase(),
      isCodingExon: input.isCodingExon !== false,
      batchId: input.batchId || null,
      batchName: input.batchName || '',
      negCtrlAssayId: input.negCtrlAssayId || null,
      animalId: input.animalId || null,
      cohortId: input.cohortId || null,
      calledGenotypeSummary: input.calledGenotypeSummary || '',
      syncedToAnimal: Boolean(input.syncedToAnimal),
      date: input.date || '',
      notes: input.notes || ''
    });
  }

  if (input.type === 'wb_gel') {
    if (!Array.isArray(input.lanes) || input.lanes.length === 0) {
      errors.push('wb_gel lanes 必须为非空数组');
    }
    if (errors.length > 0) return fail(errors);

    const targets = Array.isArray(input.targets) ? input.targets : [];
    const cutLinesKda = Array.isArray(input.cutLinesKda)
      ? input.cutLinesKda.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v > 0)
      : [];
    const strips = Array.isArray(input.strips) ? input.strips : [];

    return pass({
      ...input,
      gelType: input.gelType || '4-20%',
      markerProfileId: input.markerProfileId || 'protein-pageruler-plus-250',
      dualMarkers: input.dualMarkers !== false,
      date: input.date || '',
      notes: input.notes || '',
      lanes: input.lanes.map((l, idx) => ({
        laneNumber: Number.isInteger(l.laneNumber) ? l.laneNumber : idx + 1,
        label: String(l.label || (l.isMarker ? 'Marker' : `Sample ${idx + 1}`)),
        isMarker: Boolean(l.isMarker)
      })),
      laneHeaderLabels: Array.isArray(input.laneHeaderLabels)
        ? input.laneHeaderLabels.map((s) => String(s ?? ''))
        : input.lanes.filter((l) => !l.isMarker).map((l) => String(l.label || '')),
      targets: targets.map((t, idx) => ({
        id: String(t.id || `wb-t-${idx + 1}`),
        name: String(t.name || `Target ${idx + 1}`),
        kda: Math.max(1, Number(t.kda) || 40),
        kdaMax: Math.max(Number(t.kda) || 40, Number(t.kdaMax) || Number(t.kda) || 40),
        antibody: String(t.antibody || ''),
        dilution: String(t.dilution || ''),
        color: String(t.color || '#4F6296'),
        isLoadingControl: Boolean(t.isLoadingControl)
      })),
      cutLinesKda,
      exportIncludeMarkerOverlay: input.exportIncludeMarkerOverlay !== false,
      densitometry: {
        controlStripId: input.densitometry?.controlStripId || null,
        controlGroup: String(input.densitometry?.controlGroup || ''),
        laneGroups: Array.isArray(input.densitometry?.laneGroups)
          ? input.densitometry.laneGroups.map((g) => String(g ?? ''))
          : []
      },
      strips: strips.map((s, idx) => ({
        id: String(s.id || `wb-s-${idx + 1}`),
        label: String(s.label || `Band ${idx + 1}`),
        kdaLabel: String(s.kdaLabel || ''),
        mediaId: s.mediaId || null,
        imageName: String(s.imageName || ''),
        markerMediaId: s.markerMediaId || null,
        markerImageName: String(s.markerImageName || ''),
        overlayMode: ['merged', 'ecl', 'marker'].includes(s.overlayMode) ? s.overlayMode : 'merged',
        overlayOpacity: clampNum(s.overlayOpacity ?? 0.45, 0, 1),
        overlayOffsetX: Math.round(Number(s.overlayOffsetX || 0)) || 0,
        overlayOffsetY: Math.round(Number(s.overlayOffsetY || 0)) || 0,
        isLoadingControl: Boolean(s.isLoadingControl),
        polarity: s.polarity === 'light_on_dark' ? 'light_on_dark' : 'dark_on_light',
        brightness: Number.isFinite(Number(s.brightness)) ? Number(s.brightness) : 0,
        contrast: Number.isFinite(Number(s.contrast)) ? Number(s.contrast) : 0,
        invert: Boolean(s.invert),
        crop: {
          topPct: Number(s.crop?.topPct || 0),
          bottomPct: Number(s.crop?.bottomPct || 0),
          leftPct: Number(s.crop?.leftPct || 0),
          rightPct: Number(s.crop?.rightPct || 0)
        },
        rois: Array.isArray(s.rois)
          ? s.rois.map((r, rIdx) => ({
              id: String(r.id || `roi-${rIdx + 1}`),
              laneIndex: Number.isInteger(r.laneIndex) ? r.laneIndex : rIdx,
              laneLabel: String(r.laneLabel || `Lane ${rIdx + 1}`),
              xPct: clampNum(r.xPct ?? 0.04, 0, 0.98),
              yPct: clampNum(r.yPct ?? 0.25, 0, 0.98),
              wPct: clampNum(r.wPct ?? 0.1, 0.01, 1),
              hPct: clampNum(r.hPct ?? 0.5, 0.02, 1)
            }))
          : [],
        measurements: Array.isArray(s.measurements)
          ? s.measurements.map((m, mIdx) => ({
              roiId: String(m.roiId || `roi-${mIdx + 1}`),
              laneIndex: Number.isInteger(m.laneIndex) ? m.laneIndex : mIdx,
              laneLabel: String(m.laneLabel || `Lane ${mIdx + 1}`),
              rawMean: Number.isFinite(Number(m.rawMean)) ? Number(m.rawMean) : 0,
              bgMedian: Number.isFinite(Number(m.bgMedian)) ? Number(m.bgMedian) : 0,
              netIntDen: Number.isFinite(Number(m.netIntDen)) ? Number(m.netIntDen) : 0,
              areaPx: Number.isFinite(Number(m.areaPx)) ? Math.round(Number(m.areaPx)) : 0
            }))
          : []
      }))
    });
  }

  // dna_gel
  if (!isFiniteNumber(input.gelPercent) || input.gelPercent <= 0) {
    errors.push('gelPercent 必须为正数');
  }
  const ladderSpecClean = isNonEmptyString(input.ladderSpec) ? input.ladderSpec.trim() : '未指定 Marker';
  const ladderBandsClean =
    Array.isArray(input.ladderBands) && input.ladderBands.length > 0
      ? input.ladderBands.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v > 0)
      : [2000, 1000, 750, 500, 250, 100];
  if (ladderBandsClean.length === 0) {
    ladderBandsClean.push(2000, 1000, 750, 500, 250, 100);
  }
  if (!Array.isArray(input.lanes) || input.lanes.length === 0) {
    errors.push('lanes 必须为非空数组');
  } else {
    input.lanes.forEach((lane, idx) => {
      if (!isPlainObject(lane)) {
        errors.push(`lanes[${idx}] 必须为对象`);
        return;
      }
      if (!Number.isInteger(lane.laneNumber) || lane.laneNumber < 1) {
        errors.push(`lanes[${idx}].laneNumber 必须为正整数`);
      }
      if (!isNonEmptyString(lane.label)) {
        errors.push(`lanes[${idx}].label 不能为空`);
      }
    });
  }

  if (errors.length > 0) return fail(errors);

  const gelNote = isPlainObject(input.gelNote)
    ? {
        mediaId: input.gelNote.mediaId || null,
        imageName: input.gelNote.imageName || '',
        imageSha256: input.gelNote.imageSha256 || '',
        width: input.gelNote.width || 0,
        height: input.gelNote.height || 0,
        dpiX: input.gelNote.dpiX || null,
        dpiY: input.gelNote.dpiY || null,
        syncImageToCloud: Boolean(input.gelNote.syncImageToCloud),
        processing: isPlainObject(input.gelNote.processing) ? input.gelNote.processing : null,
        markers: Array.isArray(input.gelNote.markers) ? input.gelNote.markers : [],
        annotations: Array.isArray(input.gelNote.annotations) ? input.gelNote.annotations : [],
        sidecar: isPlainObject(input.gelNote.sidecar) ? input.gelNote.sidecar : null
      }
    : undefined;

  return pass({
    ...input,
    ladderSpec: ladderSpecClean,
    ladderBands: ladderBandsClean,
    defaultMarkerProfileId: isNonEmptyString(input.defaultMarkerProfileId) ? input.defaultMarkerProfileId.trim() : null,
    buffer: input.buffer || '1× TAE',
    voltage: input.voltage ?? 120,
    runMinutes: input.runMinutes ?? 35,
    imageUrl: input.imageUrl || '',
    genotypeRules: Array.isArray(input.genotypeRules) ? input.genotypeRules : [],
    notes: input.notes || '',
    ...(gelNote ? { gelNote } : {}),
    lanes: input.lanes.map((l) => ({
      ...l,
      isLadder: Boolean(l.isLadder),
      markerProfileId: isNonEmptyString(l.markerProfileId) ? l.markerProfileId.trim() : null,
      cohortId: l.cohortId || null,
      animalId: l.animalId || null,
      expectedBandsBp: Array.isArray(l.expectedBandsBp) ? l.expectedBandsBp : [],
      observedBandsBp: Array.isArray(l.observedBandsBp) ? l.observedBandsBp : [],
      calledGenotype: l.calledGenotype || '',
      syncedToAnimal: Boolean(l.syncedToAnimal),
      notes: l.notes || ''
    }))
  });
}

/**
 * 4A. SOP 相对时间模板 (templates/{templateId}.json)
 */
export function validateTemplate(input) {
  const errors = [];
  if (!isPlainObject(input)) return fail(['template 必须为对象']);

  if (!isNonEmptyString(input.templateId)) errors.push('templateId 不能为空');
  if (!isNonEmptyString(input.name)) errors.push('模板名称 name 不能为空');
  if (!Array.isArray(input.steps) || input.steps.length === 0) {
    errors.push('steps 必须为非空数组');
  } else {
    input.steps.forEach((s, idx) => {
      if (!isPlainObject(s)) {
        errors.push(`steps[${idx}] 必须为对象`);
        return;
      }
      if (!isNonEmptyString(s.title)) errors.push(`steps[${idx}].title 不能为空`);
      if (!isNonEmptyString(s.offsetLabel)) errors.push(`steps[${idx}].offsetLabel 不能为空`);
      if (!isFiniteNumber(s.offsetHours)) errors.push(`steps[${idx}].offsetHours 必须为数字`);
      if (!isFiniteNumber(s.durationMinutes) || s.durationMinutes <= 0) {
        errors.push(`steps[${idx}].durationMinutes 必须为正数`);
      }
    });
  }

  if (errors.length > 0) return fail(errors);

  return pass({
    ...input,
    category: input.category || '常规实验',
    description: input.description || ''
  });
}

/**
 * 4B. 日程排期 (schedules/{scheduleId}.json)
 */
export const SCHEDULE_COLORS = [
  { id: 'blue', label: '科研蓝', hex: '#1E5A94' },
  { id: 'sage', label: '鼠尾草绿', hex: '#3F6F58' },
  { id: 'amber', label: '暖琥珀', hex: '#9E6624' },
  { id: 'plum', label: '灰紫', hex: '#6B5B8D' },
  { id: 'slate', label: '青灰', hex: '#3B6E8C' }
];

export function validateSchedule(input) {
  const errors = [];
  if (!isPlainObject(input)) return fail(['schedule 必须为对象']);

  if (!isNonEmptyString(input.scheduleId)) errors.push('scheduleId 不能为空');
  if (!isNonEmptyString(input.title)) errors.push('日程标题 title 不能为空');
  if (!isNonEmptyString(input.startDate)) errors.push('startDate 不能为空');
  const startDate = String(input.startDate || '').trim();
  const rawEnd = input.endDate === undefined || input.endDate === null ? '' : String(input.endDate).trim();
  let endDate = null;
  if (rawEnd) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawEnd)) {
      errors.push('结束日期格式须为 YYYY-MM-DD');
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(startDate) && rawEnd < startDate) {
      errors.push('结束日期不能早于开始日期');
    } else {
      endDate = rawEnd;
    }
  }
  const rawColor = isNonEmptyString(input.color) ? String(input.color).trim() : '';
  const color = /^#[0-9A-Fa-f]{3,8}$/.test(rawColor) ? rawColor : '#1E5A94';

  if (!Array.isArray(input.steps)) {
    errors.push('steps 必须为数组');
  } else {
    const validStepStatuses = ['pending', 'in_progress', 'completed', 'skipped'];
    input.steps.forEach((s, idx) => {
      if (!isPlainObject(s)) {
        errors.push(`steps[${idx}] 必须为对象`);
        return;
      }
      if (!isNonEmptyString(s.stepId)) errors.push(`steps[${idx}].stepId 不能为空`);
      if (!isNonEmptyString(s.title)) errors.push(`steps[${idx}].title 不能为空`);
      if (!isNonEmptyString(s.scheduledDate)) errors.push(`steps[${idx}].scheduledDate 不能为空`);
      if (s.status && !validStepStatuses.includes(s.status)) {
        errors.push(`steps[${idx}].status 非法: ${s.status}`);
      }
    });
  }

  if (errors.length > 0) return fail(errors);

  return pass({
    ...input,
    startDate,
    endDate,
    color,
    archived: Boolean(input.archived),
    archivedAt: isNonEmptyString(input.archivedAt) ? String(input.archivedAt).trim() : null,
    autoArchiveDisabled: Boolean(input.autoArchiveDisabled),
    templateId: input.templateId || null,
    status: input.status || 'active',
    googleCalendarSyncStatus: input.googleCalendarSyncStatus || 'unconfigured',
    steps: input.steps.map((s) => ({
      ...s,
      scheduledTime: s.scheduledTime || '09:00',
      durationMinutes: s.durationMinutes ?? 30,
      status: s.status || 'pending',
      startedAt: s.startedAt || null,
      completedAt: s.completedAt || null,
      linkedCohortId: s.linkedCohortId || null,
      linkedCageIds: Array.isArray(s.linkedCageIds) ? s.linkedCageIds : [],
      linkedSamples: Array.isArray(s.linkedSamples) ? s.linkedSamples : [],
      observations: Array.isArray(s.observations) ? s.observations : []
    }))
  });
}

/**
 * 5. 配方与避坑库 (recipes/recipes.json)
 */
export function validateRecipe(input) {
  const errors = [];
  if (!isPlainObject(input)) return fail(['recipe 必须为对象']);

  if (!isNonEmptyString(input.recipeId)) errors.push('recipeId 不能为空');
  if (!isNonEmptyString(input.name)) errors.push('配方名称 name 不能为空');
  if (!isFiniteNumber(input.baseVolumeMl) || input.baseVolumeMl <= 0) {
    errors.push('baseVolumeMl 必须为正数');
  }
  if (!Array.isArray(input.components) || input.components.length === 0) {
    errors.push('components 必须为非空数组');
  } else {
    input.components.forEach((c, idx) => {
      if (!isPlainObject(c)) {
        errors.push(`components[${idx}] 必须为对象`);
        return;
      }
      if (!isNonEmptyString(c.name)) errors.push(`components[${idx}].name 不能为空`);
      if (!isFiniteNumber(c.amount) || c.amount < 0) errors.push(`components[${idx}].amount 必须为非负数`);
      if (!isNonEmptyString(c.unit)) errors.push(`components[${idx}].unit 不能为空`);
    });
  }

  if (errors.length > 0) return fail(errors);

  return pass({
    ...input,
    category: input.category || '缓冲液',
    ph: input.ph || '',
    storage: input.storage || '室温',
    benchTip: input.benchTip || ''
  });
}

/**
 * 6. AI 操作审计日志 (audit_logs/{timestamp}.json)
 */
export function validateAuditLog(input) {
  const errors = [];
  if (!isPlainObject(input)) return fail(['auditLog 必须为对象']);

  if (!isNonEmptyString(input.logId)) errors.push('logId 不能为空');
  if (!isNonEmptyString(input.timestamp)) errors.push('timestamp 不能为空');
  if (!isNonEmptyString(input.toolName)) errors.push('toolName 不能为空');
  if (!isNonEmptyString(input.entityType)) errors.push('entityType 不能为空');
  if (!isNonEmptyString(input.entityId)) errors.push('entityId 不能为空');
  if (!isPlainObject(input.beforeSnapshot)) errors.push('beforeSnapshot 必须为完整旧快照对象');

  if (errors.length > 0) return fail(errors);

  return pass({
    ...input,
    actor: input.actor || 'MCP Desktop AI',
    targetPath: input.targetPath || `${input.entityType}/${input.entityId}.json`,
    summary: input.summary || '',
    afterSummary: input.afterSummary || '',
    rolledBack: Boolean(input.rolledBack),
    rolledBackAt: input.rolledBackAt || null
  });
}

const VALID_DILUTION_UNITS = ['ng/µL', 'µg/mL', 'mg/mL', 'µM', 'nM'];

function normDilutionUnit(unit) {
  const s = String(unit || '').trim().replace(/μ/g, 'µ').toLowerCase();
  if (s === 'ng/µl' || s === 'ng/ul') return 'ng/µL';
  if (s === 'µg/ml' || s === 'ug/ml') return 'µg/mL';
  if (s === 'mg/ml') return 'mg/mL';
  if (s === 'µm' || s === 'um') return 'µM';
  if (s === 'nm') return 'nM';
  return '';
}

/**
 * 7. 稀释计算记录 (dilutions/{dilutionId}.json)
 */
export function validateDilution(input) {
  const errors = [];
  if (!isPlainObject(input)) return fail(['dilution 必须为对象']);

  if (!isNonEmptyString(input.dilutionId)) errors.push('dilutionId 不能为空');
  if (!isNonEmptyString(input.title)) errors.push('记录标题 title 不能为空');

  const inputMode = input.inputMode || 'batch';
  if (inputMode !== 'batch' && inputMode !== 'single') {
    errors.push('inputMode 必须为 batch 或 single');
  }
  const calcMode = input.calcMode || 'fixed_stock';
  if (calcMode !== 'fixed_stock' && calcMode !== 'fixed_final') {
    errors.push('calcMode 必须为 fixed_stock 或 fixed_final');
  }
  if (!isFiniteNumber(input.targetConc) || input.targetConc <= 0) {
    errors.push('targetConc 必须为正数');
  }
  const normTargetUnit = normDilutionUnit(input.targetUnit);
  if (!VALID_DILUTION_UNITS.includes(normTargetUnit)) {
    errors.push(`targetUnit 必须为 ${VALID_DILUTION_UNITS.join(' / ')}`);
  }

  const fixedStockUl = input.fixedStockUl ?? 1;
  const fixedFinalUl = input.fixedFinalUl ?? 20;
  const minPipetteUl = input.minPipetteUl ?? 0.5;
  if (!isFiniteNumber(fixedStockUl) || fixedStockUl <= 0) {
    errors.push('fixedStockUl 必须为正数');
  }
  if (!isFiniteNumber(fixedFinalUl) || fixedFinalUl <= 0) {
    errors.push('fixedFinalUl 必须为正数');
  }
  if (!isFiniteNumber(minPipetteUl) || minPipetteUl <= 0) {
    errors.push('minPipetteUl 必须为正数');
  }

  const moleculeType = input.moleculeType || 'ssRNA';
  if (!['ssRNA', 'ssDNA', 'dsDNA', 'custom'].includes(moleculeType)) {
    errors.push('moleculeType 必须为 ssRNA / ssDNA / dsDNA / custom');
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    errors.push('items 必须为非空数组');
  } else {
    input.items.forEach((it, idx) => {
      if (!isPlainObject(it)) {
        errors.push(`items[${idx}] 必须为对象`);
        return;
      }
      if (!isNonEmptyString(it.name)) errors.push(`items[${idx}].name 不能为空`);
      if (!isFiniteNumber(it.stockConc) || it.stockConc < 0) errors.push(`items[${idx}].stockConc 必须为非负数`);
      if (!VALID_DILUTION_UNITS.includes(normDilutionUnit(it.stockUnit))) {
        errors.push(`items[${idx}].stockUnit 无效`);
      }
      if (!isFiniteNumber(it.stockUl)) errors.push(`items[${idx}].stockUl 必须为数字`);
      if (!isFiniteNumber(it.diluentUl)) errors.push(`items[${idx}].diluentUl 必须为数字`);
      if (!isFiniteNumber(it.finalUl)) errors.push(`items[${idx}].finalUl 必须为数字`);
      if (!isNonEmptyString(it.status)) errors.push(`items[${idx}].status 不能为空`);
    });
  }

  if (errors.length > 0) return fail(errors);

  return pass({
    ...input,
    createdAt: isNonEmptyString(input.createdAt) ? input.createdAt : new Date().toISOString(),
    inputMode,
    calcMode,
    targetUnit: normTargetUnit,
    fixedStockUl,
    fixedFinalUl,
    minPipetteUl,
    diluentName: isNonEmptyString(input.diluentName) ? input.diluentName.trim() : 'Nuclease-free Water',
    moleculeType,
    lengthNt: isFiniteNumber(input.lengthNt) ? input.lengthNt : 100,
    customMwKda: isFiniteNumber(input.customMwKda) ? input.customMwKda : 160,
    notes: input.notes || '',
    items: input.items.map((it) => ({
      ...it,
      stockUnit: normDilutionUnit(it.stockUnit),
      suggestionText: it.suggestionText || '',
      warnings: Array.isArray(it.warnings) ? it.warnings : []
    }))
  });
}

/**
 * 8. 抗体与试剂库 (reagents/{reagentId}.json)
 */
export function validateReagent(input) {
  const errors = [];
  if (!isPlainObject(input)) return fail(['reagent 必须为对象']);

  if (!isNonEmptyString(input.reagentId)) errors.push('reagentId 不能为空');
  if (!isNonEmptyString(input.name)) errors.push('名称 name 不能为空');
  if (!REAGENT_CATEGORIES.includes(input.category)) {
    errors.push(`category 必须为 ${REAGENT_CATEGORIES.join(' / ')}`);
  }

  const expectedKdaRaw = input.expectedKda;
  let expectedKda = null;
  if (expectedKdaRaw !== undefined && expectedKdaRaw !== null && String(expectedKdaRaw).trim() !== '') {
    const parsedKda = Number(expectedKdaRaw);
    if (!Number.isFinite(parsedKda) || parsedKda <= 0) {
      errors.push('expectedKda 必须为正数');
    } else {
      expectedKda = parsedKda;
    }
  }

  const effRaw = input.primerEfficiency;
  let primerEfficiency = null;
  if (effRaw !== undefined && effRaw !== null && String(effRaw).trim() !== '') {
    const parsedEff = Number(effRaw);
    if (!Number.isFinite(parsedEff) || parsedEff < 50 || parsedEff > 130) {
      errors.push('引物扩增效率 primerEfficiency 需在 50%–130% 之间');
    } else {
      primerEfficiency = Math.round(parsedEff * 10) / 10;
    }
  }

  if (errors.length > 0) return fail(errors);

  const storageZone = STORAGE_ZONES.includes(input.storageZone) ? input.storageZone : '-20℃';
  const stockStatus = REAGENT_STOCK_STATES.includes(input.stockStatus) ? input.stockStatus : 'ok';

  return pass({
    reagentId: input.reagentId.trim(),
    name: input.name.trim(),
    category: input.category,
    targetProtein: String(input.targetProtein || '').trim(),
    expectedKda,
    primerEfficiency,
    hostSpecies: String(input.hostSpecies || '').trim(),
    brand: String(input.brand || '').trim(),
    catalogNo: String(input.catalogNo || '').trim(),
    lotNo: String(input.lotNo || '').trim(),
    dilution: String(input.dilution || '').trim(),
    sequence: String(input.sequence || '').trim(),
    concentration: String(input.concentration || '').trim(),
    storageZone,
    locationNote: String(input.locationNote || '').trim(),
    linkedBoxId: isNonEmptyString(input.linkedBoxId) ? input.linkedBoxId.trim() : null,
    linkedCoord: String(input.linkedCoord || '').trim(),
    stockStatus,
    notes: String(input.notes || '').trim(),
    updatedAt: isNonEmptyString(input.updatedAt) ? input.updatedAt : new Date().toISOString()
  });
}

/**
 * 9. 小鼠繁育配笼与产仔 (breedings/{breedingId}.json)
 */
export function validateBreeding(input) {
  const errors = [];
  if (!isPlainObject(input)) return fail(['breeding 必须为对象']);

  if (!isNonEmptyString(input.breedingId)) errors.push('breedingId 不能为空');
  if (!isNonEmptyString(input.name)) errors.push('配笼名称 name 不能为空');
  if (!isNonEmptyString(input.fatherEarTag) && !isNonEmptyString(input.motherEarTag)) {
    errors.push('至少填写父本或母本耳标号');
  }
  const status = input.status === 'retired' ? 'retired' : 'active';
  const tailSnipDays = Math.round(clampNum(input.tailSnipDays ?? 14, 1, 60));
  const weanDays = Math.round(clampNum(input.weanDays ?? 21, 1, 90));

  const littersRaw = input.litters === undefined ? [] : input.litters;
  if (!Array.isArray(littersRaw)) {
    errors.push('litters 必须为数组');
  } else {
    littersRaw.forEach((l, idx) => {
      if (!isPlainObject(l)) {
        errors.push(`litters[${idx}] 必须为对象`);
        return;
      }
      if (!isNonEmptyString(l.litterId)) errors.push(`litters[${idx}].litterId 不能为空`);
      if (!isNonEmptyString(l.dob)) errors.push(`litters[${idx}].dob 不能为空`);
    });
  }

  if (errors.length > 0) return fail(errors);

  const litters = littersRaw
    .map((l) => {
      const bornCount = l.bornCount !== undefined && l.bornCount !== null && l.bornCount !== ''
        ? Math.max(0, Math.round(Number(l.bornCount) || 0))
        : 0;
      const aliveCount = l.aliveCount !== undefined && l.aliveCount !== null && l.aliveCount !== ''
        ? Math.max(0, Math.round(Number(l.aliveCount) || 0))
        : bornCount;
      return {
        litterId: String(l.litterId).trim(),
        dob: String(l.dob).trim(),
        bornCount,
        aliveCount,
        maleCount: Math.max(0, Math.round(Number(l.maleCount) || 0)),
        femaleCount: Math.max(0, Math.round(Number(l.femaleCount) || 0)),
        tailSnipDate: String(l.tailSnipDate || '').trim(),
        weanDate: String(l.weanDate || '').trim(),
        scheduleId: isNonEmptyString(l.scheduleId) ? String(l.scheduleId).trim() : null,
        weaned: Boolean(l.weaned),
        weanedAnimalIds: Array.isArray(l.weanedAnimalIds)
          ? l.weanedAnimalIds.map((x) => String(x || '').trim()).filter(Boolean)
          : [],
        notes: String(l.notes || '').trim()
      };
    })
    .sort((a, b) => (b.dob || '').localeCompare(a.dob || ''));

  return pass({
    breedingId: input.breedingId.trim(),
    name: input.name.trim(),
    strain: String(input.strain || '').trim(),
    cohortId: isNonEmptyString(input.cohortId) ? input.cohortId.trim() : null,
    cageLabel: String(input.cageLabel || '').trim(),
    fatherEarTag: String(input.fatherEarTag || '').trim(),
    fatherGenotype: String(input.fatherGenotype || '').trim(),
    fatherAnimalId: isNonEmptyString(input.fatherAnimalId) ? input.fatherAnimalId.trim() : null,
    motherEarTag: String(input.motherEarTag || '').trim(),
    motherGenotype: String(input.motherGenotype || '').trim(),
    motherAnimalId: isNonEmptyString(input.motherAnimalId) ? input.motherAnimalId.trim() : null,
    pairedDate: String(input.pairedDate || '').trim(),
    status,
    tailSnipDays,
    weanDays,
    notes: String(input.notes || '').trim(),
    litters,
    updatedAt: isNonEmptyString(input.updatedAt) ? input.updatedAt : new Date().toISOString()
  });
}

/**
 * 10. 课题与实验记录 ELN (projects/{projectId}.json)
 */
export function validateProject(input) {
  const errors = [];
  if (!isPlainObject(input)) return fail(['project 必须为对象']);

  if (!isNonEmptyString(input.projectId)) errors.push('projectId 不能为空');
  if (!isNonEmptyString(input.name)) errors.push('课题名称 name 不能为空');

  const validStatuses = ['active', 'paused', 'completed', 'archived'];
  const status = validStatuses.includes(input.status) ? input.status : 'active';

  const entriesRaw = input.entries === undefined ? [] : input.entries;
  if (!Array.isArray(entriesRaw)) {
    errors.push('entries 必须为数组');
  } else {
    entriesRaw.forEach((e, idx) => {
      if (!isPlainObject(e)) {
        errors.push(`entries[${idx}] 必须为对象`);
        return;
      }
      if (!isNonEmptyString(e.entryId)) errors.push(`entries[${idx}].entryId 不能为空`);
      if (!isNonEmptyString(e.title)) errors.push(`entries[${idx}].title 不能为空`);
      if (!isNonEmptyString(e.date)) errors.push(`entries[${idx}].date 不能为空`);
    });
  }

  if (errors.length > 0) return fail(errors);

  const strArr = (arr) =>
    Array.isArray(arr)
      ? Array.from(new Set(arr.map((x) => String(x || '').trim()).filter(Boolean)))
      : [];

  const nowIso = new Date().toISOString();
  const entries = entriesRaw
    .map((e) => ({
      entryId: String(e.entryId).trim(),
      date: String(e.date).trim(),
      title: String(e.title).trim(),
      purpose: String(e.purpose || '').trim(),
      methods: String(e.methods || '').trim(),
      results: String(e.results || '').trim(),
      conclusion: String(e.conclusion || '').trim(),
      tags: strArr(e.tags),
      linkedCohortIds: strArr(e.linkedCohortIds),
      linkedBreedingIds: strArr(e.linkedBreedingIds),
      linkedAssayIds: strArr(e.linkedAssayIds),
      linkedScheduleIds: strArr(e.linkedScheduleIds),
      createdAt: isNonEmptyString(e.createdAt) ? e.createdAt : nowIso,
      updatedAt: isNonEmptyString(e.updatedAt) ? e.updatedAt : nowIso
    }))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));

  return pass({
    projectId: input.projectId.trim(),
    name: input.name.trim(),
    status,
    description: String(input.description || '').trim(),
    entries,
    createdAt: isNonEmptyString(input.createdAt) ? input.createdAt : nowIso,
    updatedAt: isNonEmptyString(input.updatedAt) ? input.updatedAt : nowIso
  });
}


