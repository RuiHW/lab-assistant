import { findEmptyCoords } from './grid.js';
import { csvCell, roundNum } from './utils.js';

const roundSmart = roundNum;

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
 * Returns { state: 'overdue'|'today'|'checked_today'|'upcoming'|'ok', daysDiff, label }.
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
  if (String(cage.lastCheckedAt || '').slice(0, 10) === todayIso) {
    return {
      state: 'checked_today',
      daysDiff,
      label: '今日已完成'
    };
  }
  if (daysDiff <= 1) {
    return {
      state: 'upcoming',
      daysDiff,
      label: '明天需检查'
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

export const DILUTION_UNITS = ['ng/µL', 'µg/mL', 'mg/mL', 'mM', 'µM', 'nM'];

export const MOLECULE_PRESETS = [
  { id: 'ssRNA', label: 'ssRNA (sgRNA / mRNA)', daPerUnit: 321.47, offsetDa: 18.02, unitLabel: 'nt', defaultLength: 100 },
  { id: 'ssDNA', label: 'ssDNA (引物 / Oligo)', daPerUnit: 308.95, offsetDa: -61.96, unitLabel: 'nt', defaultLength: 20 },
  { id: 'dsDNA', label: 'dsDNA (PCR / 质粒)', daPerUnit: 617.96, offsetDa: 36.04, unitLabel: 'bp', defaultLength: 500 },
  { id: 'custom', label: '自定义分子量 (kDa)', daPerUnit: 0, offsetDa: 0, unitLabel: 'kDa', defaultLength: 160 }
];

const MASS_UNIT_TO_NG_UL = {
  'ng/µL': 1,
  'µg/mL': 1,
  'mg/mL': 1000
};

const MOLAR_UNIT_TO_UM = {
  mM: 1000,
  'µM': 1,
  nM: 0.001
};

export function normalizeConcUnit(unit) {
  const s = String(unit || '').trim().replace(/μ/g, 'µ');
  const lower = s.toLowerCase();
  if (lower === 'ng/µl' || lower === 'ng/ul') return 'ng/µL';
  if (lower === 'µg/ml' || lower === 'ug/ml') return 'µg/mL';
  if (lower === 'mg/ml') return 'mg/mL';
  if (lower === 'mm') return 'mM';
  if (lower === 'µm' || lower === 'um') return 'µM';
  if (lower === 'nm') return 'nM';
  return null;
}

export function isMolarUnit(unit) {
  const norm = normalizeConcUnit(unit);
  return norm === 'mM' || norm === 'µM' || norm === 'nM';
}

export function computeMolecularWeightDa({
  moleculeType = 'ssRNA',
  lengthNt = 100,
  customMwKda = 160
} = {}) {
  if (moleculeType === 'custom') {
    const kda = Number(customMwKda);
    return Number.isFinite(kda) && kda > 0 ? roundSmart(kda * 1000, 2) : null;
  }
  const preset = MOLECULE_PRESETS.find((p) => p.id === moleculeType) || MOLECULE_PRESETS[0];
  const len = Number(lengthNt);
  if (!Number.isFinite(len) || len <= 0) return null;
  const da = len * preset.daPerUnit + preset.offsetDa;
  return da > 0 ? roundSmart(da, 2) : null;
}

export function convertConcentration(value, fromUnit, toUnit, mwDa = null) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    return { ok: false, value: null, needsMw: false, error: '浓度数值无效' };
  }
  const normFrom = normalizeConcUnit(fromUnit);
  const normTo = normalizeConcUnit(toUnit);
  if (!normFrom || !normTo) {
    return { ok: false, value: null, needsMw: false, error: `不支持的浓度单位: ${fromUnit || ''} → ${toUnit || ''}` };
  }
  if (normFrom === normTo) {
    return { ok: true, value: num, needsMw: false, error: '' };
  }

  const fromIsMass = Object.prototype.hasOwnProperty.call(MASS_UNIT_TO_NG_UL, normFrom);
  const toIsMass = Object.prototype.hasOwnProperty.call(MASS_UNIT_TO_NG_UL, normTo);

  if (fromIsMass && toIsMass) {
    const ngUl = num * MASS_UNIT_TO_NG_UL[normFrom];
    return { ok: true, value: ngUl / MASS_UNIT_TO_NG_UL[normTo], needsMw: false, error: '' };
  }
  if (!fromIsMass && !toIsMass) {
    const uM = num * MOLAR_UNIT_TO_UM[normFrom];
    return { ok: true, value: uM / MOLAR_UNIT_TO_UM[normTo], needsMw: false, error: '' };
  }

  const mw = Number(mwDa);
  if (!Number.isFinite(mw) || mw <= 0) {
    return { ok: false, value: null, needsMw: true, error: '质量浓度与摩尔浓度换算需要提供有效长度或分子量' };
  }

  if (!fromIsMass && toIsMass) {
    const uM = num * MOLAR_UNIT_TO_UM[normFrom];
    const ngUl = (uM * mw) / 1000;
    return { ok: true, value: ngUl / MASS_UNIT_TO_NG_UL[normTo], needsMw: true, error: '' };
  }

  const ngUl = num * MASS_UNIT_TO_NG_UL[normFrom];
  const uM = (ngUl * 1000) / mw;
  return { ok: true, value: uM / MOLAR_UNIT_TO_UM[normTo], needsMw: true, error: '' };
}

function ceilOneDecimal(val) {
  return Math.ceil(val * 10 - 1e-9) / 10;
}

function computeTwoStepSerialPlan({
  dilutionFactor,
  stockInTargetUnit,
  targetUnit,
  desiredFinalUl,
  minPipetteUl,
  maxSingleStepUl,
  diluentName
}) {
  if (!(dilutionFactor >= 4)) return null;
  const minP = Math.max(0.05, Number(minPipetteUl) || 0.5);
  const maxSingle = Math.max(50, Number(maxSingleStepUl) || 1500);
  const sqrtD = Math.sqrt(dilutionFactor);

  const rawCandidates = [2, 4, 5, 8, 10, 20, 25, 40, 50, 100, 200, 250, 500, 1000];
  const roundedSqrt = Math.round(sqrtD);
  if (roundedSqrt > 1 && roundedSqrt < dilutionFactor) {
    rawCandidates.push(roundedSqrt);
  }
  const candidates = Array.from(new Set(rawCandidates))
    .filter((d1) => d1 > 1.2 && d1 < dilutionFactor * 0.95)
    .sort((a, b) => Math.abs(Math.log(a / sqrtD)) - Math.abs(Math.log(b / sqrtD)));

  const finalTargets = [];
  const baseFinal2 = roundSmart(
    Math.min(maxSingle, Math.max(2 * minP, desiredFinalUl > maxSingle ? 20 : desiredFinalUl)),
    1
  );
  finalTargets.push(baseFinal2);
  for (const fallbackVol of [20, 50, 100]) {
    if (fallbackVol <= maxSingle && !finalTargets.includes(fallbackVol) && fallbackVol >= 2 * minP) {
      finalTargets.push(fallbackVol);
    }
  }

  for (const targetFinal2 of finalTargets) {
    for (const d1 of candidates) {
      const d2 = dilutionFactor / d1;
      if (d2 <= 1.05) continue;
      const step2In = roundSmart(targetFinal2 / d2, 1);
      const step2Dil = roundSmart(targetFinal2 - step2In, 1);
      if (step2In < minP - 1e-9 || step2Dil < minP - 1e-9) continue;

      let step1In = Math.max(1.0, ceilOneDecimal(minP));
      let step1Final = roundSmart(step1In * d1, 1);
      let step1Dil = roundSmart(step1Final - step1In, 1);

      while (step1Final < step2In + 1.0 && step1Final <= maxSingle) {
        step1In = roundSmart(step1In + 0.5, 1);
        step1Final = roundSmart(step1In * d1, 1);
        step1Dil = roundSmart(step1Final - step1In, 1);
      }

      if (step1Dil < minP - 1e-9) continue;
      if (step1Final > maxSingle + 1e-9) continue;

      const intermediateConc = roundSmart(stockInTargetUnit / d1, 2);
      const step2Factor = roundSmart(d2, 2);
      return {
        step1Factor: roundSmart(d1, 2),
        step2Factor,
        intermediateConc,
        intermediateUnit: targetUnit,
        step1: {
          stockUl: step1In,
          diluentUl: step1Dil,
          finalUl: step1Final
        },
        step2: {
          intermediateUl: step2In,
          diluentUl: step2Dil,
          finalUl: targetFinal2
        },
        summary: `两步稀释: ① 取 ${step1In.toFixed(1)} µL 原液 + ${step1Dil.toFixed(1)} µL ${diluentName}（${roundSmart(d1, 2)}× 中间液 ${intermediateConc} ${targetUnit}）；② 取 ${step2In.toFixed(1)} µL 中间液 + ${step2Dil.toFixed(1)} µL ${diluentName} → ${targetFinal2.toFixed(1)} µL`
      };
    }
  }
  return null;
}

/**
 * Compute single-sample C1*V1 = C2*V2 micro-volume dilution plan (rounded to 0.1 uL).
 */
export function calculateDilutionItem(item = {}, defaults = {}) {
  const merged = { ...defaults, ...item };
  const name = String(merged.name || '').trim() || '未命名样本';
  const stockConc = Number(merged.stockConc);
  const stockUnit = normalizeConcUnit(merged.stockUnit || defaults.stockUnit || 'ng/µL') || 'ng/µL';
  const targetConc = Number(merged.targetConc);
  const targetUnit = normalizeConcUnit(merged.targetUnit || defaults.targetUnit || 'ng/µL') || 'ng/µL';
  const calcMode = merged.calcMode === 'fixed_final' ? 'fixed_final' : 'fixed_stock';
  const fixedStockUl = Number(merged.fixedStockUl ?? 1);
  const fixedFinalUl = Number(merged.fixedFinalUl ?? 20);
  const minPipetteUl = Math.max(0.05, Number(merged.minPipetteUl ?? 0.5) || 0.5);
  const maxSingleStepUl = Math.max(50, Number(merged.maxSingleStepUl ?? 1500) || 1500);
  const diluentName = String(merged.diluentName || 'Nuclease-free Water').trim() || 'Nuclease-free Water';
  const moleculeType = merged.moleculeType || 'ssRNA';
  const lengthNt = Number(merged.lengthNt ?? 100);
  const customMwKda = Number(merged.customMwKda ?? 160);
  const mwDa =
    merged.mwDa && Number.isFinite(Number(merged.mwDa)) && Number(merged.mwDa) > 0
      ? Number(merged.mwDa)
      : computeMolecularWeightDa({ moleculeType, lengthNt, customMwKda });

  const baseResult = {
    rowId: merged.rowId || null,
    name,
    stockConc: Number.isFinite(stockConc) ? stockConc : 0,
    stockUnit,
    targetConc: Number.isFinite(targetConc) ? targetConc : 0,
    targetUnit,
    stockInTargetUnit: 0,
    mwDa,
    dilutionFactor: 0,
    stockUl: 0,
    diluentUl: 0,
    finalUl: 0,
    achievedConc: 0,
    diluentName,
    status: 'invalid',
    error: '',
    warnings: [],
    enlargedPlan: null,
    twoStepPlan: null,
    suggestionText: ''
  };

  if (!Number.isFinite(stockConc) || stockConc <= 0) {
    return { ...baseResult, error: '请输入大于 0 的原液浓度', suggestionText: '请输入大于 0 的原液浓度' };
  }
  if (!Number.isFinite(targetConc) || targetConc <= 0) {
    return { ...baseResult, error: '目标浓度必须大于 0', suggestionText: '目标浓度必须大于 0' };
  }
  if (calcMode === 'fixed_stock' && (!Number.isFinite(fixedStockUl) || fixedStockUl <= 0)) {
    return { ...baseResult, error: '原液取样量必须大于 0 µL', suggestionText: '原液取样量必须大于 0 µL' };
  }
  if (calcMode === 'fixed_final' && (!Number.isFinite(fixedFinalUl) || fixedFinalUl <= 0)) {
    return { ...baseResult, error: '目标终体积必须大于 0 µL', suggestionText: '目标终体积必须大于 0 µL' };
  }

  const conv = convertConcentration(stockConc, stockUnit, targetUnit, mwDa);
  if (!conv.ok) {
    return { ...baseResult, error: conv.error, suggestionText: conv.error };
  }

  const stockInTargetUnit = conv.value;
  const dilutionFactor = stockInTargetUnit / targetConc;

  if (dilutionFactor < 1 - 1e-9) {
    const msg = '原液浓度低于目标浓度，无法通过稀释达到目标浓度';
    return {
      ...baseResult,
      stockInTargetUnit: roundSmart(stockInTargetUnit, 3),
      dilutionFactor: roundSmart(dilutionFactor, 3),
      status: 'insufficient',
      error: msg,
      warnings: [msg],
      suggestionText: msg
    };
  }

  if (Math.abs(dilutionFactor - 1) <= 1e-6) {
    const baseVol = roundSmart(calcMode === 'fixed_final' ? fixedFinalUl : fixedStockUl, 1);
    return {
      ...baseResult,
      stockInTargetUnit: roundSmart(stockInTargetUnit, 3),
      dilutionFactor: 1,
      stockUl: baseVol,
      diluentUl: 0,
      finalUl: baseVol,
      achievedConc: roundSmart(targetConc, 2),
      status: 'ok',
      suggestionText: '原液已达目标浓度，无需加稀释液'
    };
  }

  const rawStock = calcMode === 'fixed_stock' ? fixedStockUl : fixedFinalUl / dilutionFactor;
  const rawFinal = calcMode === 'fixed_stock' ? fixedStockUl * dilutionFactor : fixedFinalUl;
  const rawDiluent = rawFinal - rawStock;

  const stockUl = roundSmart(rawStock, 1);
  const finalUl = roundSmart(rawFinal, 1);
  const diluentUl = roundSmart(rawDiluent, 1);

  const warnings = [];
  const lowStock = rawStock < minPipetteUl - 1e-9;
  const lowDiluent = rawDiluent > 0 && rawDiluent < minPipetteUl - 1e-9;
  const highVolume = rawFinal > maxSingleStepUl + 1e-9;

  if (lowStock) {
    warnings.push(`原液取样量 (${rawStock.toFixed(2)} µL) 低于最小移液量 ${minPipetteUl} µL`);
  }
  if (lowDiluent) {
    warnings.push(`稀释液体积 (${rawDiluent.toFixed(2)} µL) 低于最小移液量 ${minPipetteUl} µL`);
  }
  if (highVolume) {
    warnings.push(`单步终体积 (${finalUl.toFixed(1)} µL) 超过单管上限 ${maxSingleStepUl} µL`);
  }

  let enlargedPlan = null;
  let twoStepPlan = null;

  if (lowStock || lowDiluent) {
    const neededStock = Math.max(minPipetteUl, minPipetteUl / (dilutionFactor - 1));
    let s = ceilOneDecimal(neededStock);
    let f = roundSmart(s * dilutionFactor, 1);
    let d = roundSmart(f - s, 1);
    let guard = 0;
    while (d < minPipetteUl - 1e-9 && f <= maxSingleStepUl * 2 && guard < 30) {
      s = roundSmart(s + 0.1, 1);
      f = roundSmart(s * dilutionFactor, 1);
      d = roundSmart(f - s, 1);
      guard += 1;
    }
    if (f <= maxSingleStepUl * 2 + 1e-9 && d >= minPipetteUl - 1e-9) {
      enlargedPlan = {
        stockUl: s,
        diluentUl: d,
        finalUl: f,
        summary: `放大一步: 取 ${s.toFixed(1)} µL 原液 + ${d.toFixed(1)} µL ${diluentName} → ${f.toFixed(1)} µL`
      };
    }
  }

  if (dilutionFactor >= 4) {
    const desiredFinal2 =
      calcMode === 'fixed_final'
        ? rawFinal
        : rawFinal > maxSingleStepUl
          ? 20
          : Math.max(20, rawFinal);
    twoStepPlan = computeTwoStepSerialPlan({
      dilutionFactor,
      stockInTargetUnit,
      targetUnit,
      desiredFinalUl: desiredFinal2,
      minPipetteUl,
      maxSingleStepUl,
      diluentName
    });
  }

  let status = 'ok';
  if (lowStock || lowDiluent) status = 'micro_warning';
  else if (highVolume) status = 'volume_warning';

  const recommendedPlan = (lowStock || highVolume) && twoStepPlan ? 'two_step' : 'one_step';

  const suggestionParts = [...warnings];
  if (enlargedPlan) suggestionParts.push(enlargedPlan.summary);
  if (twoStepPlan && (lowStock || highVolume)) suggestionParts.push(twoStepPlan.summary);

  const achievedConc = finalUl > 0 ? roundSmart((stockInTargetUnit * stockUl) / finalUl, 2) : 0;

  return {
    ...baseResult,
    stockInTargetUnit: roundSmart(stockInTargetUnit, 3),
    dilutionFactor: roundSmart(dilutionFactor, 2),
    stockUl,
    diluentUl,
    finalUl,
    achievedConc,
    status,
    recommendedPlan,
    warnings,
    enlargedPlan,
    twoStepPlan,
    suggestionText: suggestionParts.join('；')
  };
}

export function calculateBatchDilution(config = {}) {
  const items = Array.isArray(config.items) ? config.items : [];
  const results = items.map((item) => calculateDilutionItem(item, config));

  let okCount = 0;
  let warningCount = 0;
  let insufficientCount = 0;
  let invalidCount = 0;
  let totalStockUl = 0;
  let totalDiluentUl = 0;
  let totalFinalUl = 0;

  for (const r of results) {
    if (r.status === 'ok') {
      okCount += 1;
      totalStockUl += r.stockUl;
      totalDiluentUl += r.diluentUl;
      totalFinalUl += r.finalUl;
    } else if (r.status === 'micro_warning' || r.status === 'volume_warning') {
      warningCount += 1;
      totalStockUl += r.stockUl;
      totalDiluentUl += r.diluentUl;
      totalFinalUl += r.finalUl;
    } else if (r.status === 'insufficient') {
      insufficientCount += 1;
    } else {
      invalidCount += 1;
    }
  }

  return {
    items: results,
    summary: {
      totalCount: results.length,
      okCount,
      warningCount,
      insufficientCount,
      invalidCount,
      totalStockUl: roundSmart(totalStockUl, 1),
      totalDiluentUl: roundSmart(totalDiluentUl, 1),
      totalFinalUl: roundSmart(totalFinalUl, 1)
    }
  };
}

function parseNumericAndUnitToken(token) {
  const m = /^([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s*(.*)$/.exec(String(token || '').trim());
  if (!m) return null;
  const val = Number.parseFloat(m[1]);
  if (!Number.isFinite(val)) return null;
  const rest = m[2].trim();
  const unit = rest ? normalizeConcUnit(rest) : null;
  if (rest && !unit) return null;
  return { value: val, unit };
}

export function parseDilutionPasteText(rawText, defaultStockUnit = 'ng/µL') {
  const normDefault = normalizeConcUnit(defaultStockUnit) || 'ng/µL';
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsed = [];
  let seq = 1;

  lines.forEach((line, idx) => {
    let tokens;
    if (/[\t,|]/.test(line)) {
      tokens = line
        .split(/[\t,|]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      const multi = line
        .split(/\s{2,}/)
        .map((s) => s.trim())
        .filter(Boolean);
      tokens = multi.length > 1 ? multi : line.split(/\s+/).filter(Boolean);
    }
    if (tokens.length === 0) return;

    // Skip probable header row on first line when no numeric token exists
    if (idx === 0 && !tokens.some((t) => parseNumericAndUnitToken(t) !== null)) {
      return;
    }

    if (tokens.length === 1) {
      const numInfo = parseNumericAndUnitToken(tokens[0]);
      if (numInfo && numInfo.value >= 0) {
        parsed.push({
          name: `Sample-${seq}`,
          stockConc: numInfo.value,
          stockUnit: numInfo.unit || normDefault
        });
        seq += 1;
      }
      return;
    }

    if (tokens.length === 2) {
      const firstNum = parseNumericAndUnitToken(tokens[0]);
      const secondUnit = normalizeConcUnit(tokens[1]);
      if (firstNum && firstNum.value >= 0 && secondUnit) {
        parsed.push({
          name: `Sample-${seq}`,
          stockConc: firstNum.value,
          stockUnit: secondUnit
        });
        seq += 1;
        return;
      }
    }

    const lastUnit = normalizeConcUnit(tokens[tokens.length - 1]);
    if (lastUnit && tokens.length >= 3) {
      const concInfo = parseNumericAndUnitToken(tokens[tokens.length - 2]);
      if (concInfo && concInfo.value >= 0) {
        parsed.push({
          name: tokens.slice(0, -2).join(' ') || `Sample-${seq}`,
          stockConc: concInfo.value,
          stockUnit: lastUnit
        });
        seq += 1;
        return;
      }
    }

    const lastNum = parseNumericAndUnitToken(tokens[tokens.length - 1]);
    if (lastNum && lastNum.value >= 0) {
      parsed.push({
        name: tokens.slice(0, -1).join(' ') || `Sample-${seq}`,
        stockConc: lastNum.value,
        stockUnit: lastNum.unit || normDefault
      });
      seq += 1;
      return;
    }

    if (tokens.length >= 2) {
      const secondNum = parseNumericAndUnitToken(tokens[1]);
      if (secondNum && secondNum.value >= 0) {
        parsed.push({
          name: tokens[0] || `Sample-${seq}`,
          stockConc: secondNum.value,
          stockUnit: (tokens[2] && normalizeConcUnit(tokens[2])) || secondNum.unit || normDefault
        });
        seq += 1;
      }
    }
  });

  return parsed;
}

const escapeCsvCell = csvCell;

function dilutionStatusLabel(status) {
  if (status === 'ok') return '正常';
  if (status === 'micro_warning') return '微量移液提醒';
  if (status === 'volume_warning') return '终体积超单管提醒';
  if (status === 'insufficient') return '原液浓度不足';
  return '待完善';
}

export function formatDilutionCsv(payload = {}) {
  const diluentFallback = payload.diluentName || 'Nuclease-free Water';
  const rows = [
    [
      '样本名称',
      '原液浓度',
      '原液单位',
      '目标浓度',
      '目标单位',
      '稀释倍数',
      '取原液(µL)',
      '加稀释液(µL)',
      '稀释液',
      '终体积(µL)',
      '状态',
      '微量/操作建议'
    ]
  ];

  for (const item of payload.items || []) {
    rows.push([
      item.name || '',
      item.stockConc ?? '',
      item.stockUnit || payload.stockUnit || '',
      item.targetConc ?? payload.targetConc ?? '',
      item.targetUnit || payload.targetUnit || '',
      item.dilutionFactor ?? '',
      item.stockUl ?? 0,
      item.diluentUl ?? 0,
      item.diluentName || diluentFallback,
      item.finalUl ?? 0,
      dilutionStatusLabel(item.status),
      item.suggestionText || ''
    ]);
  }

  const body = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
  return `\uFEFF${body}\r\n`;
}

function parseOffsetLabelToHours(label) {
  const clean = String(label || '').trim();
  const dayMatch = /^(?:d(?:ay)?\s*([+-]?\d+(?:\.\d+)?)|第\s*([+-]?\d+(?:\.\d+)?)\s*天)$/i.exec(clean);
  if (dayMatch) {
    const days = Number.parseFloat(dayMatch[1] ?? dayMatch[2]);
    return Number.isFinite(days) ? roundSmart(days * 24, 4) : 0;
  }
  const hrMatch = /^([+-]?\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours|小时)$/i.exec(clean);
  if (hrMatch) {
    const hrs = Number.parseFloat(hrMatch[1]);
    return Number.isFinite(hrs) ? roundSmart(hrs, 4) : 0;
  }
  const minMatch = /^([+-]?\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes|分钟)$/i.exec(clean);
  if (minMatch) {
    const mins = Number.parseFloat(minMatch[1]);
    return Number.isFinite(mins) ? roundSmart(mins / 60, 4) : 0;
  }
  const numMatch = /^([+-]?\d+(?:\.\d+)?)$/.exec(clean);
  if (numMatch) {
    const hrs = Number.parseFloat(numMatch[1]);
    return Number.isFinite(hrs) ? roundSmart(hrs, 4) : 0;
  }
  const embeddedDay = /day\s*([+-]?\d+(?:\.\d+)?)/i.exec(clean);
  if (embeddedDay) {
    return roundSmart(Number.parseFloat(embeddedDay[1]) * 24, 4);
  }
  return 0;
}

export function parseSopStepsText(rawText) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const steps = [];
  for (const line of lines) {
    const parts = line.split(/[|｜\t]/).map((s) => s.trim());
    if (parts.length < 2) {
      throw new Error(`SOP 步骤格式错误：「${line}」（请使用：相对时间 | 步骤名称 | 分钟数）`);
    }
    const offsetLabel = parts[0] || 'Day 0';
    const title = parts[1];
    const durationMinutes = Number.parseFloat(parts[2] || '30');
    if (!title) {
      throw new Error(`SOP 步骤缺少名称：「${line}」`);
    }
    if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
      throw new Error(`SOP 步骤时长必须为正数：「${line}」`);
    }
    steps.push({
      offsetLabel,
      offsetHours: parseOffsetLabelToHours(offsetLabel),
      title,
      durationMinutes
    });
  }

  if (steps.length === 0) {
    throw new Error('请至少填写 1 个 SOP 步骤');
  }
  return steps;
}

