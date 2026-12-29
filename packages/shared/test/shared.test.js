import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DILUTION_UNITS,
  MOLECULE_PRESETS,
  suggestPipetteRange,
  formatVolumeUl,
  validateGridDimensions,
  rowIndexToLabel,
  formatCoord,
  parseCoord,
  generateCoords,
  findEmptyCoords,
  parseFreezerLocation,
  formatFreezerLocation,
  validateCohort,
  validateCryoBox,
  validateReagent,
  validateAssay,
  validateTemplate,
  validateSchedule,
  SCHEDULE_COLORS,
  isScheduleExpired,
  computeScheduleDisplayArchived,
  layoutWeekSpanBars,
  validateRecipe,
  validateAuditLog,
  validateDilution,
  validateBreeding,
  validateProject,
  parseQpcrTableText,
  efficiencyFromSlope,
  isNtcSampleName,
  applyHolmBonferroni,
  computeQpcrDdct,
  computeWelchTTest,
  renderQpcrChartSvg,
  formatQpcrCsv,
  getCoordsInRect,
  getRowCoords,
  getColCoords,
  getAllPlateCoords,
  deriveQpcrDefinitions,
  applyQpcrBatchAssignment,
  clamp,
  roundNum,
  calcMean,
  calcSampleSd,
  escXml,
  csvCell,
  deepClone,
  inferGroupName,
  renderScatterBarChartSvg,
  computeLitterMilestones,
  computeLitterGenotypeStats,
  planLitterWeaning,
  computeWeightSeries,
  renderWeightChartSvg,
  formatWeightCsv,
  collectElnReportData,
  renderElnReportHtml,
  renderElnReportMarkdown,
  calculateMasterMix,
  scaleRecipe,
  getCageCheckStatus,
  instantiateSopTemplate,
  planEndpointHarvest,
  normalizeConcUnit,
  computeMolecularWeightDa,
  convertConcentration,
  calculateDilutionItem,
  calculateBatchDilution,
  parseDilutionPasteText,
  formatDilutionCsv,
  parseSopStepsText,
  toLocalDateString,
  addDaysToDateString,
  shiftMonthDate,
  getWeekStartDate,
  buildMonthCalendarDays,
  buildWeekCalendarDays,
  collectCalendarEvents,
  buildQpcrAutoLayout,
  calculatePerGeneMasterMix
} from '../src/index.js';

function createSampleFixture() {
  const cohort = {
    cohortId: 'cohort-test-01',
    name: 'Test C57BL/6J Cohort',
    strain: 'C57BL/6J',
    modelingMethod: 'WT Control',
    startDate: '2026-12-15',
    status: 'active',
    cages: [
      {
        cageId: 'C1-A',
        label: 'C1-A Control',
        location: 'Room A',
        group: 'Control',
        checkIntervalDays: 3,
        nextCheckAt: '2026-12-15',
        checkPurpose: 'Routine check'
      }
    ],
    animals: [
      { animalId: 'M-01', cageId: 'C1-A', earTag: '01', sex: 'M', group: 'Control', genotype: 'WT', status: 'alive' },
      { animalId: 'M-02', cageId: 'C1-A', earTag: '02', sex: 'M', group: 'Control', genotype: 'Het', status: 'alive' }
    ]
  };

  const box = {
    boxId: 'box-test-01',
    name: 'Test -80 Box',
    freezerLocation: 'Freezer 1',
    rows: 9,
    cols: 9,
    slots: {
      A1: { sampleId: 'smp-1', coord: 'A1', animalId: 'M-01', tissueType: '肝脏', status: 'stored' },
      A2: { sampleId: 'smp-2', coord: 'A2', animalId: 'M-01', tissueType: '血清', status: 'used' }
    }
  };

  const plate = {
    assayId: 'assay-plate-test',
    type: 'plate_96',
    name: 'qPCR 36-well Test',
    rows: 8,
    cols: 12,
    groups: [{ groupId: 'g1', name: 'Ctrl', color: '#3F6F58' }],
    wells: Object.fromEntries(
      Array.from({ length: 36 }, (_, idx) => {
        const r = Math.floor(idx / 12);
        const c = idx % 12;
        const coord = formatCoord(r, c);
        return [
          coord,
          { coord, label: `S-${idx + 1}`, groupId: 'g1', checked: idx < 12 }
        ];
      })
    ),
    masterMix: {
      reactionVolumeUl: 20,
      overagePercent: 10,
      reagents: [
        { name: '2x Mix', perReactionUl: 10, stockConc: '2x', finalConc: '1x' },
        { name: 'Primers', perReactionUl: 1.6, stockConc: '10 uM', finalConc: '0.4 uM' },
        { name: 'H2O', perReactionUl: 6.4, stockConc: '-', finalConc: '-' }
      ]
    }
  };

  const pbs = {
    recipeId: 'rec-test-pbs',
    name: '10x PBS',
    baseVolumeMl: 1000,
    components: [{ name: 'NaCl', amount: 80, unit: 'g', concentrationNote: '' }]
  };

  const tae = {
    recipeId: 'rec-test-tae',
    name: '1x TAE',
    baseVolumeMl: 1000,
    components: [{ name: '50x TAE Stock', amount: 20, unit: 'mL', concentrationNote: '' }]
  };

  const template = {
    templateId: 'tpl-test-01',
    name: 'Transfection SOP',
    steps: [
      { title: 'Seed', offsetLabel: 'Day 0', offsetHours: 0, durationMinutes: 30 },
      { title: 'Transfect', offsetLabel: '+24h', offsetHours: 24, durationMinutes: 45 },
      { title: 'Harvest', offsetLabel: '+72h', offsetHours: 72, durationMinutes: 60 }
    ]
  };

  const schedule = instantiateSopTemplate(template, {
    scheduleId: 'sched-test-01',
    startDate: '2026-12-15',
    linkedCohortId: 'cohort-test-01',
    linkedCageIds: ['C1-A']
  });

  const auditLog = {
    logId: 'log-test-01',
    timestamp: '2026-12-15T09:00:00Z',
    toolName: 'upsert_cohort',
    entityType: 'cohorts',
    entityId: 'cohort-test-01',
    beforeSnapshot: cohort
  };

  return { cohort, box, plate, pbs, tae, template, schedule, auditLog };
}

test('grid dimensions validation and coordinate utilities', () => {
  assert.equal(validateGridDimensions(8, 12).ok, true);
  assert.equal(validateGridDimensions(5, 7).ok, true);
  assert.equal(validateGridDimensions(16, 24).ok, true);
  assert.equal(validateGridDimensions(0, 12).ok, false);
  assert.equal(validateGridDimensions(17, 12).ok, false);
  assert.equal(validateGridDimensions(8, 25).ok, false);
  assert.equal(validateGridDimensions(4.5, 6).ok, false);

  assert.equal(rowIndexToLabel(0), 'A');
  assert.equal(rowIndexToLabel(15), 'P');
  assert.equal(formatCoord(0, 0), 'A1');
  assert.equal(formatCoord(7, 11), 'H12');
  assert.deepEqual(parseCoord('b10'), {
    row: 1,
    col: 9,
    rowLabel: 'B',
    colNumber: 10,
    coord: 'B10'
  });
  assert.equal(parseCoord('Z99'), null);

  const coords = generateCoords(3, 4);
  assert.equal(coords.length, 12);
  assert.equal(coords[0], 'A1');
  assert.equal(coords[11], 'C4');

  const occupied = { A1: { status: 'stored' }, A2: { status: 'used' }, A3: { status: 'stored' } };
  const empty = findEmptyCoords(2, 3, occupied, 3);
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.coords, ['A2', 'B1', 'B2']);

  const insufficient = findEmptyCoords(2, 2, { A1: {}, A2: {}, B1: {} }, 2);
  assert.equal(insufficient.ok, false);
});

test('all 7 entity schema validators pass on clean fixtures', () => {
  const f = createSampleFixture();
  assert.equal(validateCohort(f.cohort).ok, true);
  assert.equal(validateCryoBox(f.box).ok, true);
  assert.equal(validateAssay(f.plate).ok, true);
  assert.equal(validateTemplate(f.template).ok, true);
  assert.equal(validateSchedule(f.schedule).ok, true);
  assert.equal(validateRecipe(f.pbs).ok, true);
  assert.equal(validateAuditLog(f.auditLog).ok, true);

  const dilRes = calculateBatchDilution({
    targetConc: 50,
    targetUnit: 'ng/µL',
    calcMode: 'fixed_stock',
    fixedStockUl: 1,
    minPipetteUl: 0.5,
    items: [{ name: 'sgRNA-1', stockConc: 500, stockUnit: 'ng/µL' }]
  });
  assert.equal(
    validateDilution({
      dilutionId: 'dil-test-01',
      title: 'sgRNA Test',
      inputMode: 'batch',
      calcMode: 'fixed_stock',
      targetConc: 50,
      targetUnit: 'ng/µL',
      fixedStockUl: 1,
      minPipetteUl: 0.5,
      items: dilRes.items
    }).ok,
    true
  );

  // Spatial freezer location parsing & CryoBox compatibility
  const ln2 = parseFreezerLocation('液氮罐 #1 · A提桶');
  assert.equal(ln2.storageZone, 'LN2');
  assert.equal(ln2.freezerName, '液氮罐 #1');
  assert.equal(ln2.shelfRack, 'A提桶');

  const neg20 = parseFreezerLocation('冰箱2 -20℃ / 上层');
  assert.equal(neg20.storageZone, '-20℃');
  assert.equal(neg20.shelfRack, '上层');

  const formatted = formatFreezerLocation({ storageZone: '4℃', freezerName: '冷柜A', shelfRack: '门架2层' });
  assert.equal(formatted, '4℃ 冷柜A · 门架2层');

  const checkedBox = validateCryoBox(f.box);
  assert.equal(checkedBox.ok, true);
  assert.equal(checkedBox.data.storageZone, '-80℃');
  assert.ok(checkedBox.data.freezerName);

  // Reagent inventory validation
  const okReag = validateReagent({
    reagentId: 'reag-ab-1',
    name: 'Anti-ERK1/2',
    category: 'primary_ab',
    targetProtein: 'ERK1/2',
    expectedKda: '42',
    hostSpecies: 'Rabbit',
    brand: 'CST',
    catalogNo: '#4370',
    dilution: '1:1000',
    storageZone: '-20℃',
    stockStatus: 'ok'
  });
  assert.equal(okReag.ok, true);
  assert.equal(okReag.data.expectedKda, 42);
  assert.equal(validateReagent({ reagentId: 'bad', name: 'X', category: 'invalid' }).ok, false);
});

test('calculateMasterMix computes +10% overage accurately', () => {
  const { plate } = createSampleFixture();
  const mix = calculateMasterMix(plate);

  assert.equal(mix.occupiedCount, 36);
  assert.equal(mix.checkedCount, 12);
  assert.equal(mix.overagePercent, 10);
  assert.equal(mix.effectiveReactions, 39.6);
  assert.equal(mix.reagents[0].totalUl, 396);
  assert.equal(mix.sumPerReactionUl, 18);
});

test('scaleRecipe scales buffer amounts and adds readable unit helpers', () => {
  const { pbs, tae } = createSampleFixture();
  const scaled = scaleRecipe(pbs, 250);

  assert.equal(scaled.factor, 0.25);
  assert.equal(scaled.components[0].scaledAmount, 20);

  const smallTae = scaleRecipe(tae, 20);
  assert.equal(smallTae.components[0].scaledAmount, 0.4);
  assert.equal(smallTae.components[0].helperNote, '≈ 400 µL');
});

test('getCageCheckStatus handles overdue, today, checked_today, 1-day upcoming, and ok checks', () => {
  const today = toLocalDateString(new Date('2026-12-15T09:00:00'));
  const yesterday = addDaysToDateString(today, -1);
  const tomorrow = addDaysToDateString(today, 1);
  const inTwoDays = addDaysToDateString(today, 2);

  assert.equal(getCageCheckStatus({ nextCheckAt: yesterday }, today).state, 'overdue');
  assert.equal(getCageCheckStatus({ nextCheckAt: today }, today).state, 'today');
  assert.equal(getCageCheckStatus({ nextCheckAt: today, lastCheckedAt: today }, today).state, 'today');
  assert.equal(getCageCheckStatus({ nextCheckAt: tomorrow }, today).state, 'upcoming');
  assert.equal(getCageCheckStatus({ nextCheckAt: tomorrow }, today).label, '明天需检查');
  assert.equal(getCageCheckStatus({ nextCheckAt: tomorrow, lastCheckedAt: today }, today).state, 'checked_today');
  assert.equal(getCageCheckStatus({ nextCheckAt: inTwoDays }, today).state, 'ok');
});

test('instantiateSopTemplate & parseSopStepsText work accurately', () => {
  const steps = parseSopStepsText('Day 0 | 细胞铺板 | 30\n+24h | 转染 | 45\n+72h | 收样 | 60');
  assert.equal(steps.length, 3);
  assert.equal(steps[0].offsetHours, 0);
  assert.equal(steps[1].offsetHours, 24);
  assert.equal(steps[2].offsetHours, 72);

  const sched = instantiateSopTemplate(
    { templateId: 'tpl-1', name: 'Test SOP', steps },
    { startDate: '2026-12-15', linkedCohortId: 'cohort-test-01', linkedCageIds: ['C1-A'] }
  );

  assert.equal(validateSchedule(sched).ok, true);
  assert.equal(sched.steps.length, 3);
  assert.equal(sched.steps[0].scheduledDate, '2026-12-15');
  assert.equal(sched.steps[1].scheduledDate, '2026-12-16');
  assert.equal(sched.steps[2].scheduledDate, '2026-12-18');
});

test('planEndpointHarvest deterministically allocates empty/reusable slots', () => {
  const { cohort, box } = createSampleFixture();
  const plan = planEndpointHarvest(box, cohort.animals, ['血清', '肝脏'], '2026-12-15');

  assert.equal(plan.ok, true);
  assert.equal(plan.entries.length, 4);
  // A1 is stored, A2 is marked 'used' (reusable) -> A2, A3, A4, A5
  assert.deepEqual(
    plan.entries.map((e) => e.coord),
    ['A2', 'A3', 'A4', 'A5']
  );
});

test('dilution unit normalization, MW calculation, and concentration conversion', () => {
  assert.equal(DILUTION_UNITS.length, 6);
  assert.equal(MOLECULE_PRESETS.length, 4);
  assert.equal(normalizeConcUnit('ng/uL'), 'ng/µL');
  assert.equal(normalizeConcUnit('ug/ml'), 'µg/mL');
  assert.equal(normalizeConcUnit('mm'), 'mM');
  assert.equal(normalizeConcUnit('uM'), 'µM');
  assert.equal(normalizeConcUnit('μM'), 'µM');

  // Mass <-> Mass
  assert.equal(convertConcentration(1.5, 'mg/mL', 'ng/µL').value, 1500);
  assert.equal(convertConcentration(200, 'µg/mL', 'ng/µL').value, 200);
  // Molar <-> Molar
  assert.equal(convertConcentration(10, 'mM', 'µM').value, 10000);
  assert.equal(convertConcentration(500, 'nM', 'µM').value, 0.5);

  // ssRNA 100 nt (~32.165 kDa): 10 uM -> ~321.65 ng/uL
  const mw = computeMolecularWeightDa({ moleculeType: 'ssRNA', lengthNt: 100 });
  assert.ok(mw > 32000 && mw < 32500);
  const cross = convertConcentration(10, 'µM', 'ng/µL', mw);
  assert.equal(cross.ok, true);
  assert.ok(Math.abs(cross.value - 321.65) < 0.1);

  // Cross family without MW returns needsMw error
  const noMw = convertConcentration(10, 'µM', 'ng/µL', null);
  assert.equal(noMw.ok, false);
  assert.equal(noMw.needsMw, true);
});

test('calculateDilutionItem handles fixed_stock, fixed_final, micro warnings, enlarged & two-step plans', () => {
  // 1. sgRNA batch in fixed_stock=1 uL mode -> 50 ng/uL
  const okRow = calculateDilutionItem(
    { name: 'sgRNA-1', stockConc: 500, stockUnit: 'ng/µL' },
    { calcMode: 'fixed_stock', fixedStockUl: 1, targetConc: 50, targetUnit: 'ng/µL', minPipetteUl: 0.5 }
  );
  assert.equal(okRow.status, 'ok');
  assert.equal(okRow.dilutionFactor, 10);
  assert.equal(okRow.stockUl, 1);
  assert.equal(okRow.diluentUl, 9);
  assert.equal(okRow.finalUl, 10);

  // 2. Diluent below minPipetteUl (58 -> 50 with 1 uL stock gives 0.16 uL diluent < 0.5 uL)
  const lowDilRow = calculateDilutionItem(
    { name: 'sgRNA-2', stockConc: 58, stockUnit: 'ng/µL' },
    { calcMode: 'fixed_stock', fixedStockUl: 1, targetConc: 50, targetUnit: 'ng/µL', minPipetteUl: 0.5 }
  );
  assert.equal(lowDilRow.status, 'micro_warning');
  assert.ok(lowDilRow.enlargedPlan);
  assert.equal(lowDilRow.enlargedPlan.stockUl, 3.25);
  assert.equal(lowDilRow.enlargedPlan.diluentUl, 0.52);
  assert.equal(lowDilRow.enlargedPlan.finalUl, 3.77);
  assert.equal(lowDilRow.enlargedPlan.achievedConc, 50);

  // 3. Stock < target -> insufficient
  const lowStock = calculateDilutionItem(
    { name: 'sgRNA-3', stockConc: 30, stockUnit: 'ng/µL' },
    { calcMode: 'fixed_stock', fixedStockUl: 1, targetConc: 50, targetUnit: 'ng/µL', minPipetteUl: 0.5 }
  );
  assert.equal(lowStock.status, 'insufficient');
  assert.equal(lowStock.stockUl, 0);

  // 4. fixed_final=20 uL with 5000 ng/uL -> 50 ng/uL gives 0.2 uL stock < 0.5 uL -> enlarged & two-step serial dilution
  const serialRow = calculateDilutionItem(
    { name: 'HighConc-sgRNA', stockConc: 5000, stockUnit: 'ng/µL' },
    { calcMode: 'fixed_final', fixedFinalUl: 20, targetConc: 50, targetUnit: 'ng/µL', minPipetteUl: 0.5 }
  );
  assert.equal(serialRow.status, 'micro_warning');
  assert.equal(serialRow.stockUl, 0.2);
  assert.equal(serialRow.diluentUl, 19.8);
  assert.ok(serialRow.enlargedPlan);
  assert.equal(serialRow.enlargedPlan.stockUl, 0.5);
  assert.equal(serialRow.enlargedPlan.finalUl, 50);
  assert.ok(serialRow.twoStepPlan);
  assert.ok(serialRow.twoStepPlan.step1.stockUl >= 0.5);
  assert.ok(serialRow.twoStepPlan.step2.intermediateUl >= 0.5);
  assert.equal(serialRow.twoStepPlan.step2.finalUl, 20);
  const netFactor = serialRow.twoStepPlan.step1Factor * serialRow.twoStepPlan.step2Factor;
  assert.ok(Math.abs(netFactor - 100) < 0.01);
});

test('parseDilutionPasteText and formatDilutionCsv parse spreadsheets and emit UTF-8 BOM CSV', () => {
  const pasted = parseDilutionPasteText('Name\tConc\nsgRNA-1\t500\nsgRNA-2, 58, ng/uL\n0.5 mg/mL', 'ng/µL');
  assert.equal(pasted.length, 3);
  assert.deepEqual(pasted[0], { name: 'sgRNA-1', stockConc: 500, stockUnit: 'ng/µL' });
  assert.deepEqual(pasted[1], { name: 'sgRNA-2', stockConc: 58, stockUnit: 'ng/µL' });
  assert.deepEqual(pasted[2], { name: 'Sample-3', stockConc: 0.5, stockUnit: 'mg/mL' });

  const batch = calculateBatchDilution({
    targetConc: 50,
    targetUnit: 'ng/µL',
    calcMode: 'fixed_stock',
    fixedStockUl: 1,
    minPipetteUl: 0.5,
    items: pasted
  });
  assert.equal(batch.summary.totalCount, 3);
  assert.equal(batch.summary.okCount, 2);
  assert.equal(batch.summary.warningCount, 1);
  assert.equal(batch.summary.totalStockUl, 3.0);

  const csv = formatDilutionCsv({
    targetConc: 50,
    targetUnit: 'ng/µL',
    diluentName: 'Nuclease-free Water',
    items: batch.items
  });
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /sgRNA-1/);
  assert.match(csv, /sgRNA-2/);
});

test('qPCR parser, strict tech->bio ΔΔCt engine, Welch t-test, SVG chart, and Prism CSV', () => {
  const bioRadRaw = [
    'CFX Manager Export',
    'Run Date: 2026-12-20',
    '',
    'Well\tSample Name\tTarget Name\tCq',
    'A1\tCtrl-1\tGapdh\t18.0',
    'A2\tCtrl-1\tGapdh\t18.2',
    'A3\tCtrl-1\tIl6\t25.0',
    'A4\tCtrl-1\tIl6\t25.1',
    'A5\tCtrl-2\tGapdh\t18.1',
    'A6\tCtrl-2\tGapdh\t18.1',
    'A7\tCtrl-2\tIl6\t25.2',
    'A8\tCtrl-2\tIl6\t25.2',
    'B1\tKO-1\tGapdh\t18.0',
    'B2\tKO-1\tGapdh\t18.0',
    'B3\tKO-1\tIl6\t23.0',
    'B4\tKO-1\tIl6\t23.1',
    'B5\tKO-1\tIl6\t26.5', // high-SD outlier
    'B6\tKO-2\tGapdh\t18.1',
    'B7\tKO-2\tIl6\t23.1',
    'B8\tKO-2\tIl6\tUndetermined'
  ].join('\n');

  const parsed = parseQpcrTableText(bioRadRaw);
  assert.equal(parsed.skippedLines, 3);
  assert.equal(parsed.rows.length, 16);
  assert.equal(parsed.rows.find((r) => r.well === 'B8')?.undetermined, true);

  // Verify 3-column headerless Excel paste works
  const excel3 = parseQpcrTableText('Ctrl-1\tGapdh\t18.2\nKO-1\tGapdh\t18.0');
  assert.equal(excel3.rows.length, 2);
  assert.equal(excel3.rows[0].sampleName, 'Ctrl-1');

  const wells = {};
  for (const r of parsed.rows) {
    wells[r.well] = { coord: r.well, gene: r.gene, sampleName: r.sampleName, ct: r.ct, undetermined: r.undetermined, checked: false };
  }
  const plateRes = validateAssay({
    assayId: 'qpcr-1',
    name: 'Il6 qPCR',
    type: 'plate_96',
    rows: 8,
    cols: 12,
    groups: [],
    wells,
    qpcr: { refGenes: ['Gapdh'], controlGroup: 'Ctrl', sdThreshold: 0.5 },
    masterMix: { reactionVolumeUl: 20, overagePercent: 10, reagents: [] }
  });
  assert.equal(plateRes.ok, true);

  const beforeExclude = computeQpcrDdct(plateRes.data);
  assert.ok(beforeExclude.flaggedCount >= 2); // B5 high SD + B8 undetermined

  // Exclude outlier B5 and recompute
  plateRes.data.wells.B5.excluded = true;
  const res = computeQpcrDdct(plateRes.data);
  const il6 = res.targets.find((t) => t.gene === 'Il6');
  assert.ok(il6);
  assert.equal(il6.isNormalized, true);
  const ctrlG = il6.groups.find((g) => g.group === 'Ctrl');
  const koG = il6.groups.find((g) => g.group === 'KO');
  assert.equal(ctrlG.n, 2);
  assert.equal(koG.n, 2);
  assert.ok(Math.abs(ctrlG.mean - 1.0) < 0.05);
  assert.ok(koG.mean > 3.5 && koG.mean < 4.5); // ~2^2 = 4x upregulation
  assert.ok(koG.welch && koG.welch.p < 0.05);

  const directT = computeWelchTTest([1, 1.05, 0.95], [4.0, 4.1, 3.9]);
  assert.equal(directT.stars, '***');

  const svg = renderQpcrChartSvg(res, { gene: 'Il6' });
  assert.match(svg, /<svg/);
  assert.match(svg, /Ctrl = 1\.0/);
  assert.match(svg, /探索性 Welch t 检验/);

  const csv = formatQpcrCsv(res, 'Il6 qPCR');
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /\[Well Details\]/);
  assert.match(csv, /\[Sample ΔΔCt\]/);
  assert.match(csv, /\[Group Summary\]/);
});

test('breeding milestones, weaning planner, Mendelian stats, weight curve, and zero-script ELN reports', () => {
  const bCheck = validateBreeding({
    breedingId: 'breed-1',
    name: 'HetxHet-01',
    strain: 'C57BL/6J',
    fatherEarTag: 'M1',
    fatherGenotype: 'Het',
    motherEarTag: 'F1',
    motherGenotype: 'Het',
    tailSnipDays: 14,
    weanDays: 21,
    litters: [{ litterId: 'lit-1', dob: '2026-12-01', bornCount: 4, aliveCount: 4 }]
  });
  assert.equal(bCheck.ok, true);
  const ms = computeLitterMilestones(bCheck.data.litters[0], bCheck.data, '2026-12-15');
  assert.equal(ms.ageDays, 14);
  assert.equal(ms.tailSnipDate, '2026-12-15');
  assert.equal(ms.weanDate, '2026-12-22');
  assert.equal(ms.tailState, 'today');

  const cohort = {
    cohortId: 'coh-1',
    name: 'F2 Cohort',
    strain: 'C57BL/6J',
    modelingMethod: 'Breeding',
    cages: [],
    animals: []
  };
  const plan = planLitterWeaning({
    breeding: bCheck.data,
    litter: bCheck.data.litters[0],
    targetCohort: cohort,
    maleCount: 2,
    femaleCount: 2,
    today: '2026-12-22'
  });
  assert.equal(plan.newCages.length, 2);
  assert.equal(plan.newAnimals.length, 4);
  plan.newAnimals[0].genotype = 'WT';
  plan.newAnimals[0].weights = [{ date: '2026-12-22', grams: 10.2 }, { date: '2026-12-29', grams: 14.5 }];
  plan.newAnimals[1].genotype = 'Het';
  plan.newAnimals[1].weights = [{ date: '2026-12-22', grams: 10.0 }, { date: '2026-12-29', grams: 14.1 }];
  plan.newAnimals[2].genotype = 'Het';
  plan.newAnimals[3].genotype = 'KO';

  const cohCheck = validateCohort({ ...cohort, cages: plan.newCages, animals: plan.newAnimals });
  assert.equal(cohCheck.ok, true);
  bCheck.data.litters[0].weanedAnimalIds = plan.newAnimals.map((a) => a.animalId);
  const stats = computeLitterGenotypeStats(bCheck.data.litters[0], [cohCheck.data]);
  assert.equal(stats.total, 4);
  assert.equal(stats.counts.Het, 2);

  const wSeries = computeWeightSeries(cohCheck.data, { groupBy: 'genotype' });
  assert.equal(wSeries.dates.length, 2);
  const wSvg = renderWeightChartSvg(wSeries, { title: 'F2 体重' });
  assert.match(wSvg, /<path /);
  const wCsv = formatWeightCsv(wSeries, 'F2 Cohort');
  assert.ok(wCsv.startsWith('\uFEFF'));
  assert.match(wCsv, /\[Individual Weights\]/);

  const pCheck = validateProject({
    projectId: 'proj-1',
    name: 'TargetA Project',
    status: 'active',
    entries: [
      {
        entryId: 'eln-1',
        date: '2026-12-22',
        title: 'F2 Weaning',
        purpose: 'Establish cohort',
        results: '1 WT, 2 Het, 1 KO',
        tags: ['breeding'],
        linkedCohortIds: ['coh-1'],
        linkedBreedingIds: ['breed-1']
      }
    ]
  });
  assert.equal(pCheck.ok, true);

  const rptData = collectElnReportData({
    state: { cohorts: [cohCheck.data], breedings: [bCheck.data], projects: [pCheck.data], assays: [], schedules: [] },
    scope: 'project',
    projectId: 'proj-1'
  });
  const html = renderElnReportHtml(rptData);
  assert.match(html, /<svg/);
  assert.doesNotMatch(html, /<script/i);
  const md = renderElnReportMarkdown(rptData);
  assert.match(md, /# TargetA Project/);
  assert.match(md, /Het: 2 \(50%\)/);
});

test('shared utils and scatter-bar SVG renderer (symmetric, asymmetric, negative)', () => {
  assert.equal(clamp(15, 0, 10), 10);
  assert.equal(clamp(-3, 0, 10), 0);
  assert.equal(roundNum(1.23456, 3), 1.235);
  assert.equal(calcMean([2, 4, 6]), 4);
  assert.ok(Math.abs(calcSampleSd([2, 4, 6]) - 2) < 1e-9);
  assert.equal(escXml('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
  assert.equal(csvCell('a, "b"'), '"a, ""b"""');
  const orig = { nested: { v: 1 } };
  const copied = deepClone(orig);
  copied.nested.v = 2;
  assert.equal(orig.nested.v, 1);
  assert.equal(inferGroupName('Ctrl-1'), 'Ctrl');
  assert.equal(inferGroupName('WT(2)'), 'WT');
  assert.equal(inferGroupName('KO #3'), 'KO');

  const symSvg = renderScatterBarChartSvg({
    title: 'Sym Test',
    groups: [{ group: 'Ctrl', n: 2, value: 1.0, errLow: 0.8, errHigh: 1.2, values: [0.9, 1.1] }]
  });
  assert.match(symSvg, /Sym Test/);
  assert.match(symSvg, /<circle /);

  const asymSvg = renderScatterBarChartSvg({
    title: 'Asym Neg Test',
    allowNegative: true,
    refLine: { value: 0, label: 'Zero' },
    groups: [
      { group: 'Up', n: 2, value: 1.5, errLow: 1.2, errHigh: 1.8, values: [1.3, 1.7], badgeText: '*' },
      { group: 'Down', n: 2, value: -1.8, errLow: -2.1, errHigh: -1.5, values: [-2.0, -1.6], badgeText: '**' }
    ]
  });
  assert.match(asymSvg, /Zero/);
  assert.match(asymSvg, /#B85D43/); // negative bar fill
  assert.match(asymSvg, /\*\*/);
});

test('MIQE 2.0 qPCR: efficiencyFromSlope, Pfaffl vs Livak, log2 Welch + Holm, NTC QC, strict multi-ref, dual-scale SVG, CSV, and reagent efficiency', () => {
  // 1. Standard-curve slope -> E%
  const e100 = efficiencyFromSlope(-3.321928);
  assert.equal(e100.efficiencyPct, 100);
  assert.equal(e100.valid, true);
  assert.equal(e100.idealRange, true);

  const e90 = efficiencyFromSlope(-3.58);
  assert.ok(e90.efficiencyPct >= 90 && e90.efficiencyPct <= 90.5);
  assert.equal(e90.idealRange, true);

  const eInvalid = efficiencyFromSlope(-2.0);
  assert.equal(eInvalid.valid, false);
  assert.equal(efficiencyFromSlope(3.3), null);

  // 2. NTC name detection
  assert.equal(isNtcSampleName('NTC'), true);
  assert.equal(isNtcSampleName('Blank-1'), true);
  assert.equal(isNtcSampleName('H2O'), true);
  assert.equal(isNtcSampleName('阴性对照'), true);
  assert.equal(isNtcSampleName('Ctrl-1'), false);
  assert.equal(isNtcSampleName('WT-2'), false);

  // 3. Direct Holm-Bonferroni step-down check
  const holm = applyHolmBonferroni([
    { key: 'b', pRaw: 0.04 },
    { key: 'a', pRaw: 0.01 }
  ]);
  assert.equal(holm.get('a').pAdj, 0.02);
  assert.equal(holm.get('b').pAdj, 0.04);
  assert.equal(holm.get('a').adjusted, true);

  // 4. Reagent primerEfficiency validation
  const okReagent = validateReagent({
    reagentId: 'r-p1',
    name: 'Il6-F',
    category: 'primer_sgrna',
    primerEfficiency: 98.54
  });
  assert.equal(okReagent.ok, true);
  assert.equal(okReagent.data.primerEfficiency, 98.5);
  const blankReagent = validateReagent({
    reagentId: 'r-p2',
    name: 'Actb-F',
    category: 'primer_sgrna'
  });
  assert.equal(blankReagent.ok, true);
  assert.equal(blankReagent.data.primerEfficiency, null);
  assert.equal(validateReagent({ reagentId: 'r-p3', name: 'Bad', category: 'primer_sgrna', primerEfficiency: 40 }).ok, false);
  assert.equal(validateReagent({ reagentId: 'r-p4', name: 'Bad', category: 'primer_sgrna', primerEfficiency: 150 }).ok, false);

  // 5. 3-group + NTC + downregulated group plate
  const mkWell = (coord, sampleName, gene, ct, undetermined = false) => ({
    coord, sampleName, gene, ct, undetermined, excluded: false, checked: false
  });
  const basePlate = {
    assayId: 'qpcr-miqe-1',
    name: 'MIQE Plate',
    type: 'plate_96',
    rows: 8,
    cols: 12,
    groups: [],
    masterMix: { reactionVolumeUl: 20, overagePercent: 10, reagents: [] },
    qpcr: { refGenes: ['Gapdh'], controlGroup: 'Ctrl', sdThreshold: 0.5 },
    wells: {
      A1: mkWell('A1', 'Ctrl-1', 'Gapdh', 18.0),
      A2: mkWell('A2', 'Ctrl-1', 'Il6', 24.0),
      A3: mkWell('A3', 'Ctrl-2', 'Gapdh', 18.0),
      A4: mkWell('A4', 'Ctrl-2', 'Il6', 24.2),
      A5: mkWell('A5', 'Ctrl-3', 'Gapdh', 18.1),
      A6: mkWell('A6', 'Ctrl-3', 'Il6', 24.1),
      B1: mkWell('B1', 'DrugA-1', 'Gapdh', 18.0),
      B2: mkWell('B2', 'DrugA-1', 'Il6', 22.0),
      B3: mkWell('B3', 'DrugA-2', 'Gapdh', 18.1),
      B4: mkWell('B4', 'DrugA-2', 'Il6', 22.2),
      B5: mkWell('B5', 'DrugA-3', 'Gapdh', 18.0),
      B6: mkWell('B6', 'DrugA-3', 'Il6', 22.1),
      C1: mkWell('C1', 'DrugB-1', 'Gapdh', 18.0),
      C2: mkWell('C2', 'DrugB-1', 'Il6', 26.0),
      C3: mkWell('C3', 'DrugB-2', 'Gapdh', 18.0),
      C4: mkWell('C4', 'DrugB-2', 'Il6', 25.9),
      C5: mkWell('C5', 'DrugB-3', 'Gapdh', 18.1),
      C6: mkWell('C6', 'DrugB-3', 'Il6', 26.1),
      D1: mkWell('D1', 'NTC', 'Il6', null, true)
    }
  };

  // Livak identity at E=100% + NTC pass
  const livakRes = computeQpcrDdct(validateAssay(basePlate).data);
  assert.equal(livakRes.usesEfficiencyCorrection, false);
  assert.equal(livakRes.ntcSummary.status, 'pass');
  assert.ok(!livakRes.allGroups.includes('NTC'));
  const il6Livak = livakRes.targets.find((t) => t.gene === 'Il6');
  assert.equal(il6Livak.multipleComparisonAdjusted, true);
  assert.equal(il6Livak.groups.find((g) => g.group === 'Ctrl').geoMean, 1);
  const drugA = il6Livak.groups.find((g) => g.group === 'DrugA');
  const drugB = il6Livak.groups.find((g) => g.group === 'DrugB');
  assert.ok(drugA.geoMean > 3.7 && drugA.geoMean < 4.2);
  assert.ok(drugB.geoMean > 0.22 && drugB.geoMean < 0.30);
  assert.equal(drugA.welch.scale, 'log2');
  assert.equal(drugA.welch.adjusted, true);
  assert.ok(drugA.welch.pAdj >= drugA.welch.pRaw);
  assert.ok(drugB.log2Mean < -1.5);

  // NTC warn & fail
  const warnPlate = structuredClone(basePlate);
  warnPlate.wells.D1 = mkWell('D1', 'NTC', 'Il6', 37.5, false); // >= 35 and 37.5-26.1 = 11.4 >= 5
  assert.equal(computeQpcrDdct(validateAssay(warnPlate).data).ntcSummary.status, 'warn');

  const failPlate = structuredClone(basePlate);
  failPlate.wells.D1 = mkWell('D1', 'NTC', 'Il6', 31.0, false); // < 35 and deltaCt 4.9 < 5
  assert.equal(computeQpcrDdct(validateAssay(failPlate).data).ntcSummary.status, 'fail');

  // Pfaffl efficiency shift at Il6 E=90%
  const pfafflPlate = structuredClone(basePlate);
  pfafflPlate.qpcr.geneEfficiencies = { Il6: 90 };
  const pfafflRes = computeQpcrDdct(validateAssay(pfafflPlate).data);
  assert.equal(pfafflRes.usesEfficiencyCorrection, true);
  const pfafflA = pfafflRes.targets.find((t) => t.gene === 'Il6').groups.find((g) => g.group === 'DrugA');
  assert.ok(Math.abs(pfafflA.geoMean - 1.9 ** 2) < 0.25); // ~3.61 vs 4.00 at 100%

  // Strict multi-ref completeness guard
  const multiRefPlate = structuredClone(basePlate);
  multiRefPlate.qpcr.refGenes = ['Gapdh', 'Actb'];
  multiRefPlate.wells.A7 = mkWell('A7', 'Ctrl-1', 'Actb', 19.0);
  multiRefPlate.wells.A8 = mkWell('A8', 'Ctrl-2', 'Actb', 19.0);
  multiRefPlate.wells.A9 = mkWell('A9', 'Ctrl-3', 'Actb', 19.1);
  multiRefPlate.wells.B7 = mkWell('B7', 'DrugA-1', 'Actb', 19.0);
  multiRefPlate.wells.B8 = mkWell('B8', 'DrugA-2', 'Actb', 19.1);
  multiRefPlate.wells.C7 = mkWell('C7', 'DrugB-1', 'Actb', 19.0);
  multiRefPlate.wells.C8 = mkWell('C8', 'DrugB-2', 'Actb', 19.1);
  multiRefPlate.wells.C9 = mkWell('C9', 'DrugB-3', 'Actb', 19.0);
  // DrugA-3 intentionally missing Actb!
  const strictRes = computeQpcrDdct(validateAssay(multiRefPlate).data);
  assert.equal(strictRes.incompleteRefSamples.length, 1);
  assert.equal(strictRes.incompleteRefSamples[0].sampleName, 'DrugA-3');
  assert.ok(!strictRes.targets.find((t) => t.gene === 'Il6').sampleRows.some((r) => r.sampleName === 'DrugA-3'));

  multiRefPlate.qpcr.strictRefComplete = false;
  const lenientRes = computeQpcrDdct(validateAssay(multiRefPlate).data);
  const da3 = lenientRes.targets.find((t) => t.gene === 'Il6').sampleRows.find((r) => r.sampleName === 'DrugA-3');
  assert.ok(da3);
  assert.equal(da3.partialRef, true);

  // Dual-scale SVG & MIQE 2.0 CSV
  const fcSvg = renderQpcrChartSvg(livakRes, { gene: 'Il6', scale: 'fc' });
  assert.match(fcSvg, /Ctrl = 1\.0/);
  assert.match(fcSvg, /几何均值/);
  assert.match(fcSvg, /探索性 Welch t 检验/);
  assert.match(fcSvg, /Holm-Bonferroni/);

  const log2Svg = renderQpcrChartSvg(livakRes, { gene: 'Il6', scale: 'log2' });
  assert.match(log2Svg, /log2\(FC\)/);
  assert.match(log2Svg, /Ctrl = 0\.0/);
  assert.match(log2Svg, /#B85D43/); // DrugB downregulated negative bar

  const csv = formatQpcrCsv(livakRes, 'MIQE Plate');
  assert.match(csv, /\[MIQE 2\.0 Summary\]/);
  assert.match(csv, /GeoMean_FC/);
  assert.match(csv, /Log2_Mean/);
  assert.match(csv, /Welch_p_Adj_Holm/);
  assert.match(csv, /Is_NTC/);
});

test('calendar helpers compute month/week grids and aggregate steps, cage checks, and breeding milestones', () => {
  assert.equal(shiftMonthDate('2026-01-31', 1), '2026-02-28');
  assert.equal(shiftMonthDate('2026-03-15', -1), '2026-02-15');
  assert.equal(getWeekStartDate('2026-12-27'), '2026-12-21'); // Sunday -> previous Monday
  assert.equal(getWeekStartDate('2026-12-21'), '2026-12-21'); // Monday -> same Monday

  const monthDays = buildMonthCalendarDays('2026-12-15');
  assert.ok(monthDays.length === 35 || monthDays.length === 42);
  assert.equal(monthDays[0].weekday, '周一');
  assert.equal(monthDays[monthDays.length - 1].weekday, '周日');
  assert.ok(monthDays.some((d) => d.date === '2026-12-25' && d.inCurrentMonth));

  const weekDays = buildWeekCalendarDays('2026-12-24');
  assert.equal(weekDays.length, 7);
  assert.equal(weekDays[0].date, '2026-12-21');
  assert.equal(weekDays[6].date, '2026-12-27');

  const events = collectCalendarEvents({
    today: '2026-12-24',
    schedules: [
      {
        scheduleId: 's1',
        title: 'PCR 实验',
        startDate: '2026-12-24',
        steps: [
          {
            stepId: 'st1',
            title: '配体系',
            scheduledDate: '2026-12-24',
            scheduledTime: '10:00',
            durationMinutes: 20,
            status: 'pending'
          }
        ]
      }
    ],
    cohorts: [
      {
        cohortId: 'c1',
        name: '批次 A',
        strain: 'C57BL/6J',
        modelingMethod: 'WT',
        cages: [{ cageId: 'C1-1', label: 'C1-1', nextCheckAt: '2026-12-24', checkPurpose: '巡检', checkIntervalDays: 3 }],
        animals: [{ animalId: 'M-1', cageId: 'C1-1', earTag: '1', status: 'alive' }]
      }
    ],
    breedings: [
      {
        breedingId: 'b1',
        name: 'Pair-1',
        tailSnipDays: 14,
        weanDays: 21,
        litters: [{ litterId: 'l1', dob: '2026-12-10', aliveCount: 5, weaned: false }]
      }
    ]
  });

  const dec24 = events['2026-12-24'] || [];
  assert.equal(dec24.length, 3); // step + cage_check + P14 tail snip
  assert.ok(dec24.some((e) => e.kind === 'step' && e.title === '配体系'));
  assert.ok(dec24.some((e) => e.kind === 'cage_check' && e.cageId === 'C1-1'));
  assert.ok(dec24.some((e) => e.kind === 'breeding_milestone' && e.milestoneType === 'tail_snip'));
  const dec31 = events['2026-12-31'] || [];
  assert.ok(dec31.some((e) => e.kind === 'breeding_milestone' && e.milestoneType === 'wean'));
});

test('dilution mM -> uM recommends two-step when stock volume < minPipetteUl and dna_gel allows unset marker', () => {
  const res = calculateDilutionItem(
    { name: 'Drug', stockConc: 10, stockUnit: 'mM' },
    { calcMode: 'fixed_final', fixedFinalUl: 20, targetConc: 50, targetUnit: 'µM', minPipetteUl: 1 }
  );
  assert.equal(res.dilutionFactor, 200);
  assert.equal(res.recommendedPlan, 'two_step');
  assert.ok(res.twoStepPlan);
  assert.equal(res.twoStepPlan.step2.finalUl, 20);
  assert.ok(res.twoStepPlan.step1.stockUl >= 1);
  assert.ok(res.twoStepPlan.step2.intermediateUl >= 1);

  const easy = calculateDilutionItem(
    { name: 'Easy', stockConc: 100, stockUnit: 'ng/µL' },
    { calcMode: 'fixed_final', fixedFinalUl: 20, targetConc: 20, targetUnit: 'ng/µL', minPipetteUl: 1 }
  );
  assert.equal(easy.recommendedPlan, 'one_step');
  assert.ok(easy.twoStepPlan, 'dilutionFactor >= 4 should still expose twoStepPlan for comparison');

  const gel = validateAssay({
    assayId: 'gel-unset-1',
    type: 'dna_gel',
    name: '无预设 Marker 胶',
    gelPercent: 1.5,
    ladderSpec: '',
    ladderBands: [],
    lanes: [
      { laneNumber: 1, label: 'Sample-1', isLadder: false },
      { laneNumber: 2, label: 'DL2000', isLadder: true, markerProfileId: 'profile-standard-dl2000' }
    ]
  });
  assert.equal(gel.ok, true, gel.errors?.join('; '));
  assert.equal(gel.data.ladderSpec, '未指定 Marker');
  assert.equal(gel.data.lanes[1].markerProfileId, 'profile-standard-dl2000');
});

test('buildQpcrAutoLayout and calculatePerGeneMasterMix generate gene-grouped plates and reagent volumes', () => {
  const layout = buildQpcrAutoLayout({
    rows: 8,
    cols: 12,
    samples: [
      { name: 'Ctrl-1', group: 'Control' },
      { name: 'Treat-1', group: 'Treatment' }
    ],
    refGenes: ['Gapdh'],
    targetGenes: ['Il6'],
    techReps: 3,
    includeNtc: true,
    layoutMode: 'by_gene_row'
  });
  assert.equal(layout.ok, true, layout.errors?.join('; '));
  assert.equal(layout.summary.totalWells, 18); // 2 genes * (2 samples + NTC) * 3 reps
  assert.equal(layout.groups.length, 2);
  assert.equal(layout.wells.A1.gene, 'Gapdh');
  assert.equal(layout.wells.B1.gene, 'Il6');
  assert.equal(layout.qpcrPatch.controlGroup, 'Control');
  assert.equal(layout.wells.A7.sampleName, 'NTC');

  const overflow = buildQpcrAutoLayout({
    rows: 2,
    cols: 2,
    samples: [{ name: 'S1' }, { name: 'S2' }],
    refGenes: ['Gapdh'],
    targetGenes: [],
    techReps: 3,
    includeNtc: false
  });
  assert.equal(overflow.ok, false);

  const plate = {
    groups: layout.groups,
    wells: layout.wells,
    masterMix: {
      reactionVolumeUl: 20,
      overagePercent: 10,
      reagents: [{ name: 'SYBR Mix', perReactionUl: 10 }]
    }
  };
  const geneMix = calculatePerGeneMasterMix(plate);
  assert.equal(geneMix.geneCount, 2);
  assert.equal(geneMix.totalWells, 18);
  assert.equal(geneMix.items[0].wellCount, 9);
  assert.equal(geneMix.items[0].reagents[0].totalUl, 99);
  assert.equal(layout.qpcrPatch.targets.length, 2);
  assert.equal(layout.qpcrPatch.targets[0].isRef, true);
  assert.equal(layout.qpcrPatch.samples.length, 2);
  assert.equal(layout.wells.A7.task, 'N');
  assert.equal(layout.wells.A1.task, 'U');
});

test('QuantStudio 3/5 Q3 helpers handle selection geometry, auto-hydration, batch assign, Task N/S, and schema roundtrip', () => {
  // Selection geometry
  assert.deepEqual(getCoordsInRect('B3', 'A2', 8, 12), ['A2', 'A3', 'B2', 'B3']);
  assert.equal(getRowCoords(0, 12).length, 12);
  assert.equal(getRowCoords(0, 12)[11], 'A12');
  assert.equal(getColCoords(2, 8).length, 8);
  assert.equal(getColCoords(2, 8)[7], 'H3');
  assert.equal(getAllPlateCoords(8, 12).length, 96);

  // Legacy plate auto-hydration via deriveQpcrDefinitions
  const legacyPlate = {
    assayId: 'q3-legacy',
    name: 'Q3 Legacy',
    type: 'plate_96',
    rows: 8,
    cols: 12,
    groups: [{ groupId: 'g1', name: 'Gapdh', color: '#1E5A94' }],
    masterMix: { reactionVolumeUl: 20, overagePercent: 10, reagents: [] },
    qpcr: { refGenes: ['Gapdh'], sampleGroups: { 'WT-1': 'WT' } },
    wells: {
      A1: { coord: 'A1', gene: 'Gapdh', sampleName: 'WT-1', checked: false },
      A2: { coord: 'A2', gene: 'Gapdh', sampleName: 'NTC', checked: false }
    }
  };
  const derived = deriveQpcrDefinitions(legacyPlate);
  assert.equal(derived.targets.length, 1);
  assert.equal(derived.targets[0].isRef, true);
  assert.equal(derived.samples.length, 1); // NTC excluded from sample list
  assert.equal(derived.samples[0].group, 'WT');

  // Batch assign Target, Sample, Task N/S + Quantity, and clear
  let plate = {
    assayId: 'q3-test',
    name: 'Q3 Plate',
    type: 'plate_96',
    rows: 8,
    cols: 12,
    groups: [],
    masterMix: { reactionVolumeUl: 20, overagePercent: 10, reagents: [] },
    qpcr: {
      showProbeCols: true,
      targets: [
        { targetId: 't-ref', name: 'Gapdh', color: '#1E5A94', isRef: true, reporter: 'FAM', quencher: 'NFQ-MGB', comments: '' },
        { targetId: 't-goi', name: 'Il6', color: '#386650', isRef: false, reporter: 'SYBR', quencher: 'None', comments: '' }
      ],
      samples: [
        { sampleId: 's-1', name: 'Ctrl-1', color: '#4A6E8A', group: 'Ctrl', comments: '' },
        { sampleId: 's-2', name: 'KO-1', color: '#5D7B6F', group: 'KO', comments: '' }
      ]
    },
    wells: {}
  };
  plate = applyQpcrBatchAssignment(plate, ['A1', 'A2', 'A3'], { kind: 'assign-target', targetId: 't-ref', assign: true });
  plate = applyQpcrBatchAssignment(plate, ['A1', 'A2'], { kind: 'assign-sample', sampleId: 's-1', assign: true });
  plate = applyQpcrBatchAssignment(plate, ['A3'], { kind: 'set-task', task: 'N' });
  plate = applyQpcrBatchAssignment(plate, ['B1'], { kind: 'assign-target', targetId: 't-goi', assign: true });
  plate = applyQpcrBatchAssignment(plate, ['B1'], { kind: 'set-task', task: 'S', quantity: 1000 });
  plate = applyQpcrBatchAssignment(plate, ['C1'], { kind: 'assign-target', targetId: 't-goi', assign: true });
  plate = applyQpcrBatchAssignment(plate, ['C1'], { kind: 'assign-target', targetId: 't-goi', assign: false });

  assert.equal(plate.wells.A1.gene, 'Gapdh');
  assert.equal(plate.wells.A1.reporter, 'FAM');
  assert.equal(plate.wells.A1.sampleName, 'Ctrl-1');
  assert.equal(plate.wells.A1.sampleGroup, 'Ctrl');
  assert.equal(plate.wells.A3.task, 'N');
  assert.equal(plate.wells.A3.sampleName, 'NTC');
  assert.equal(plate.wells.B1.task, 'S');
  assert.equal(plate.wells.B1.quantity, 1000);
  assert.equal(plate.wells.C1, undefined, 'unassigning sole field should remove empty well');

  // validateAssay roundtrip preserves Q3 fields
  const validated = validateAssay(plate);
  assert.equal(validated.ok, true, validated.errors?.join('; '));
  assert.equal(validated.data.qpcr.showProbeCols, true);
  assert.equal(validated.data.qpcr.targets.length, 2);
  assert.equal(validated.data.qpcr.samples.length, 2);
  assert.equal(validated.data.wells.A3.task, 'N');
  assert.equal(validated.data.wells.B1.task, 'S');
  assert.equal(validated.data.wells.B1.quantity, 1000);
  assert.equal(validated.data.wells.A1.reporter, 'FAM');

  // computeQpcrDdct isolates Task N (even with arbitrary sample name!) and excludes Task S from bio stats
  const ddctPlate = structuredClone(validated.data);
  ddctPlate.wells.A1.ct = 18.0;
  ddctPlate.wells.A2.ct = 18.1;
  ddctPlate.wells.A3.sampleName = 'WaterBlank';
  ddctPlate.wells.A3.ct = 30.0; // Task N must trigger NTC fail even without "NTC" name!
  ddctPlate.wells.B1.ct = 22.0; // Task S must NOT appear in bio samples or targets
  const res = computeQpcrDdct(ddctPlate);
  assert.equal(res.ntcSummary.totalNtcWells, 1);
  assert.equal(res.ntcSummary.status, 'fail');
  assert.ok(!res.allSamples.includes('WaterBlank'));
  assert.ok(!res.allSamples.includes('Standard'));
  const b1Row = res.wellRows.find((r) => r.coord === 'B1');
  assert.equal(b1Row.task, 'S');
  assert.equal(b1Row.quantity, 1000);
  assert.equal(b1Row.isStandard, true);
  assert.equal(res.targets.find((t) => t.gene === 'Il6'), undefined);

  // Clear wells
  const cleared = applyQpcrBatchAssignment(validated.data, ['A1', 'A2', 'A3', 'B1'], { kind: 'clear-wells' });
  assert.equal(Object.keys(cleared.wells).length, 0);
});

test('dilution exact precision, pipette ranges, flexible two-step, and per-row V1 override', () => {
  // 1. formatVolumeUl keeps 2 decimals when needed without noisy trailing zeros
  assert.equal(formatVolumeUl(3), '3');
  assert.equal(formatVolumeUl(6.9), '6.9');
  assert.equal(formatVolumeUl(6.99), '6.99');
  assert.equal(formatVolumeUl(0.91), '0.91');
  assert.equal(formatVolumeUl(0.055), '0.055');
  assert.equal(formatVolumeUl(0), '0');

  // 2. suggestPipetteRange across full lab pipette set + minPipetteUl=1 floor
  assert.equal(suggestPipetteRange(0.15, 0.2).id, 'UNDER');
  assert.equal(suggestPipetteRange(0.2, 0.2).id, 'P2');
  assert.equal(suggestPipetteRange(0.91, 0.2).id, 'P2');
  assert.equal(suggestPipetteRange(2, 0.2).id, 'P2');
  assert.equal(suggestPipetteRange(6.9, 0.2).id, 'P10');
  assert.equal(suggestPipetteRange(10, 0.2).id, 'P10');
  assert.equal(suggestPipetteRange(15, 0.2).id, 'P20');
  assert.equal(suggestPipetteRange(100, 0.2).id, 'P200');
  assert.equal(suggestPipetteRange(500, 0.2).id, 'P1000');
  assert.equal(suggestPipetteRange(1200, 0.2).id, 'MULTI');
  assert.equal(suggestPipetteRange(0.91, 1).id, 'UNDER');
  assert.equal(suggestPipetteRange(1, 1).id, 'P10');

  // 3. 330 -> 100 with fixed_stock = 3 uL gives exact 6.9 / 9.9 and P10 tags
  const r330 = calculateDilutionItem(
    { name: 'sgRNA-330', stockConc: 330, stockUnit: 'ng/µL' },
    { calcMode: 'fixed_stock', fixedStockUl: 3, targetConc: 100, targetUnit: 'ng/µL', minPipetteUl: 0.2 }
  );
  assert.equal(r330.status, 'ok');
  assert.equal(r330.stockUl, 3);
  assert.equal(r330.diluentUl, 6.9);
  assert.equal(r330.finalUl, 9.9);
  assert.equal(r330.achievedConc, 100);
  assert.equal(r330.isExactConc, true);
  assert.equal(r330.stockPipette.id, 'P10');
  assert.equal(r330.diluentPipette.id, 'P10');

  // 4. Explicit two-step plan for moderate factor (D = 3.3) hits exact 100 ng/uL
  assert.ok(r330.twoStepPlan);
  assert.equal(r330.twoStepPlan.achievedConc, 100);
  assert.equal(r330.twoStepPlan.isExactConc, true);
  assert.ok(r330.twoStepPlan.step1.stockUl >= 0.2);
  assert.ok(r330.twoStepPlan.step2.intermediateUl >= 0.2);

  // 5. 333 -> 100 with fixed_stock = 3 uL keeps 0.01 uL precision (6.99 / 9.99, NOT rounded to 7.0)
  const r333 = calculateDilutionItem(
    { name: 'sgRNA-333', stockConc: 333, stockUnit: 'ng/µL' },
    { calcMode: 'fixed_stock', fixedStockUl: 3, targetConc: 100, targetUnit: 'ng/µL', minPipetteUl: 0.2 }
  );
  assert.equal(r333.diluentUl, 6.99);
  assert.equal(r333.finalUl, 9.99);
  assert.equal(r333.achievedConc, 100);
  assert.equal(r333.isExactConc, true);

  // 6. 330 -> 100 with fixed_final = 3 uL fits P2 (0.2-2 uL) and exposes exact zero-drift exactPlan
  const r330Final = calculateDilutionItem(
    { name: 'sgRNA-330-final', stockConc: 330, stockUnit: 'ng/µL' },
    { calcMode: 'fixed_final', fixedFinalUl: 3, targetConc: 100, targetUnit: 'ng/µL', minPipetteUl: 0.2 }
  );
  assert.equal(r330Final.status, 'ok');
  assert.equal(r330Final.stockUl, 0.91);
  assert.equal(r330Final.diluentUl, 2.09);
  assert.equal(r330Final.stockPipette.id, 'P2');
  assert.equal(r330Final.isExactConc, false);
  assert.ok(r330Final.exactPlan);
  assert.equal(r330Final.exactPlan.stockUl, 0.9);
  assert.equal(r330Final.exactPlan.diluentUl, 2.07);
  assert.equal(r330Final.exactPlan.finalUl, 2.97);
  assert.equal(r330Final.exactPlan.achievedConc, 100);

  // 7. Batch per-row fixedStockUl: blank inherits default 1 uL, explicit value overrides
  const batch = calculateBatchDilution({
    calcMode: 'fixed_stock',
    fixedStockUl: 1,
    targetConc: 50,
    targetUnit: 'ng/µL',
    minPipetteUl: 0.2,
    items: [
      { rowId: 'a', name: 'Row-Default', stockConc: 500, stockUnit: 'ng/µL', fixedStockUl: '' },
      { rowId: 'b', name: 'Row-Override', stockConc: 500, stockUnit: 'ng/µL', fixedStockUl: 3 }
    ]
  });
  assert.equal(batch.items[0].stockUl, 1);
  assert.equal(batch.items[0].diluentUl, 9);
  assert.equal(batch.items[0].finalUl, 10);
  assert.equal(batch.items[1].stockUl, 3);
  assert.equal(batch.items[1].diluentUl, 27);
  assert.equal(batch.items[1].finalUl, 30);
});

test('validateSchedule cross-day spans, auto-archive rules, and layoutWeekSpanBars packing', () => {
  assert.equal(SCHEDULE_COLORS.length, 5);

  // Valid pure-range schedule (steps: [])
  const pureRange = validateSchedule({
    scheduleId: 'sched-range-1',
    title: '持续给药周期',
    startDate: '2026-12-26',
    endDate: '2027-01-02',
    color: '#3F6F58',
    steps: []
  });
  assert.equal(pureRange.ok, true);
  assert.equal(pureRange.data.endDate, '2027-01-02');
  assert.equal(pureRange.data.steps.length, 0);
  assert.equal(pureRange.data.color, '#3F6F58');
  assert.equal(pureRange.data.archived, false);
  assert.equal(pureRange.data.autoArchiveDisabled, false);

  // Reject endDate earlier than startDate and invalid format
  const badOrder = validateSchedule({
    scheduleId: 'sched-bad-1',
    title: 'Bad order',
    startDate: '2026-12-30',
    endDate: '2026-12-28',
    steps: []
  });
  assert.equal(badOrder.ok, false);

  const badFmt = validateSchedule({
    scheduleId: 'sched-bad-2',
    title: 'Bad format',
    startDate: '2026-12-28',
    endDate: '2026/12/30',
    steps: []
  });
  assert.equal(badFmt.ok, false);

  // Auto-archive expiration checks
  assert.equal(isScheduleExpired({ startDate: '2026-12-20', endDate: '2026-12-28', steps: [] }, '2026-12-29'), true);
  assert.equal(isScheduleExpired({ startDate: '2026-12-20', endDate: '2026-12-29', steps: [] }, '2026-12-29'), false);
  assert.equal(
    isScheduleExpired(
      {
        startDate: '2026-12-20',
        endDate: null,
        steps: [
          { scheduledDate: '2026-12-20', status: 'completed' },
          { scheduledDate: '2026-12-25', status: 'skipped' }
        ]
      },
      '2026-12-29'
    ),
    true
  );
  assert.equal(
    isScheduleExpired(
      {
        startDate: '2026-12-20',
        endDate: null,
        steps: [
          { scheduledDate: '2026-12-20', status: 'completed' },
          { scheduledDate: '2026-12-25', status: 'pending' }
        ]
      },
      '2026-12-29'
    ),
    false
  );
  // autoArchiveDisabled prevents expiry unless manually archived
  const restored = { startDate: '2026-12-01', endDate: '2026-12-05', autoArchiveDisabled: true, archived: false, steps: [] };
  assert.equal(isScheduleExpired(restored, '2026-12-29'), false);
  assert.equal(computeScheduleDisplayArchived(restored, '2026-12-29'), false);
  assert.equal(computeScheduleDisplayArchived({ ...restored, archived: true }, '2026-12-29'), true);

  // layoutWeekSpanBars: multi-week wrapping + greedy track packing + archived flag
  const weekDays = [
    { date: '2026-12-28' },
    { date: '2026-12-29' },
    { date: '2026-12-30' },
    { date: '2026-12-31' },
    { date: '2027-01-01' },
    { date: '2027-01-02' },
    { date: '2027-01-03' }
  ];
  const laid = layoutWeekSpanBars(
    weekDays,
    [
      { scheduleId: 's1', title: '跨周任务', startDate: '2026-12-26', endDate: '2026-12-30', color: '#1E5A94' },
      { scheduleId: 's2', title: '同轨不重叠', startDate: '2027-01-01', endDate: '2027-01-05', color: '#3F6F58' },
      { scheduleId: 's3', title: '重叠任务', startDate: '2026-12-29', endDate: '2027-01-01', color: '#9E6624', archived: true },
      { scheduleId: 's4', title: '无结束日', startDate: '2026-12-29', endDate: null }
    ],
    '2026-12-29'
  );
  assert.equal(laid.maxTracks, 2);
  assert.equal(laid.tracks[0].length, 2);
  assert.equal(laid.tracks[0][0].scheduleId, 's1');
  assert.equal(laid.tracks[0][0].startCol, 0);
  assert.equal(laid.tracks[0][0].span, 3);
  assert.equal(laid.tracks[0][0].continuesBefore, true);
  assert.equal(laid.tracks[0][0].continuesAfter, false);
  assert.equal(laid.tracks[0][1].scheduleId, 's2');
  assert.equal(laid.tracks[0][1].startCol, 4);
  assert.equal(laid.tracks[0][1].span, 3);
  assert.equal(laid.tracks[0][1].continuesBefore, false);
  assert.equal(laid.tracks[0][1].continuesAfter, true);
  assert.equal(laid.tracks[1][0].scheduleId, 's3');
  assert.equal(laid.tracks[1][0].archived, true);
});






