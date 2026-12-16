/**
 * Flat-directory & nested-directory batch matcher for Nanopore amplicon sequencing.
 * Handles sequencing delivery files placed flat in a single folder, e.g.:
 *   SampleA_TSM..._A01.ref.sort.bam
 *   SampleA_TSM..._A01.fastq (or .fastq.gz)
 *   SampleA_TSM..._A01.1.seq (or .seq / .fasta)
 */

function fileBaseName(fileEntry) {
  const raw =
    typeof fileEntry === 'string'
      ? fileEntry
      : fileEntry?.webkitRelativePath || fileEntry?.name || '';
  const parts = raw.split(/[\\/]/);
  return parts[parts.length - 1] || '';
}

function classifySequencingFile(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.bai') || lower.endsWith('.csi') || lower.startsWith('.')) {
    return { kind: 'ignored', stem: fileName };
  }
  if (lower.endsWith('.ref.sort.bam')) {
    return { kind: 'bam', stem: fileName.slice(0, -'.ref.sort.bam'.length) };
  }
  if (lower.endsWith('.sort.bam')) {
    return { kind: 'bam', stem: fileName.slice(0, -'.sort.bam'.length) };
  }
  if (lower.endsWith('.bam')) {
    return { kind: 'bam', stem: fileName.slice(0, -'.bam'.length) };
  }
  if (lower.endsWith('.fastq.gz')) {
    return { kind: 'fastq', stem: fileName.slice(0, -'.fastq.gz'.length) };
  }
  if (lower.endsWith('.fq.gz')) {
    return { kind: 'fastq', stem: fileName.slice(0, -'.fq.gz'.length) };
  }
  if (lower.endsWith('.fastq')) {
    return { kind: 'fastq', stem: fileName.slice(0, -'.fastq'.length) };
  }
  if (lower.endsWith('.fq')) {
    return { kind: 'fastq', stem: fileName.slice(0, -'.fq'.length) };
  }
  const seqMatch = fileName.match(/^(.+?)(?:\.\d+)?\.(seq|fasta|fa|fna)$/i);
  if (seqMatch) {
    return { kind: 'seq', stem: seqMatch[1] };
  }
  return { kind: 'ignored', stem: fileName };
}

function deriveShortName(stem) {
  const tsmIdx = stem.indexOf('_TSM');
  if (tsmIdx > 0) {
    const prefix = stem.slice(0, tsmIdx);
    const wellMatch = stem.match(/_([A-H]\d{2})$/i);
    return {
      prefix,
      well: wellMatch ? wellMatch[1].toUpperCase() : ''
    };
  }
  return { prefix: stem, well: '' };
}

export function matchFlatBatchFiles(fileEntries = []) {
  const groups = new Map();
  const seqFiles = [];
  const ignored = [];

  for (const entry of fileEntries) {
    const name = fileBaseName(entry);
    if (!name) continue;
    const { kind, stem } = classifySequencingFile(name);
    if (kind === 'ignored') {
      ignored.push({ name, file: entry });
      continue;
    }
    if (kind === 'seq') {
      seqFiles.push({ name, stem, file: entry });
    }
    if (!groups.has(stem)) {
      groups.set(stem, { stem, bam: null, fastq: null, seq: null });
    }
    const g = groups.get(stem);
    if (!g[kind]) {
      g[kind] = entry;
    }
  }

  const matched = [];
  const incomplete = [];

  for (const g of Array.from(groups.values()).sort((a, b) => a.stem.localeCompare(b.stem))) {
    if (g.bam && g.fastq) {
      matched.push(g);
    } else if (g.bam || g.fastq) {
      incomplete.push({
        stem: g.stem,
        hasBam: Boolean(g.bam),
        hasFastq: Boolean(g.fastq),
        hasSeq: Boolean(g.seq),
        missing: !g.bam ? '.bam' : '.fastq'
      });
    }
  }

  // Assign clean, collision-free sample names
  const prefixCounts = new Map();
  for (const m of matched) {
    const { prefix } = deriveShortName(m.stem);
    prefixCounts.set(prefix, (prefixCounts.get(prefix) || 0) + 1);
  }

  const usedNames = new Map();
  for (const m of matched) {
    const { prefix, well } = deriveShortName(m.stem);
    let candidate = prefix;
    if ((prefixCounts.get(prefix) || 0) > 1) {
      candidate = well ? `${prefix}_${well}` : m.stem;
    }
    const seenCount = usedNames.get(candidate) || 0;
    usedNames.set(candidate, seenCount + 1);
    m.sampleName = seenCount > 0 ? `${candidate}_${seenCount + 1}` : candidate;
  }

  return {
    matched,
    incomplete,
    sharedSeqFile: seqFiles.length === 1 ? seqFiles[0].file : null,
    seqFilesCount: seqFiles.length,
    ignored
  };
}

export function computeNetEditing(editingPct, negCtrlNoisePct = 0) {
  const raw = Number(editingPct || 0) - Number(negCtrlNoisePct || 0);
  return Math.max(0, Math.round(raw * 100) / 100);
}

export function summarizeBatchResults(assays, { negCtrlAssayId = null, isCodingExon = true } = {}) {
  const list = Array.isArray(assays) ? assays : [];
  const negCtrl = negCtrlAssayId ? list.find((a) => a.assayId === negCtrlAssayId) : null;
  const baselineNoisePct = negCtrl ? Number(negCtrl.editingMetrics?.editingPct || 0) : 0;

  return {
    negCtrlAssayId: negCtrl ? negCtrl.assayId : null,
    negCtrlSampleName: negCtrl ? negCtrl.sampleName : null,
    baselineNoisePct,
    isCodingExon: Boolean(isCodingExon),
    rows: list.map((a) => {
      const m = a.editingMetrics || {};
      const qc = a.qcSummary || {};
      const isNegCtrl = negCtrl && a.assayId === negCtrl.assayId;
      return {
        assayId: a.assayId,
        sampleName: a.sampleName || a.name,
        passedReads: qc.strictQcPassedReads || 0,
        rawReads: qc.rawFastqReads || 0,
        editingPct: m.editingPct || 0,
        netEditingPct: negCtrl ? computeNetEditing(m.editingPct, baselineNoisePct) : m.editingPct || 0,
        frameshiftPct: m.frameshiftPct || 0,
        inFramePct: m.inFramePct || 0,
        wtPct: m.wtPct || 0,
        controlNoisePct: m.controlNoisePct || 0,
        isNegCtrl: Boolean(isNegCtrl)
      };
    })
  };
}
