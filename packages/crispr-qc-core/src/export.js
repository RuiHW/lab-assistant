import { computeNetEditing } from './batch.js';

function escapeCsvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCsvLine(cells) {
  return cells.map(escapeCsvCell).join(',');
}

export function formatReferenceFasta(refSeq) {
  const clean = String(refSeq || '').trim().toUpperCase();
  return `>Reference\n${clean}\n`;
}

export function formatQcSummaryCsv(result, { negCtrlAssay = null, includeBom = true } = {}) {
  const qc = result.qcSummary || {};
  const m = result.editingMetrics || {};
  const sg = result.sgInfo || {};
  const w = result.windows || {};
  const th = result.thresholds || {};
  const nPass = qc.strictQcPassedReads || 0;
  const prefix = includeBom ? '\uFEFF' : '';

  const rows = [
    ['Metric', 'Value', 'Notes'],
    ['Sample', result.sampleName || 'Sample', ''],
    ['Reference_Length_bp', result.refLength || (result.refSeq ? result.refSeq.length : 0), qc.perfectMdMatchRef ? 'Verified via BAM MD tags' : 'From input'],
    ['sgRNA_20bp', sg.sgrna || result.sgrna || '', `Strand: ${sg.strand || '+'}, PAM: ${sg.pamDisplay || ''}`],
    ['Cut_Site_1based', `${sg.cutAfter1Based || 0}|${(sg.cutAfter1Based || 0) + 1}`, ''],
    ['Target_Window_1based', `${(w.targWs0 || 0) + 1}-${w.targWe0 || 0}`, ''],
    ['Control_Window_1based', `${(w.ctrlWs0 || 0) + 1}-${w.ctrlWe0 || 0}`, 'Internal negative control'],
    ['Raw_FASTQ_Reads', qc.rawFastqReads || 0, ''],
    ['Short_Reads_lt100bp', qc.shortReadsLt100 || 0, 'Primer-dimer check'],
    ['Concatemers_gt_maxlen', qc.concatemersGtMaxlen || 0, `Length > ${th.maxLen ?? 260} bp`],
    ['Low_Quality_Reads_lt_minQ', qc.lowQualityReadsLtMinQ || 0, `Mean Q < ${Number(th.minReadQ ?? 25).toFixed(1)}`],
    ['Primary_BAM_Reads', qc.primaryBamReads || 0, `Total BAM records: ${qc.totalBamRecords || 0}`],
    [
      'Strict_QC_Passed_Reads',
      nPass,
      `Full-length, ReadQ>=${Number(th.minReadQ ?? 25).toFixed(1)}, WinMinQ>=${th.minWinQ ?? 20}`
    ],
    ['WT_Reads', m.wtReads || 0, `${Number(m.wtPct || 0).toFixed(2)}%`],
    ['Edited_Reads', m.editedReads || 0, `${Number(m.editingPct || 0).toFixed(2)}%`],
    ['Frameshift_Reads', m.frameshiftReads || 0, `${Number(m.frameshiftPct || 0).toFixed(2)}%`],
    ['In_frame_Reads', m.inFrameReads || 0, `${Number(m.inFramePct || 0).toFixed(2)}%`],
    ['Control_Window_Noise_Reads', m.controlNoiseReads || 0, `${Number(m.controlNoisePct || 0).toFixed(2)}%`]
  ];

  if (negCtrlAssay && negCtrlAssay.assayId !== result.assayId) {
    const bgPct = Number(negCtrlAssay.editingMetrics?.editingPct || 0);
    const netPct = computeNetEditing(m.editingPct, bgPct);
    rows.push([
      'Net_Editing_After_NegCtrl_Pct',
      `${netPct.toFixed(2)}%`,
      `Subtracted WT control ${negCtrlAssay.sampleName} (${bgPct.toFixed(2)}%)`
    ]);
  }

  return `${prefix}${rows.map(toCsvLine).join('\r\n')}\r\n`;
}

export function formatTopAllelesCsv(result, { includeBom = true } = {}) {
  const w = result.windows || {};
  const winLabel = `${(w.dispWs0 || 0) + 1}-${w.dispWe0 || 0}`;
  const prefix = includeBom ? '\uFEFF' : '';

  const rows = [
    ['Rank', 'Window_1based', 'Aligned_Grid_Seq', 'Canonical_Allele_Seq', 'Net_Indel_bp', 'Class', 'Read_Count', 'Percentage']
  ];

  for (const a of result.topAlleles || []) {
    rows.push([
      a.rank,
      winLabel,
      a.alignedGridSeq,
      a.canonicalAlleleSeq,
      a.netIndelBp,
      a.class,
      a.count,
      Number(a.percentage || 0).toFixed(2)
    ]);
  }

  return `${prefix}${rows.map(toCsvLine).join('\r\n')}\r\n`;
}

export function formatBatchSummaryCsv(results, { negCtrlAssayId = null, isCodingExon = true, includeBom = true } = {}) {
  const list = Array.isArray(results) ? results : [];
  const negCtrl = negCtrlAssayId ? list.find((r) => r.assayId === negCtrlAssayId) : null;
  const bgPct = negCtrl ? Number(negCtrl.editingMetrics?.editingPct || 0) : 0;
  const prefix = includeBom ? '\uFEFF' : '';

  const header = [
    'Sample',
    'Raw_Reads',
    'Strict_QC_Reads',
    'Pass_Rate_Pct',
    'Total_Editing_Pct',
    ...(negCtrl ? ['Net_Editing_Pct', 'Neg_Control_Sample'] : []),
    ...(isCodingExon ? ['Frameshift_Pct', 'In_frame_Pct'] : []),
    'WT_Pct',
    'Control_Noise_Pct',
    'Peak_Indel_Rate_Pct',
    'Peak_Pos_bp',
    'Top_Allele_1',
    'Called_Genotype'
  ];

  const rows = [header];
  for (const r of list) {
    const qc = r.qcSummary || {};
    const m = r.editingMetrics || {};
    const top1 = r.topAlleles?.[0];
    const top1Label = top1 ? `${top1.netIndelBp === 0 ? 'WT' : `${top1.netIndelBp}bp`} (${Number(top1.percentage || 0).toFixed(1)}%)` : '-';
    const netPct = computeNetEditing(m.editingPct, bgPct);
    rows.push([
      r.sampleName || r.name || 'Sample',
      qc.rawFastqReads || 0,
      qc.strictQcPassedReads || 0,
      Number(qc.passRatePct || 0).toFixed(2),
      Number(m.editingPct || 0).toFixed(2),
      ...(negCtrl ? [netPct.toFixed(2), negCtrl.sampleName || negCtrl.name || ''] : []),
      ...(isCodingExon ? [Number(m.frameshiftPct || 0).toFixed(2), Number(m.inFramePct || 0).toFixed(2)] : []),
      Number(m.wtPct || 0).toFixed(2),
      Number(m.controlNoisePct || 0).toFixed(2),
      Number(m.peakIndelRatePct || 0).toFixed(1),
      m.peakIndelPos1 || 1,
      top1Label,
      r.calledGenotypeSummary || ''
    ]);
  }

  return `${prefix}${rows.map(toCsvLine).join('\r\n')}\r\n`;
}
