import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DILUTION_UNITS,
  MOLECULE_PRESETS,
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
  validateRecipe,
  validateAuditLog,
  validateDilution,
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
  addDaysToDateString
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

test('getCageCheckStatus handles overdue, today, and upcoming checks', () => {
  const today = toLocalDateString(new Date('2026-12-15T09:00:00'));
  const yesterday = addDaysToDateString(today, -1);
  const inTwoDays = addDaysToDateString(today, 2);

  assert.equal(getCageCheckStatus({ nextCheckAt: yesterday }, today).state, 'overdue');
  assert.equal(getCageCheckStatus({ nextCheckAt: today }, today).state, 'today');
  assert.equal(getCageCheckStatus({ nextCheckAt: inTwoDays }, today).state, 'upcoming');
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
  assert.equal(DILUTION_UNITS.length, 5);
  assert.equal(MOLECULE_PRESETS.length, 4);
  assert.equal(normalizeConcUnit('ng/uL'), 'ng/µL');
  assert.equal(normalizeConcUnit('ug/ml'), 'µg/mL');
  assert.equal(normalizeConcUnit('uM'), 'µM');
  assert.equal(normalizeConcUnit('μM'), 'µM');

  // Mass <-> Mass
  assert.equal(convertConcentration(1.5, 'mg/mL', 'ng/µL').value, 1500);
  assert.equal(convertConcentration(200, 'µg/mL', 'ng/µL').value, 200);
  // Molar <-> Molar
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
  assert.equal(lowDilRow.enlargedPlan.stockUl, 3.2);
  assert.equal(lowDilRow.enlargedPlan.diluentUl, 0.5);
  assert.equal(lowDilRow.enlargedPlan.finalUl, 3.7);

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
