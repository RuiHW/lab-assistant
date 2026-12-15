import { findEmptyCoords } from './grid.js';

function roundSmart(val, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(val * factor) / factor;
}

export function toLocalDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToDateString(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return toLocalDateString(dt);
}

export function diffDaysBetweenDates(fromDateStr, toDateStr) {
  const [y1, m1, d1] = fromDateStr.split('-').map((n) => Number.parseInt(n, 10));
  const [y2, m2, d2] = toDateStr.split('-').map((n) => Number.parseInt(n, 10));
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86400000);
}

/**
 * Compute Master Mix recipe totals across occupied wells with configurable overage (default 10%).
 */
export function calculateMasterMix(assay, overrideOveragePercent = null) {
  if (!assay || assay.type !== 'plate_96') {
    throw new Error('calculateMasterMix 仅适用于孔板实验 (plate_96)');
  }
  const wells = Object.values(assay.wells || {});
  const occupiedCount = wells.filter((w) => w && (w.label || w.sampleId || w.animalId || w.groupId)).length;
  const checkedCount = wells.filter((w) => w && w.checked).length;

  const overagePercent =
    overrideOveragePercent !== null && overrideOveragePercent !== undefined
      ? Number(overrideOveragePercent)
      : Number(assay.masterMix?.overagePercent ?? 10);

  const multiplier = occupiedCount > 0 ? occupiedCount * (1 + overagePercent / 100) : 0;
  const effectiveReactions = roundSmart(multiplier, 2);
  const reactionVolumeUl = Number(assay.masterMix?.reactionVolumeUl ?? 20);

  const reagents = (assay.masterMix?.reagents || []).map((r) => {
    const perReactionUl = Number(r.perReactionUl || 0);
    const totalUl = roundSmart(perReactionUl * multiplier, 1);
    return {
      ...r,
      perReactionUl,
      totalUl
    };
  });

  const sumPerReactionUl = roundSmart(
    reagents.reduce((acc, r) => acc + r.perReactionUl, 0),
    2
  );
  const totalMixUl = roundSmart(reagents.reduce((acc, r) => acc + r.totalUl, 0), 1);
  const expectedTotalUl = roundSmart(reactionVolumeUl * multiplier, 1);

  return {
    occupiedCount,
    checkedCount,
    overagePercent,
    effectiveReactions,
    reactionVolumeUl,
    sumPerReactionUl,
    totalMixUl,
    expectedTotalUl,
    reagents
  };
}

/**
 * Scale a buffer/reagent recipe linearly to targetVolumeMl.
 */
export function scaleRecipe(recipe, targetVolumeMl) {
  if (!recipe || !Number.isFinite(recipe.baseVolumeMl) || recipe.baseVolumeMl <= 0) {
    throw new Error('无效的基础配方');
  }
  const target = Number(targetVolumeMl);
  if (!Number.isFinite(target) || target <= 0) {
    throw new Error('目标体积必须大于 0 mL');
  }
  const factor = target / recipe.baseVolumeMl;

  const components = recipe.components.map((comp) => {
    const scaled = comp.amount * factor;
    let displayAmount = roundSmart(scaled, 3);
    let displayUnit = comp.unit;
    let helperNote = '';

    if (comp.unit === 'g' && scaled > 0 && scaled < 0.1) {
      helperNote = `≈ ${roundSmart(scaled * 1000, 1)} mg`;
    } else if (comp.unit === 'mL' && scaled > 0 && scaled < 1) {
      helperNote = `≈ ${roundSmart(scaled * 1000, 1)} µL`;
    } else if (comp.unit === 'L' && scaled > 0 && scaled < 1) {
      helperNote = `≈ ${roundSmart(scaled * 1000, 1)} mL`;
    }

    return {
      ...comp,
      scaledAmount: displayAmount,
      displayUnit,
      helperNote
    };
  });

  return {
    recipeId: recipe.recipeId,
    name: recipe.name,
    baseVolumeMl: recipe.baseVolumeMl,
    targetVolumeMl: target,
    factor: roundSmart(factor, 4),
    benchTip: recipe.benchTip || '',
    components
  };
}

/**
 * Determine cage check urgency relative to todayIso (YYYY-MM-DD).
 * Returns { state: 'overdue'|'today'|'upcoming'|'ok', daysDiff, label }.
 */
export function getCageCheckStatus(cage, todayIso = toLocalDateString(new Date())) {
  if (!cage || !cage.nextCheckAt) {
    return { state: 'ok', daysDiff: 999, label: '未设提醒' };
  }
  const targetDate = cage.nextCheckAt.slice(0, 10);
  const daysDiff = diffDaysBetweenDates(todayIso, targetDate);

  if (daysDiff < 0) {
    return {
      state: 'overdue',
      daysDiff,
      label: `已逾期 ${Math.abs(daysDiff)} 天`
    };
  }
  if (daysDiff === 0) {
    return {
      state: 'today',
      daysDiff: 0,
      label: '今天需检查'
    };
  }
  if (daysDiff <= 2) {
    return {
      state: 'upcoming',
      daysDiff,
      label: `${daysDiff} 天后检查`
    };
  }
  return {
    state: 'ok',
    daysDiff,
    label: `${daysDiff} 天后检查`
  };
}

/**
 * Instantiate an SOP relative-time template into a concrete dated schedule.
 */
export function instantiateSopTemplate(template, options = {}) {
  const startDate = options.startDate || toLocalDateString(new Date());
  const scheduleId = options.scheduleId || `sched-${Date.now()}`;
  const title = options.title || `${template.name} (${startDate})`;
  const linkedCohortId = options.linkedCohortId || null;
  const linkedCageIds = Array.isArray(options.linkedCageIds) ? options.linkedCageIds : [];

  const [y, m, d] = startDate.split('-').map((n) => Number.parseInt(n, 10));
  const baseMs = new Date(y, m - 1, d, 9, 0, 0).getTime();

  const steps = template.steps.map((step, index) => {
    const stepDt = new Date(baseMs + Number(step.offsetHours || 0) * 3600000);
    const scheduledDate = toLocalDateString(stepDt);
    const hh = String(stepDt.getHours()).padStart(2, '0');
    const mm = String(stepDt.getMinutes()).padStart(2, '0');

    return {
      stepId: `${scheduleId}-step-${index + 1}`,
      title: step.title,
      offsetLabel: step.offsetLabel,
      scheduledDate,
      scheduledTime: `${hh}:${mm}`,
      durationMinutes: step.durationMinutes || 30,
      status: 'pending',
      startedAt: null,
      completedAt: null,
      linkedCohortId,
      linkedCageIds,
      linkedSamples: [],
      observations: []
    };
  });

  return {
    scheduleId,
    title,
    templateId: template.templateId,
    startDate,
    status: 'active',
    googleCalendarSyncStatus: 'unconfigured',
    steps
  };
}

/**
 * Deterministically allocate sequential empty cryobox slots for endpoint tissue harvesting.
 */
export function planEndpointHarvest(box, animals, tissues, harvestDate = toLocalDateString(new Date()), colorMap = {}) {
  if (!box) return { ok: false, errors: ['未选择目标冻存盒'], entries: [] };
  if (!Array.isArray(animals) || animals.length === 0) {
    return { ok: false, errors: ['请至少选择 1 只小鼠'], entries: [] };
  }
  if (!Array.isArray(tissues) || tissues.length === 0) {
    return { ok: false, errors: ['请至少选择 1 种组织样本'], entries: [] };
  }

  const totalNeeded = animals.length * tissues.length;
  const emptyResult = findEmptyCoords(box.rows, box.cols, box.slots || {}, totalNeeded);
  if (!emptyResult.ok) {
    return { ok: false, errors: emptyResult.errors, entries: [] };
  }

  const entries = [];
  let cursor = 0;
  for (const animal of animals) {
    for (const tissue of tissues) {
      const coord = emptyResult.coords[cursor];
      cursor += 1;
      const color = colorMap[animal.group] || '#3F6F58';
      entries.push({
        coord,
        sampleId: `smp-${animal.animalId}-${tissue}-${Date.now()}-${cursor}`.replace(/\s+/g, ''),
        label: `${animal.animalId} ${tissue}`,
        cohortId: animal.cohortId || null,
        animalId: animal.animalId,
        tissueType: tissue,
        harvestDate,
        color,
        status: 'stored',
        notes: `${animal.group || ''} · 终点取材入库`.trim()
      });
    }
  }

  return {
    ok: true,
    errors: [],
    entries
  };
}
