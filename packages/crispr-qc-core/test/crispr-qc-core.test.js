import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';

import {
  analyzeCrisprSample,
  buildCrispresso2CommandPreview,
  buildCrispresso2MacInstallScript,
  buildCrispresso2WslInstallScript,
  computeAnalysisWindows,
  computeNetEditing,
  decompressBgzf,
  findSgRnaAndCut,
  formatBatchSummaryCsv,
  formatQcSummaryCsv,
  formatReferenceFasta,
  formatTopAllelesCsv,
  matchFlatBatchFiles,
  parseCrispresso2AllelesTable,
  parseCrispresso2QuantificationTable,
  parseCrispresso2ResultToAssayPayload,
  parseFastqText,
  renderBatchSummarySvg,
  renderCrisprReportSvg,
  revcomp,
  suggestNanoporeEdgeMaskBp,
  summarizeBatchResults
} from '../src/index.js';
import { validateAssay } from '../../shared/src/schemas.js';

const NT_ENCODE = {
  '=': 0,
  A: 1,
  C: 2,
  M: 3,
  G: 4,
  R: 5,
  S: 6,
  V: 7,
  T: 8,
  W: 9,
  Y: 10,
  H: 11,
  K: 12,
  D: 13,
  B: 14,
  N: 15
};
const OP_ENCODE = { M: 0, I: 1, D: 2, N: 3, S: 4, H: 5, P: 6, '=': 7, X: 8 };

/**
 * Wrap raw gzipped deflate payloads into spec-compliant concatenated BGZF blocks
 * (RFC 1952 + SAM/BAM BC subfield) plus standard 28-byte EOF marker.
 */
function encodeMultiBlockBgzf(rawBytes, blockSize = 400) {
  const blocks = [];
  for (let off = 0; off < rawBytes.length; off += blockSize) {
    const chunk = rawBytes.subarray(off, Math.min(rawBytes.length, off + blockSize));
    const gz = gzipSync(chunk); // 10-byte header + deflate + 8-byte trailer
    // Rebuild gzip header with FLG=0x04 (FEXTRA), XLEN=6, BC subfield (BSIZE)
    const payload = gz.subarray(10); // deflate + 8-byte crc/isize
    const totalLen = 10 + 2 + 6 + payload.length; // 18 + payload
    const blk = new Uint8Array(totalLen);
    blk.set([0x1f, 0x8b, 0x08, 0x04, 0, 0, 0, 0, 0, 0xff], 0);
    const dv = new DataView(blk.buffer);
    dv.setUint16(10, 6, true); // XLEN = 6
    blk[12] = 66; // 'B'
    blk[13] = 67; // 'C'
    dv.setUint16(14, 2, true); // SLEN = 2
    dv.setUint16(16, totalLen - 1, true); // BSIZE = totalLen - 1
    blk.set(payload, 18);
    blocks.push(blk);
  }
  // Standard empty 28-byte BGZF EOF block
  const eofBlock = Uint8Array.from([
    0x1f, 0x8b, 0x08, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff,
    0x06, 0x00, 0x42, 0x43, 0x02, 0x00, 0x1b, 0x00, 0x03, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
  ]);
  blocks.push(eofBlock);
  return Buffer.concat(blocks);
}

function buildBamBinary(refName, refSeq, records) {
  const chunks = [];
  const samHeader = `@HD\tVN:1.6\tSO:coordinate\n@SQ\tSN:${refName}\tLN:${refSeq.length}\n`;
  const samBytes = Buffer.from(samHeader, 'utf8');
  const refNameBytes = Buffer.from(`${refName}\0`, 'utf8');

  const hdrBuf = Buffer.alloc(12 + samBytes.length + 4 + refNameBytes.length + 4);
  hdrBuf.write('BAM\x01', 0, 'latin1');
  hdrBuf.writeInt32LE(samBytes.length, 4);
  samBytes.copy(hdrBuf, 8);
  let p = 8 + samBytes.length;
  hdrBuf.writeInt32LE(1, p); // n_ref = 1
  p += 4;
  hdrBuf.writeInt32LE(refNameBytes.length, p);
  p += 4;
  refNameBytes.copy(hdrBuf, p);
  p += refNameBytes.length;
  hdrBuf.writeInt32LE(refSeq.length, p);
  chunks.push(hdrBuf);

  for (const r of records) {
    const rnameBytes = Buffer.from(`${r.readName}\0`, 'utf8');
    const nc = r.cigarOps.length;
    const seqLen = r.seq.length;
    const seqByteLen = Math.ceil(seqLen / 2);
    const auxBytes = r.aux ? Buffer.from(r.aux) : Buffer.alloc(0);
    const recLen = 32 + rnameBytes.length + nc * 4 + seqByteLen + seqLen + auxBytes.length;
    const rec = Buffer.alloc(4 + recLen);

    rec.writeInt32LE(recLen, 0);
    let o = 4;
    rec.writeInt32LE(0, o); // refID
    rec.writeInt32LE(r.pos ?? 0, o + 4);
    rec[o + 8] = rnameBytes.length;
    rec[o + 9] = r.mapq ?? 60;
    rec.writeUInt16LE(0, o + 10);
    rec.writeUInt16LE(nc, o + 12);
    rec.writeUInt16LE(r.flag ?? 0, o + 14);
    rec.writeInt32LE(seqLen, o + 16);
    rec.writeInt32LE(-1, o + 20);
    rec.writeInt32LE(-1, o + 24);
    rec.writeInt32LE(0, o + 28);

    o += 32;
    rnameBytes.copy(rec, o);
    o += rnameBytes.length;

    for (const [opCh, opLen] of r.cigarOps) {
      rec.writeUInt32LE(((opLen << 4) | OP_ENCODE[opCh]) >>> 0, o);
      o += 4;
    }

    for (let i = 0; i < seqLen; i += 2) {
      const hi = NT_ENCODE[r.seq[i]] ?? 15;
      const lo = i + 1 < seqLen ? (NT_ENCODE[r.seq[i + 1]] ?? 15) : 0;
      rec[o + (i >> 1)] = (hi << 4) | lo;
    }
    o += seqByteLen;

    const qArr = r.qualArr || new Array(seqLen).fill(r.baseQ ?? 30);
    for (let i = 0; i < seqLen; i += 1) {
      rec[o + i] = qArr[i];
    }
    o += seqLen;
    auxBytes.copy(rec, o);
    chunks.push(rec);
  }

  return Buffer.concat(chunks);
}

function makeSyntheticDataset() {
  // Purely synthetic 200 bp amplicon with a '+' strand sgRNA starting at 0-based 115
  const leftFlank =
    'AACCGGTTACACGTACGTACAAGCTTGATCCTAGGTACGTACGTACGTAACCGGTTGGCCAATTGGCCAATTCCGGATGCAAGCTTAGCTCGATCGATCGTACGATCGTAGCA'; // 115 bp
  const sgProto = 'GACTGACTGACTAGCTAGCT'; // 20 bp
  const pam = 'AGG'; // 3 bp
  const rightFlank = 'CCGTAAGCTAGCATCGATCGTAGCTAGCTAGGATCCGGTACCTAAGCTTGGCCAATTTGGCCAA'; // 64 bp (total 200 bp)
  const synthRef = leftFlank + sgProto + pam + rightFlank; // 200 bp total

  // '+' strand cut = idxPlus + 20 - 3 = 115 + 17 = 132 (1-based)
  // Compute alleles based on synthRef
  const reads = [];
  const bamRecords = [];
  const fqLines = [];

  const pushRead = (name, seq, cigarOps, { baseQ = 35, readQ = 30, flag = 0, pos = 0, fastqLen = seq.length, windowLowBaseAt = null, aux = null } = {}) => {
    const qChar = String.fromCharCode(33 + readQ);
    const fqSeq = seq.padEnd(fastqLen, 'A').slice(0, fastqLen);
    const fqQual = qChar.repeat(fqSeq.length);
    fqLines.push(`@${name}`, fqSeq, '+', fqQual);

    const qualArr = new Array(seq.length).fill(baseQ);
    if (windowLowBaseAt !== null && windowLowBaseAt < qualArr.length) {
      qualArr[windowLowBaseAt] = 8;
    }
    bamRecords.push({ readName: name, seq, cigarOps, flag, pos, qualArr, aux });
    reads.push(name);
  };

  // 4 WT reads (1 with MDZ200 verify tag)
  for (let i = 0; i < 4; i += 1) {
    pushRead(`wt_${i}`, synthRef, [['M', synthRef.length]], {
      aux: i === 0 ? Buffer.from(`MDZ${synthRef.length}\x00`, 'ascii') : null
    });
  }

  // 3 Frameshift -4 bp reads around cut 132 (pos0 129..133 deleted)
  const fsDelSeq = synthRef.slice(0, 128) + synthRef.slice(132);
  for (let i = 0; i < 3; i += 1) {
    pushRead(`fs_${i}`, fsDelSeq, [['M', 128], ['D', 4], ['M', synthRef.length - 132]]);
  }

  // 2 In-frame +3 bp insertion reads at pos0 132
  const ifInsSeq = synthRef.slice(0, 132) + 'GGA' + synthRef.slice(132);
  for (let i = 0; i < 2; i += 1) {
    pushRead(`if_${i}`, ifInsSeq, [['M', 132], ['I', 3], ['M', synthRef.length - 132]]);
  }

  // 1 QC-passing read WITH noise in control window [30..61) (1 bp deletion inside control window)
  const ctrlNoiseSeq = synthRef.slice(0, 40) + synthRef.slice(41);
  pushRead('ctrl_noise', ctrlNoiseSeq, [['M', 40], ['D', 1], ['M', synthRef.length - 41]]);

  // Filtered reads that MUST NOT pass strict QC:
  // a) Low read Q (meanQ < 25)
  pushRead('fail_low_readq', synthRef, [['M', synthRef.length]], { readQ: 18 });
  // b) Concatemer > maxLen (227)
  pushRead('fail_concat', synthRef, [['M', synthRef.length]], { fastqLen: 260 });
  // c) Secondary alignment (flag 0x100)
  pushRead('fail_sec', synthRef, [['M', synthRef.length]], { flag: 0x100 });
  // d) Soft clip > 10
  pushRead('fail_softclip', `ACGTACGTACGT${synthRef}`, [['S', 12], ['M', synthRef.length]]);
  // e) Low window base Q at target pos 130
  pushRead('fail_winq', synthRef, [['M', synthRef.length]], { windowLowBaseAt: 130 });

  const bamRaw = buildBamBinary('Reference', synthRef, bamRecords);
  const bgzfBam = encodeMultiBlockBgzf(bamRaw, 350);

  return {
    synthRef,
    sgrna: sgProto + 'AGG', // 23 bp with PAM
    sgrna20: sgProto,
    bgzfBam,
    fastqText: fqLines.join('\n') + '\n'
  };
}

test('BGZF multi-block decompression merges blocks cleanly and skips EOF marker', async () => {
  const payload = Buffer.from('A'.repeat(1500) + 'T'.repeat(900), 'utf8');
  const bgzf = encodeMultiBlockBgzf(payload, 300);
  const out = await decompressBgzf(bgzf);
  assert.equal(out.length, payload.length);
  assert.equal(Buffer.from(out).toString('utf8'), payload.toString('utf8'));
});

test('sgRNA localization works on both + and - strands & handles probability-space Phred Q', () => {
  const baseRef = 'A'.repeat(40) + 'GACTGACTGACTAGCTAGCTAGG' + 'T'.repeat(40);
  const plus = findSgRnaAndCut(baseRef, 'GACTGACTGACTAGCTAGCTAGG');
  assert.equal(plus.strand, '+');
  assert.equal(plus.sgrna, 'GACTGACTGACTAGCTAGCT');
  assert.equal(plus.pamDisplay, 'AGG');
  assert.equal(plus.cutAfter1Based, 57);

  const rcRef = 'A'.repeat(40) + revcomp('GACTGACTGACTAGCTAGCTAGG') + 'T'.repeat(40);
  const minus = findSgRnaAndCut(rcRef, 'GACTGACTGACTAGCTAGCT');
  assert.equal(minus.strand, '-');
  assert.equal(minus.pamDisplay, 'CCT (AGG on -)');
  assert.equal(minus.cutAfter1Based, 46);

  const w = computeAnalysisWindows(200, 132);
  assert.deepEqual(w, {
    targWs0: 112,
    targWe0: 143,
    dispWs0: 107,
    dispWe0: 148,
    ctrlWs0: 30,
    ctrlWe0: 61
  });

  // Probability-space Phred check: half Q40 (0.0001) + half Q10 (0.1) => mean err ~0.05005 => meanQ ~13.0, NOT arithmetic 25
  const fq = '@r1\nACGT\n+\nII++\n'; // 'I'=Q40, '+'=Q10
  const { reads, stats } = parseFastqText(fq, 25.0);
  assert.equal(stats.totalFastq, 1);
  assert.equal(stats.qLtMinReadQ, 1);
  const [, mq] = reads.get('r1');
  assert.ok(mq > 12.9 && mq < 13.2, `Expected prob-space meanQ ~13.0, got ${mq}`);
});

test('analyzeCrisprSample enforces strict QC, counts alleles/insertions, renders 1440x1000 SVG & exports CSV/FASTA', async () => {
  const ds = makeSyntheticDataset();
  const res = await analyzeCrisprSample({
    bamBytes: ds.bgzfBam,
    fastqText: ds.fastqText,
    refSeq: `>Synthetic_Header\n${ds.synthRef}\n`,
    sgrna: ds.sgrna,
    sampleName: 'Synth-01',
    minReadQ: 25.0,
    minWinQ: 20,
    isCodingExon: true
  });

  assert.equal(res.refLength, 200);
  assert.equal(res.qcSummary.perfectMdMatchRef, true);
  assert.equal(res.qcSummary.rawFastqReads, 15);
  assert.equal(res.qcSummary.primaryBamReads, 14);
  assert.equal(res.qcSummary.totalBamRecords, 15);
  assert.equal(res.qcSummary.concatemersGtMaxlen, 1);
  assert.equal(res.qcSummary.strictQcPassedReads, 10);

  // Strict QC passed = 10: 4 WT + 1 ctrl_noise (WT in target!) = 5 WT; 3 FS + 2 IF = 5 Edited (50.0%)
  assert.equal(res.editingMetrics.wtReads, 5);
  assert.equal(res.editingMetrics.editedReads, 5);
  assert.equal(res.editingMetrics.editingPct, 50);
  assert.equal(res.editingMetrics.frameshiftReads, 3);
  assert.equal(res.editingMetrics.frameshiftPct, 30);
  assert.equal(res.editingMetrics.inFrameReads, 2);
  assert.equal(res.editingMetrics.inFramePct, 20);
  assert.equal(res.editingMetrics.controlNoiseReads, 1);
  assert.equal(res.editingMetrics.controlNoisePct, 10);

  // Insertion +3 bp should appear with +GGA in canonicalAlleleSeq and insertions array
  const insAllele = res.topAlleles.find((a) => a.netIndelBp === 3);
  assert.ok(insAllele);
  assert.equal(insAllele.count, 2);
  assert.ok(insAllele.canonicalAlleleSeq.includes('+GGA'));
  assert.equal(insAllele.insertions.length, 1);

  const svg = renderCrisprReportSvg(res, { isCodingExon: true });
  assert.ok(svg.includes('width="1440" height="1000"'));
  assert.ok(svg.includes('Synth-01'));
  assert.ok(svg.includes('Frameshift / In-frame'));
  assert.ok(svg.includes('+3')); // insertion badge

  const svgIntron = renderCrisprReportSvg(res, { isCodingExon: false });
  assert.ok(!svgIntron.includes('Frameshift / In-frame'));
  assert.ok(svgIntron.includes('Intron / Indel Only'));

  const fasta = formatReferenceFasta(res.refSeq);
  assert.equal(fasta, `>Reference\n${ds.synthRef}\n`);

  const qcCsv = formatQcSummaryCsv(res);
  assert.equal(qcCsv.charCodeAt(0), 0xfeff);
  assert.ok(qcCsv.includes('Edited_Reads,5,50.00%'));

  const allelesCsv = formatTopAllelesCsv(res);
  assert.equal(allelesCsv.charCodeAt(0), 0xfeff);
  assert.ok(allelesCsv.includes('+GGA'));

  // Validate crispr_qc assay schema
  const assayCheck = validateAssay({
    assayId: 'assay-crispr-1',
    type: 'crispr_qc',
    name: res.sampleName,
    ...res
  });
  assert.equal(assayCheck.ok, true, `Schema errors: ${assayCheck.errors?.join('; ')}`);
});

test('matchFlatBatchFiles matches flat-directory BAM + FASTQ + .1.seq/.fastq.gz and negative control subtraction works', async () => {
  const match = matchFlatBatchFiles([
    'GeneA_TSM20260101_001_A01.ref.sort.bam',
    'GeneA_TSM20260101_001_A01.ref.sort.bam.bai',
    'GeneA_TSM20260101_001_A01.fastq.gz',
    'GeneA_TSM20260101_001_A01.1.seq',
    'GeneA_TSM20260101_001_A02.ref.sort.bam',
    'GeneA_TSM20260101_001_A02.fastq',
    'Orphan_Sample.bam'
  ]);

  assert.equal(match.matched.length, 2);
  assert.equal(match.matched[0].sampleName, 'GeneA_A01');
  assert.ok(match.matched[0].seq);
  assert.equal(match.matched[1].sampleName, 'GeneA_A02');
  assert.equal(match.incomplete.length, 1);
  assert.equal(match.incomplete[0].missing, '.fastq');

  assert.equal(computeNetEditing(87.7, 2.3), 85.4);
  assert.equal(computeNetEditing(1.2, 2.5), 0);

  const ds = makeSyntheticDataset();
  const sampleRes = await analyzeCrisprSample({
    bamBytes: ds.bgzfBam,
    fastqBytes: gzipSync(Buffer.from(ds.fastqText, 'utf8')),
    refSeq: ds.synthRef,
    sgrna: ds.sgrna20,
    sampleName: 'Embryo-01'
  });

  const negCtrlAssay = {
    assayId: 'neg-ctrl',
    sampleName: 'WT-Ctrl',
    qcSummary: { rawFastqReads: 100, strictQcPassedReads: 90, passRatePct: 90 },
    editingMetrics: { editingPct: 4.5, frameshiftPct: 2.0, inFramePct: 2.5, wtPct: 95.5, controlNoisePct: 0.5 },
    topAlleles: [],
    calledGenotypeSummary: 'WT'
  };
  const treatedAssay = { assayId: 'treat-1', ...sampleRes };
  const batchSummary = summarizeBatchResults([negCtrlAssay, treatedAssay], {
    negCtrlAssayId: 'neg-ctrl',
    isCodingExon: true
  });
  assert.equal(batchSummary.rows[1].netEditingPct, 45.5);

  const batchSvg = renderBatchSummarySvg([negCtrlAssay, treatedAssay], { negCtrlAssayId: 'neg-ctrl' });
  assert.ok(batchSvg.includes('Embryo-01'));
  assert.ok(batchSvg.includes('Net 45.5%'));

  const batchCsv = formatBatchSummaryCsv([negCtrlAssay, treatedAssay], { negCtrlAssayId: 'neg-ctrl' });
  assert.equal(batchCsv.charCodeAt(0), 0xfeff);
  assert.ok(batchCsv.includes('Net_Editing_Pct'));
  assert.ok(batchCsv.includes('45.50'));
});

test('CRISPResso2 TSV parser handles NHEJ and HDR modes, renders SVG, and generates WSL2 script', () => {
  const ds = makeSyntheticDataset();

  const quantNhej = [
    'Amplicon\tUnmodified%\tModified%\tReads_in_input\tReads_aligned_all_amplicons\tReads_aligned\tUnmodified\tModified\tDiscarded',
    'Reference\t20.0\t80.0\t1200\t1000\t1000\t200\t800\t200'
  ].join('\n');

  const allelesNhej = [
    'Aligned_Sequence\tReference_Sequence\tReference_Name\tRead_Status\tn_deleted\tn_inserted\tn_mutated\t#Reads\t%Reads\tUnmodified',
    'ACGTACGTAC-TACGT\tACGTACGTACGTACGT\tReference\tMODIFIED\t1\t0\t0\t500\t50.0\tFalse',
    'ACGTAC---CGTACGT\tACGTACGTACGTACGT\tReference\tMODIFIED\t3\t0\t0\t300\t30.0\tFalse',
    'ACGTACGTACGTACGT\tACGTACGTACGTACGT\tReference\tUNMODIFIED\t0\t0\t0\t200\t20.0\tTrue'
  ].join('\n');

  const qN = parseCrispresso2QuantificationTable(quantNhej);
  assert.equal(qN.hasHdrRow, false);
  assert.equal(qN.alignedReads, 1000);
  assert.equal(qN.unmodifiedReads, 200);
  assert.equal(qN.modifiedReads, 800);

  const aN = parseCrispresso2AllelesTable(allelesNhej);
  assert.equal(aN.frameshiftReads, 500);
  assert.equal(aN.inFrameReads, 300);
  assert.equal(aN.wtReads, 200);
  assert.equal(aN.topAlleles[0].class, 'FS');

  const nhejPayload = parseCrispresso2ResultToAssayPayload({
    sampleName: 'NHEJ-01',
    refSeq: ds.synthRef,
    sgrna: ds.sgrna20,
    quantTsv: quantNhej,
    allelesTsv: allelesNhej,
    isCodingExon: true,
    minReadQ: 20,
    edgeMaskBp: 20
  });
  assert.equal(nhejPayload.engine, 'crispresso2');
  assert.equal(nhejPayload.editingMetrics.editingPct, 80);
  assert.equal(nhejPayload.editingMetrics.frameshiftPct, 50);
  assert.equal(nhejPayload.editingMetrics.inFramePct, 30);
  assert.equal(nhejPayload.editingMetrics.wtPct, 20);
  const svgOut = renderCrisprReportSvg(nhejPayload);
  assert.ok(svgOut.includes('NHEJ-01'));
  assert.ok(svgOut.includes('<svg'));

  const quantHdr = [
    'Amplicon\tUnmodified%\tModified%\tReads_in_input\tReads_aligned_all_amplicons\tReads_aligned\tUnmodified\tModified\tDiscarded',
    'Reference\t10.0\t50.0\t1200\t1000\t600\t100\t500\t200',
    'HDR\t0.0\t40.0\t1200\t1000\t400\t0\t400\t200'
  ].join('\n');
  const hdrPayload = parseCrispresso2ResultToAssayPayload({
    sampleName: 'KI-01',
    refSeq: ds.synthRef,
    sgrna: ds.sgrna20,
    expectedHdrSeq: ds.synthRef + 'GAATTC',
    quantTsv: quantHdr,
    allelesTsv: '',
    minReadQ: 20
  });
  assert.equal(hdrPayload.hdrMetrics.enabled, true);
  assert.equal(hdrPayload.hdrMetrics.hdrReads, 400);
  assert.equal(hdrPayload.hdrMetrics.hdrPct, 40);
  assert.equal(hdrPayload.hdrMetrics.nhejReads, 500);
  assert.equal(hdrPayload.hdrMetrics.nhejPct, 50);
  assert.match(hdrPayload.calledGenotypeSummary, /HDR 40\.0%/);

  assert.equal(suggestNanoporeEdgeMaskBp(650), 100);
  assert.equal(suggestNanoporeEdgeMaskBp(350), 40);
  assert.equal(suggestNanoporeEdgeMaskBp(220), 20);
  assert.equal(suggestNanoporeEdgeMaskBp(120), 0);

  const cmd = buildCrispresso2CommandPreview({
    fastqPath: 'sample.fastq.gz',
    refSeq: ds.synthRef,
    sgrna: ds.sgrna20,
    expectedHdrSeq: ds.synthRef + 'GAATTC',
    minBpQualityOrN: 20,
    nProcesses: 4
  });
  assert.ok(cmd.includes('--min_bp_quality_or_N 20'));
  assert.ok(cmd.includes('--expected_hdr_amplicon_seq'));

  const script = buildCrispresso2WslInstallScript({ envName: 'crispresso2' });
  assert.ok(script.includes('wsl --install -d Ubuntu'));
  assert.ok(script.includes('crispresso2'));

  const macScript = buildCrispresso2MacInstallScript({ envName: 'crispresso2' });
  assert.ok(macScript.includes('Miniforge3-MacOSX-'));
  assert.ok(macScript.includes('CONDA_SUBDIR=osx-64'));
  assert.ok(macScript.includes('CRISPResso --version'));
});
