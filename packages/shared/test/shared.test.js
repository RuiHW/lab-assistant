import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateGridDimensions,
  rowIndexToLabel,
  formatCoord,
  parseCoord,
  generateCoords,
  findEmptyCoords,
  validateCohort,
  validateCryoBox,
  validateAssay,
  validateTemplate,
  validateSchedule,
  validateRecipe,
  validateAuditLog,
  calculateMasterMix,
  scaleRecipe,
  getCageCheckStatus,
  instantiateSopTemplate,
  planEndpointHarvest,
  createDemoDataset,
  toLocalDateString,
  addDaysToDateString
} from '../src/index.js';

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

test('demo dataset passes all 6 sharded schema validators and cross-references', () => {
  const now = new Date('2026-12-15T09:00:00');
  const demo = createDemoDataset(now);

  assert.equal(demo.cohorts.length, 1);
  assert.equal(demo.biobank.length, 1);
  assert.equal(demo.assays.length, 2);
  assert.equal(demo.templates.length, 3);
  assert.equal(demo.schedules.length, 1);
  assert.equal(demo.recipes.length, 3);
  assert.equal(demo.audit_logs.length, 2);

  demo.cohorts.forEach((c) => assert.equal(validateCohort(c).ok, true));
  demo.biobank.forEach((b) => assert.equal(validateCryoBox(b).ok, true));
  demo.assays.forEach((a) => assert.equal(validateAssay(a).ok, true));
  demo.templates.forEach((t) => assert.equal(validateTemplate(t).ok, true));
  demo.schedules.forEach((s) => assert.equal(validateSchedule(s).ok, true));
  demo.recipes.forEach((r) => assert.equal(validateRecipe(r).ok, true));
  demo.audit_logs.forEach((l) => assert.equal(validateAuditLog(l).ok, true));

  // Cross-reference integrity
  const cohort = demo.cohorts[0];
  const animalIds = new Set(cohort.animals.map((a) => a.animalId));
  const box = demo.biobank[0];
  for (const slot of Object.values(box.slots)) {
    assert.equal(animalIds.has(slot.animalId), true);
  }
  const plate = demo.assays.find((a) => a.type === 'plate_96');
  const slotSampleIds = new Set(Object.values(box.slots).map((s) => s.sampleId));
  for (const well of Object.values(plate.wells)) {
    if (well.sampleId) {
      assert.equal(slotSampleIds.has(well.sampleId), true);
    }
    if (well.animalId) {
      assert.equal(animalIds.has(well.animalId), true);
    }
  }
});

test('calculateMasterMix computes +10% overage accurately', () => {
  const demo = createDemoDataset(new Date('2026-12-15T09:00:00'));
  const plate = demo.assays.find((a) => a.type === 'plate_96');
  const mix = calculateMasterMix(plate);

  assert.equal(mix.occupiedCount, 36);
  assert.equal(mix.checkedCount, 12);
  assert.equal(mix.overagePercent, 10);
  assert.equal(mix.effectiveReactions, 39.6);
  assert.equal(mix.reagents[0].totalUl, 396);
  assert.equal(mix.sumPerReactionUl, 18);
});

test('scaleRecipe scales buffer amounts and adds readable unit helpers', () => {
  const demo = createDemoDataset();
  const pbs = demo.recipes.find((r) => r.recipeId === 'rec-pbs-10x');
  const scaled = scaleRecipe(pbs, 250);

  assert.equal(scaled.factor, 0.25);
  assert.equal(scaled.components[0].scaledAmount, 20); // 80g * 0.25

  const tae = demo.recipes.find((r) => r.recipeId === 'rec-tae-1x');
  const smallTae = scaleRecipe(tae, 20);
  assert.equal(smallTae.components[0].scaledAmount, 0.4); // 20 mL * 0.02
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

test('instantiateSopTemplate creates concrete dated steps', () => {
  const demo = createDemoDataset(new Date('2026-12-15T09:00:00'));
  const tpl = demo.templates[2]; // 0h, +24h, +72h
  const sched = instantiateSopTemplate(tpl, {
    startDate: '2026-12-15',
    linkedCohortId: 'cohort-c57-hfd',
    linkedCageIds: ['C1-A']
  });

  assert.equal(validateSchedule(sched).ok, true);
  assert.equal(sched.steps.length, 3);
  assert.equal(sched.steps[0].scheduledDate, '2026-12-15');
  assert.equal(sched.steps[1].scheduledDate, '2026-12-16');
  assert.equal(sched.steps[2].scheduledDate, '2026-12-18');
});

test('planEndpointHarvest deterministically allocates empty slots', () => {
  const demo = createDemoDataset(new Date('2026-12-15T09:00:00'));
  const box = demo.biobank[0];
  const animals = demo.cohorts[0].animals.slice(8, 10); // M-09, M-10
  const plan = planEndpointHarvest(box, animals, ['血清', '肝脏'], '2026-12-15');

  assert.equal(plan.ok, true);
  assert.equal(plan.entries.length, 4);
  // A1..A9 and B1..B7 were occupied -> next empty slots are B8, B9, C1, C2
  assert.deepEqual(
    plan.entries.map((e) => e.coord),
    ['B8', 'B9', 'C1', 'C2']
  );
});
