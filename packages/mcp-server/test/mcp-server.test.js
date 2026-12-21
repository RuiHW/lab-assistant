import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_MARKER_PROFILES,
  createSyntheticGelImageData
} from '../../gelnote-core/src/index.js';
import { decodePngBuffer, encodeRgbaToPng } from '../src/png-decode.js';
import { FileShardedStorage } from '../src/storage.js';
import { TOOL_DEFINITIONS, createToolExecutor } from '../src/tools.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');

async function makeTempDir(prefix = 'lab-mcp-test-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function setupWorkspaceFixtures(storage, execRw) {
  await execRw('upsert_cohort', {
    cohort: {
      cohortId: 'cohort-test-01',
      name: 'Test C57BL/6J Cohort',
      strain: 'C57BL/6J',
      modelingMethod: 'WT',
      startDate: '2026-12-15',
      cages: [
        {
          cageId: 'C1-A',
          label: 'C1-A Control',
          location: 'SPF Room 1',
          group: 'Control',
          checkIntervalDays: 3,
          nextCheckAt: '2026-12-15',
          checkPurpose: 'Routine check'
        }
      ],
      animals: [
        { animalId: 'M-05', cageId: 'C1-A', earTag: '05', sex: 'M', group: 'Control', genotype: '待鉴定', status: 'alive' },
        { animalId: 'M-06', cageId: 'C1-A', earTag: '06', sex: 'F', group: 'Control', genotype: '待鉴定', status: 'alive' }
      ]
    }
  });

  await storage.putWithAudit(
    'biobank',
    {
      boxId: 'box-test-01',
      name: 'Test Box #01',
      freezerLocation: 'Freezer A',
      rows: 9,
      cols: 9,
      slots: {
        A1: {
          sampleId: 'smp-init-01',
          coord: 'A1',
          label: 'M-05 血清',
          animalId: 'M-05',
          tissueType: '血清',
          status: 'stored'
        }
      }
    },
    { toolName: 'test-init', summary: 'init box' }
  );

  await storage.putWithAudit(
    'templates',
    {
      templateId: 'tpl-test-01',
      name: 'Test SOP',
      steps: [
        { title: 'Step 1', offsetLabel: 'Day 0', offsetHours: 0, durationMinutes: 30 },
        { title: 'Step 2', offsetLabel: '+24h', offsetHours: 24, durationMinutes: 45 }
      ]
    },
    { toolName: 'test-init', summary: 'init template' }
  );

  await execRw('create_assay', {
    assay: {
      assayId: 'assay-gel-01',
      type: 'dna_gel',
      name: 'PCR Test Gel',
      date: '2026-12-15',
      gelPercent: 1.5,
      ladderSpec: 'DL2000 Plus',
      ladderBands: [2000, 1500, 1000, 750, 500, 250, 100],
      lanes: [
        { laneNumber: 1, label: 'Marker', isLadder: true, expectedBandsBp: [2000, 1500, 1000, 750, 500, 250, 100], observedBandsBp: [2000, 1500, 1000, 750, 500, 250, 100] },
        { laneNumber: 2, label: 'M-05', isLadder: false, animalId: 'M-05', cohortId: 'cohort-test-01' },
        { laneNumber: 3, label: 'M-06', isLadder: false, animalId: 'M-06', cohortId: 'cohort-test-01' }
      ]
    }
  });
}

test('FileShardedStorage enforces read-only, allowDelete=false, and path traversal safety', async () => {
  const dir = await makeTempDir();
  try {
    const rw = new FileShardedStorage({ dataDir: dir, mode: 'read-write', allowDelete: false });
    const execRw = createToolExecutor(rw);
    await setupWorkspaceFixtures(rw, execRw);

    // Path traversal blocked
    assert.throws(() => rw.resolveEntityPath('cohorts', '../etc/passwd'));

    // Read-only denies write
    const ro = new FileShardedStorage({ dataDir: dir, mode: 'read-only', allowDelete: false });
    const execRo = createToolExecutor(ro);
    const cohortsList = await execRo('list_entities', { collection: 'cohorts', summaryOnly: true });
    assert.equal(cohortsList.count, 1);

    await assert.rejects(
      () =>
        execRo('log_animal_measurements', {
          cohortId: 'cohort-test-01',
          cageId: 'C1-A',
          markCageChecked: true
        }),
      /MCP_MODE=read-only/
    );

    // Delete disabled by default even in read-write
    await assert.rejects(
      () => rw.deleteEntity('cohorts', 'cohort-test-01'),
      /ALLOW_DELETE=true/
    );

    // ALLOW_DELETE=true allows delete AFTER snapshotting, and rollback restores it
    const rwDel = new FileShardedStorage({ dataDir: dir, mode: 'read-write', allowDelete: true });
    const delRes = await rwDel.deleteEntity('cohorts', 'cohort-test-01', {
      summary: '测试删除恢复'
    });
    assert.ok(delRes.auditLogId);
    assert.equal(await rwDel.getEntity('cohorts', 'cohort-test-01'), null);
    await rwDel.rollbackAuditLog(delRes.auditLogId);
    assert.ok(await rwDel.getEntity('cohorts', 'cohort-test-01'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('MCP write tools write pre-write snapshots and support rollback + save_dilution + batch_store_samples + SOP', async () => {
  const dir = await makeTempDir();
  try {
    const storage = new FileShardedStorage({ dataDir: dir, mode: 'read-write' });
    const exec = createToolExecutor(storage);
    await setupWorkspaceFixtures(storage, exec);

    // 1. Custom 24-well assay creation
    const assayRes = await exec('create_assay', {
      assay: {
        assayId: 'assay-elisa-24',
        type: 'plate_96',
        name: '自定义 4×6 ELISA 板',
        assaySubtype: 'ELISA',
        rows: 4,
        cols: 6,
        date: '2026-12-15',
        groups: [{ groupId: 'g1', name: 'Sample', color: '#3F6F58' }],
        wells: {
          A1: { coord: 'A1', label: 'M-05 血清', groupId: 'g1', checked: false }
        },
        masterMix: {
          reactionVolumeUl: 100,
          overagePercent: 10,
          reagents: [{ name: 'Substrate', perReactionUl: 100, stockConc: '1×' }]
        }
      }
    });
    assert.equal(assayRes.targetPath, 'assays/assay-elisa-24.json');

    // 2. save_dilution creates, summarizes, and supports snapshot rollback
    const dilCreate = await exec('save_dilution', {
      dilution: {
        dilutionId: 'dil-mcp-01',
        title: 'sgRNA Batch -> 50 ng/µL',
        inputMode: 'batch',
        calcMode: 'fixed_stock',
        targetConc: 50,
        targetUnit: 'ng/µL',
        fixedStockUl: 1,
        minPipetteUl: 0.5,
        items: [
          { name: 'sgRNA-1', stockConc: 500, stockUnit: 'ng/µL', stockUl: 1, diluentUl: 9, finalUl: 10, status: 'ok' }
        ]
      }
    });
    assert.equal(dilCreate.targetPath, 'dilutions/dil-mcp-01.json');

    const dilList = await exec('list_entities', { collection: 'dilutions', summaryOnly: true });
    assert.equal(dilList.count, 1);
    assert.equal(dilList.items[0].itemCount, 1);

    const dilUpdate = await exec('save_dilution', {
      dilution: {
        dilutionId: 'dil-mcp-01',
        title: 'sgRNA Batch Updated',
        inputMode: 'batch',
        calcMode: 'fixed_stock',
        targetConc: 100,
        targetUnit: 'ng/µL',
        fixedStockUl: 1,
        minPipetteUl: 0.5,
        items: [
          { name: 'sgRNA-1', stockConc: 500, stockUnit: 'ng/µL', stockUl: 1, diluentUl: 4, finalUl: 5, status: 'ok' }
        ]
      }
    });
    assert.ok(dilUpdate.auditLogId);
    await exec('rollback_audit_log', { logId: dilUpdate.auditLogId });
    assert.equal((await storage.getEntity('dilutions', 'dil-mcp-01')).targetConc, 50);

    // 3. batch_store_samples updates both box and cohort with snapshots
    const beforeBox = await storage.getEntity('biobank', 'box-test-01');
    const beforeOccupied = Object.keys(beforeBox.slots).length;
    const beforeSearchM05 = await exec('search_samples', { animalId: 'M-05' });
    const harvestRes = await exec('batch_store_samples', {
      boxId: 'box-test-01',
      cohortId: 'cohort-test-01',
      animalIds: ['M-05', 'M-06'],
      tissues: ['肝脏', '血清'],
      harvestDate: '2026-12-15',
      markHarvested: true
    });
    assert.equal(harvestRes.storedCount, 4);
    assert.ok(harvestRes.boxAuditLogId);
    assert.ok(harvestRes.cohortAuditLogId);

    const afterBox = await storage.getEntity('biobank', 'box-test-01');
    assert.equal(Object.keys(afterBox.slots).length, beforeOccupied + 4);

    // Search samples verifies newly stored samples
    const searchRes = await exec('search_samples', { animalId: 'M-05' });
    assert.equal(searchRes.count, beforeSearchM05.count + 2);

    // 4. Apply SOP template
    const tpls = await exec('list_entities', { collection: 'templates' });
    assert.ok(tpls.count >= 1);
    const sopRes = await exec('apply_sop_template', {
      templateId: tpls.items[0].templateId,
      startDate: '2026-12-15',
      linkedCohortId: 'cohort-test-01'
    });
    assert.match(sopRes.targetPath, /^schedules\/sched-/);

    // 5. Rollback cohort via CLI!
    const { stdout: listOut } = await execFileAsync('node', [
      path.join(pkgRoot, 'src/cli-rollback.js'),
      '--dir',
      dir,
      '--list'
    ]);
    assert.match(listOut, new RegExp(harvestRes.cohortAuditLogId));

    await execFileAsync('node', [
      path.join(pkgRoot, 'src/cli-rollback.js'),
      '--dir',
      dir,
      harvestRes.cohortAuditLogId
    ]);
    const rolledCohort = await storage.getEntity('cohorts', 'cohort-test-01');
    assert.equal(rolledCohort.animals.find((a) => a.animalId === 'M-05').status, 'alive');

    // 6. Rollback box via MCP tool
    await exec('rollback_audit_log', { logId: harvestRes.boxAuditLogId });
    const rolledBox = await storage.getEntity('biobank', 'box-test-01');
    assert.equal(Object.keys(rolledBox.slots).length, beforeOccupied);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('GelNote PNG decoder + gelnote_detect_lane (exact & mismatch) + genotype write-back', async () => {
  const dir = await makeTempDir();
  try {
    const storage = new FileShardedStorage({ dataDir: dir, mode: 'read-write' });
    const exec = createToolExecutor(storage);
    await setupWorkspaceFixtures(storage, exec);

    const dl2000Plus = DEFAULT_MARKER_PROFILES.find((p) => p.id === 'profile-vazyme-dl2000-plus');
    const synth = createSyntheticGelImageData({
      width: 640,
      height: 420,
      ladderBands: dl2000Plus.bands
    });
    const pngBuf = encodeRgbaToPng(synth.imageData, 600, 600);
    const pngPath = path.join(dir, 'media', 'test-gel.png');
    await fs.mkdir(path.dirname(pngPath), { recursive: true });
    await fs.writeFile(pngPath, pngBuf);

    // Roundtrip PNG decoder check
    const decoded = decodePngBuffer(pngBuf);
    assert.equal(decoded.width, 640);
    assert.equal(decoded.height, 420);
    assert.equal(decoded.dpiX, 600);

    // Inspect image tool
    const insp = await exec('gelnote_inspect_image', { imagePath: 'test-gel.png' });
    assert.equal(insp.width, 640);
    assert.equal(insp.dpiX, 600);
    assert.equal(insp.decodableForDetection, true);

    // Exact match: DL2000 Plus (7 bands)
    const detectOk = await exec('gelnote_detect_lane', {
      imagePath: pngPath,
      profileId: 'profile-vazyme-dl2000-plus',
      laneRect: synth.ladderRect
    });
    assert.equal(detectOk.marker.bands.length, 7);
    assert.deepEqual(
      detectOk.marker.bands.map((b) => b.bp),
      [2000, 1500, 1000, 750, 500, 250, 100]
    );
    assert.equal(detectOk.marker.warning, undefined);

    // Conservative mismatch check: compare 7-band lane against 9-band DL5000 (cannot match!)
    const detectMismatch = await exec('gelnote_detect_lane', {
      imagePath: pngPath,
      profileId: 'profile-vazyme-dl5000',
      laneRect: synth.ladderRect
    });
    assert.equal(detectMismatch.sidecar.needsReview, true);
    assert.ok(detectMismatch.marker.warning);
    assert.ok(detectMismatch.marker.bands.every((b) => b.bp === undefined));

    // Record result & write genotypes back to cohort without embedding raw base64 in JSON
    const recRes = await exec('gelnote_record_result', {
      assayId: 'assay-gel-01',
      marker: detectOk.marker,
      sidecar: detectOk.sidecar,
      reviewedBy: 'Tester',
      writeBackGenotypes: true,
      laneCalls: [
        { laneNumber: 2, animalId: 'M-05', cohortId: 'cohort-test-01', observedBandsBp: [420], calledGenotype: 'WT' },
        { laneNumber: 3, animalId: 'M-06', cohortId: 'cohort-test-01', observedBandsBp: [420, 680], calledGenotype: 'Het' }
      ]
    });
    assert.equal(recRes.updatedAnimals.length, 2);
    assert.ok(recRes.updatedAnimals.some((u) => u.animalId === 'M-05' && u.genotype === 'WT'));
    assert.ok(recRes.updatedAnimals.some((u) => u.animalId === 'M-06' && u.genotype === 'Het'));
    assert.ok(recRes.assayAuditLogId);
    assert.equal(recRes.cohortAuditIds.length, 1);

    const savedCohort = await storage.getEntity('cohorts', 'cohort-test-01');
    assert.equal(savedCohort.animals.find((a) => a.animalId === 'M-05').genotype, 'WT');
    assert.equal(savedCohort.animals.find((a) => a.animalId === 'M-06').genotype, 'Het');

    const savedAssay = await storage.getEntity('assays', 'assay-gel-01');
    assert.equal(savedAssay.gelNote.imageBase64, undefined);
    assert.equal(savedAssay.gelNote.sidecar.reviewedBy, 'Tester');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Stdio JSON-RPC 2.0 MCP process handles initialize, tools/list (15 tools), and tools/call', async () => {
  const dir = await makeTempDir();
  try {
    const child = spawn('node', [path.join(pkgRoot, 'src/index.js')], {
      env: { ...process.env, LAB_DATA_DIR: dir, MCP_MODE: 'read-write' },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    const responses = [];
    let buffer = '';
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (line.trim()) responses.push(JSON.parse(line));
      }
    });

    const sendAndWait = async (msg) => {
      const targetId = msg.id;
      child.stdin.write(`${JSON.stringify(msg)}\n`);
      const started = Date.now();
      while (Date.now() - started < 4000) {
        const hit = responses.find((r) => r.id === targetId);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error(`Timeout waiting for JSON-RPC response id=${targetId}`);
    };

    const initRes = await sendAndWait({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    assert.equal(initRes.result.serverInfo.name, 'lab-assistant-mcp');

    const listRes = await sendAndWait({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    assert.equal(listRes.result.tools.length, TOOL_DEFINITIONS.length);
    assert.equal(listRes.result.tools.length, 17);

    const dilRes = await sendAndWait({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'save_dilution',
        arguments: {
          dilution: {
            dilutionId: 'dil-stdio-01',
            title: 'Stdio Dilution Test',
            targetConc: 50,
            targetUnit: 'ng/µL',
            items: [
              { name: 'sgRNA-1', stockConc: 500, stockUnit: 'ng/µL', stockUl: 1, diluentUl: 9, finalUl: 10, status: 'ok' }
            ]
          }
        }
      }
    });
    assert.equal(dilRes.result.isError, false);

    const callRes = await sendAndWait({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'list_entities', arguments: { collection: 'dilutions', summaryOnly: true } }
    });
    const payload = JSON.parse(callRes.result.content[0].text);
    assert.equal(payload.count, 1);

    const reagCreate = await sendAndWait({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'save_reagent',
        arguments: {
          reagent: {
            reagentId: 'reag-stdio-01',
            name: 'Anti-Actin',
            category: 'primary_ab',
            targetProtein: 'β-Actin',
            expectedKda: 42,
            dilution: '1:5000',
            storageZone: '-20℃',
            stockStatus: 'ok'
          }
        }
      }
    });
    assert.equal(reagCreate.result.isError, false);

    const reagUpdate = await sendAndWait({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'save_reagent',
        arguments: {
          reagent: {
            reagentId: 'reag-stdio-01',
            name: 'Anti-Actin',
            category: 'primary_ab',
            targetProtein: 'β-Actin',
            expectedKda: 42,
            dilution: '1:5000',
            storageZone: '-20℃',
            stockStatus: 'low'
          }
        }
      }
    });
    const updPayload = JSON.parse(reagUpdate.result.content[0].text);
    assert.ok(updPayload.auditLogId);

    const reagList = await sendAndWait({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'list_entities', arguments: { collection: 'reagents', summaryOnly: true } }
    });
    const rPayload = JSON.parse(reagList.result.content[0].text);
    assert.equal(rPayload.count, 1);
    assert.equal(rPayload.items[0].stockStatus, 'low');

    await sendAndWait({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'rollback_audit_log', arguments: { logId: updPayload.auditLogId } }
    });
    const reagAfterRollback = await sendAndWait({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'get_entity', arguments: { collection: 'reagents', entityId: 'reag-stdio-01' } }
    });
    assert.equal(JSON.parse(reagAfterRollback.result.content[0].text).stockStatus, 'ok');

    const breedCreate = await sendAndWait({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'save_breeding',
        arguments: {
          breeding: {
            breedingId: 'breed-stdio-01',
            name: 'B6-Pair-01',
            strain: 'C57BL/6J',
            fatherEarTag: 'M1',
            motherEarTag: 'F1',
            litters: [{ litterId: 'l1', dob: '2026-12-01', bornCount: 6, aliveCount: 6 }]
          }
        }
      }
    });
    assert.equal(breedCreate.result.isError, false);

    const projCreate = await sendAndWait({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'save_project',
        arguments: {
          project: {
            projectId: 'proj-stdio-01',
            name: 'Project Alpha',
            status: 'active',
            entries: [{ entryId: 'e1', date: '2026-12-20', title: 'Initial run', results: 'OK' }]
          }
        }
      }
    });
    assert.equal(projCreate.result.isError, false);

    const projUpdate = await sendAndWait({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: {
        name: 'save_project',
        arguments: {
          project: {
            projectId: 'proj-stdio-01',
            name: 'Project Alpha',
            status: 'paused',
            entries: [{ entryId: 'e1', date: '2026-12-20', title: 'Initial run', results: 'OK' }]
          }
        }
      }
    });
    const projUpdPayload = JSON.parse(projUpdate.result.content[0].text);
    assert.ok(projUpdPayload.auditLogId);
    await sendAndWait({
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'rollback_audit_log', arguments: { logId: projUpdPayload.auditLogId } }
    });
    const projRolled = await sendAndWait({
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: { name: 'get_entity', arguments: { collection: 'projects', entityId: 'proj-stdio-01' } }
    });
    assert.equal(JSON.parse(projRolled.result.content[0].text).status, 'active');

    child.stdin.end();
    await new Promise((resolve) => child.once('close', resolve));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
