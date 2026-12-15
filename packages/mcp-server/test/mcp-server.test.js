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

test('FileShardedStorage enforces read-only, allowDelete=false, and path traversal safety', async () => {
  const dir = await makeTempDir();
  try {
    const rw = new FileShardedStorage({ dataDir: dir, mode: 'read-write', allowDelete: false });
    const execRw = createToolExecutor(rw);
    const seedRes = await execRw('seed_demo_workspace', {});
    assert.ok(seedRes.seededCount >= 7);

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
          cohortId: 'cohort-c57-hfd',
          cageId: 'C1-A',
          markCageChecked: true
        }),
      /MCP_MODE=read-only/
    );

    // Delete disabled by default even in read-write
    await assert.rejects(
      () => rw.deleteEntity('cohorts', 'cohort-c57-hfd'),
      /ALLOW_DELETE=true/
    );

    // ALLOW_DELETE=true allows delete AFTER snapshotting, and rollback restores it
    const rwDel = new FileShardedStorage({ dataDir: dir, mode: 'read-write', allowDelete: true });
    const delRes = await rwDel.deleteEntity('cohorts', 'cohort-c57-hfd', {
      summary: '测试删除恢复'
    });
    assert.ok(delRes.auditLogId);
    assert.equal(await rwDel.getEntity('cohorts', 'cohort-c57-hfd'), null);
    await rwDel.rollbackAuditLog(delRes.auditLogId);
    assert.ok(await rwDel.getEntity('cohorts', 'cohort-c57-hfd'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('MCP write tools write pre-write snapshots and support rollback + batch_store_samples + SOP', async () => {
  const dir = await makeTempDir();
  try {
    const storage = new FileShardedStorage({ dataDir: dir, mode: 'read-write' });
    const exec = createToolExecutor(storage);
    await exec('seed_demo_workspace', {});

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
          A1: { coord: 'A1', label: 'M-01 血清', groupId: 'g1', checked: false }
        },
        masterMix: {
          reactionVolumeUl: 100,
          overagePercent: 10,
          reagents: [{ name: 'Substrate', perReactionUl: 100, stockConc: '1×' }]
        }
      }
    });
    assert.equal(assayRes.targetPath, 'assays/assay-elisa-24.json');

    // 2. batch_store_samples updates both box and cohort with snapshots
    const beforeBox = await storage.getEntity('biobank', 'box-minus80-01');
    const beforeOccupied = Object.keys(beforeBox.slots).length;
    const beforeSearchM05 = await exec('search_samples', { animalId: 'M-05' });
    const harvestRes = await exec('batch_store_samples', {
      boxId: 'box-minus80-01',
      cohortId: 'cohort-c57-hfd',
      animalIds: ['M-05', 'M-06'],
      tissues: ['肝脏', '血清'],
      harvestDate: '2026-12-15',
      markHarvested: true
    });
    assert.equal(harvestRes.storedCount, 4);
    assert.ok(harvestRes.boxAuditLogId);
    assert.ok(harvestRes.cohortAuditLogId);

    const afterBox = await storage.getEntity('biobank', 'box-minus80-01');
    assert.equal(Object.keys(afterBox.slots).length, beforeOccupied + 4);

    // Search samples verifies newly stored samples
    const searchRes = await exec('search_samples', { animalId: 'M-05' });
    assert.equal(searchRes.count, beforeSearchM05.count + 2);

    // 3. Apply SOP template
    const tpls = await exec('list_entities', { collection: 'templates' });
    assert.ok(tpls.count >= 1);
    const sopRes = await exec('apply_sop_template', {
      templateId: tpls.items[0].templateId,
      startDate: '2026-12-15',
      linkedCohortId: 'cohort-c57-hfd'
    });
    assert.match(sopRes.targetPath, /^schedules\/sched-/);

    // 4. Rollback cohort via CLI!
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
    const rolledCohort = await storage.getEntity('cohorts', 'cohort-c57-hfd');
    assert.equal(rolledCohort.animals.find((a) => a.animalId === 'M-05').status, 'alive');

    // 5. Rollback box via MCP tool
    await exec('rollback_audit_log', { logId: harvestRes.boxAuditLogId });
    const rolledBox = await storage.getEntity('biobank', 'box-minus80-01');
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
    await exec('seed_demo_workspace', {});

    const dl2000Plus = DEFAULT_MARKER_PROFILES.find((p) => p.id === 'profile-vazyme-dl2000-plus');
    const synth = createSyntheticGelImageData({
      width: 640,
      height: 420,
      ladderBands: dl2000Plus.bands
    });
    const pngBuf = encodeRgbaToPng(synth.imageData, 600, 600);
    const pngPath = path.join(dir, 'media', 'test-gel.png');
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
        { laneNumber: 2, animalId: 'M-05', cohortId: 'cohort-c57-hfd', observedBandsBp: [420], calledGenotype: 'WT' },
        { laneNumber: 3, animalId: 'M-06', cohortId: 'cohort-c57-hfd', observedBandsBp: [420, 680], calledGenotype: 'Het' }
      ]
    });
    assert.equal(recRes.updatedAnimals.length, 6);
    assert.ok(recRes.updatedAnimals.some((u) => u.animalId === 'M-05' && u.genotype === 'WT'));
    assert.ok(recRes.updatedAnimals.some((u) => u.animalId === 'M-06' && u.genotype === 'Het'));
    assert.ok(recRes.assayAuditLogId);
    assert.equal(recRes.cohortAuditIds.length, 1);

    const savedCohort = await storage.getEntity('cohorts', 'cohort-c57-hfd');
    assert.equal(savedCohort.animals.find((a) => a.animalId === 'M-05').genotype, 'WT');
    assert.equal(savedCohort.animals.find((a) => a.animalId === 'M-06').genotype, 'Het');

    const savedAssay = await storage.getEntity('assays', 'assay-gel-01');
    assert.equal(savedAssay.gelNote.imageBase64, undefined);
    assert.equal(savedAssay.gelNote.sidecar.reviewedBy, 'Tester');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Stdio JSON-RPC 2.0 MCP process handles initialize, tools/list (14 tools), and tools/call', async () => {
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
    assert.equal(listRes.result.tools.length, 14);

    const seedRes = await sendAndWait({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'seed_demo_workspace', arguments: {} }
    });
    assert.equal(seedRes.result.isError, false);

    const callRes = await sendAndWait({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'search_samples', arguments: { tissueType: '血清' } }
    });
    const payload = JSON.parse(callRes.result.content[0].text);
    assert.ok(payload.count >= 4);

    child.stdin.end();
    await new Promise((resolve) => child.once('close', resolve));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
