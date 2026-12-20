import { classifyIndel, computeAnalysisWindows, findSgRnaAndCut, loadReferenceText } from './bam.js';

function roundPct(numerator, denominator) {
  if (!denominator) return 0;
  return Math.round((numerator / denominator) * 100 * 100) / 100;
}

function toNum(value, fallback = 0) {
  const n = Number(String(value ?? '').replace(/,/g, '').replace(/%/g, '').trim());
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Parse a tab-separated text table emitted by CRISPResso2.
 */
export function parseTabTable(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];
  const headers = lines[0].split('\t').map((h) => h.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split('\t');
    const row = {};
    for (let j = 0; j < headers.length; j += 1) {
      row[headers[j]] = (cols[j] ?? '').trim();
    }
    rows.push(row);
  }
  return rows;
}

/**
 * Parse CRISPResso_quantification_of_editing_frequency.txt (TSV).
 * Handles both standard NHEJ mode and HDR (-e) mode output tables.
 */
export function parseCrispresso2QuantificationTable(tsvText) {
  const rows = parseTabTable(tsvText);
  if (rows.length === 0) {
    throw new Error('CRISPResso2 统计表为空或格式无效');
  }

  let totalReads = 0;
  let alignedReads = 0;
  let unmodifiedReads = 0;
  let modifiedReads = 0;
  let discardedReads = 0;
  let hdrReads = 0;
  let nhejReads = 0;
  let hasHdrRow = false;

  // Prefer Reference row for overall WT/Indel, plus aggregate HDR/NHEJ rows when present
  const refRow =
    rows.find((r) => String(r.Amplicon || '').toLowerCase() === 'reference') || rows[0];
  const hdrRow = rows.find((r) => String(r.Amplicon || '').toLowerCase() === 'hdr');

  totalReads = toNum(refRow.Reads_in_input || refRow.Reads_total || refRow.Reads_aligned_all_amplicons, 0);
  alignedReads = toNum(refRow.Reads_aligned_all_amplicons || refRow.Reads_aligned, 0);
  unmodifiedReads = toNum(refRow.Unmodified, 0);
  modifiedReads = toNum(refRow.Modified, 0);
  discardedReads = toNum(refRow.Discarded, Math.max(0, totalReads - alignedReads));

  if (hdrRow) {
    hasHdrRow = true;
    hdrReads = toNum(hdrRow.Reads_aligned, 0);
    // In HDR mode, modified reads on Reference represent NHEJ/imperfect events
    nhejReads = modifiedReads;
    if (alignedReads <= 0) {
      alignedReads = toNum(refRow.Reads_aligned, 0) + hdrReads;
    }
  } else {
    nhejReads = modifiedReads;
  }

  if (alignedReads <= 0 && unmodifiedReads + modifiedReads + hdrReads > 0) {
    alignedReads = unmodifiedReads + modifiedReads + hdrReads;
  }
  if (totalReads <= 0) {
    totalReads = alignedReads + discardedReads;
  }

  return {
    rows,
    hasHdrRow,
    totalReads: Math.round(totalReads),
    alignedReads: Math.round(alignedReads),
    discardedReads: Math.round(discardedReads),
    unmodifiedReads: Math.round(unmodifiedReads),
    modifiedReads: Math.round(modifiedReads),
    hdrReads: Math.round(hdrReads),
    nhejReads: Math.round(nhejReads)
  };
}

/**
 * Parse Alleles_frequency_table*.txt emitted by CRISPResso2.
 */
export function parseCrispresso2AllelesTable(
  tsvText,
  { maxAlleles = 25, minPct = 0 } = {}
) {
  const rows = parseTabTable(tsvText);
  const parsed = [];
  const indelSizeCounts = new Map();
  let frameshiftReads = 0;
  let inFrameReads = 0;
  let wtReads = 0;
  let hdrReadsFromAlleles = 0;
  let subOnlyReads = 0;

  for (const row of rows) {
    const alignedSeq = String(row.Aligned_Sequence || '').trim().toUpperCase();
    const refSeq = String(row.Reference_Sequence || '').trim().toUpperCase();
    const refName = String(row.Reference_Name || 'Reference').trim();
    const nIns = Math.round(toNum(row.n_inserted, 0));
    const nDel = Math.round(toNum(row.n_deleted, 0));
    const nMut = Math.round(toNum(row.n_mutated, 0));
    const count = Math.round(toNum(row['#Reads'] ?? row.Reads ?? row.Read_Count, 0));
    const pct = toNum(row['%Reads'] ?? row.Percentage, 0);
    const unmodifiedFlag = String(row.Unmodified || '').toLowerCase() === 'true';

    if (count <= 0) continue;
    if (minPct > 0 && pct < minPct) continue;

    const netIndelBp = nIns - nDel;
    const isHdr = refName.toLowerCase() === 'hdr';
    let cls = 'WT';
    if (isHdr) {
      cls = 'HDR';
      hdrReadsFromAlleles += count;
    } else if (netIndelBp !== 0) {
      cls = classifyIndel(netIndelBp);
      if (cls === 'FS') frameshiftReads += count;
      else if (cls === 'IF') inFrameReads += count;
    } else if (unmodifiedFlag || (nIns === 0 && nDel === 0 && nMut === 0)) {
      cls = 'WT';
      wtReads += count;
    } else if (nMut > 0) {
      cls = 'SUB';
      subOnlyReads += count;
    } else {
      cls = 'WT';
      wtReads += count;
    }

    indelSizeCounts.set(netIndelBp, (indelSizeCounts.get(netIndelBp) || 0) + count);

    parsed.push({
      alignedGridSeq: alignedSeq || refSeq,
      canonicalAlleleSeq: alignedSeq || refSeq,
      referenceName: refName,
      netIndelBp,
      nInserted: nIns,
      nDeleted: nDel,
      nMutated: nMut,
      class: cls,
      insertions: [],
      count,
      percentage: Math.round(pct * 100) / 100
    });
  }

  parsed.sort((a, b) => b.count - a.count);
  const topAlleles = parsed.slice(0, maxAlleles).map((a, idx) => ({
    rank: idx + 1,
    ...a
  }));

  const indelSizeDistribution = {};
  for (const [sz, cnt] of Array.from(indelSizeCounts.entries()).sort((a, b) => a[0] - b[0])) {
    indelSizeDistribution[String(sz)] = cnt;
  }

  return {
    topAlleles,
    totalAlleleReads: parsed.reduce((sum, a) => sum + a.count, 0),
    wtReads,
    frameshiftReads,
    inFrameReads,
    hdrReadsFromAlleles,
    subOnlyReads,
    indelSizeDistribution
  };
}

/**
 * Convert CRISPResso2 TSV output files into the unified Lab Assistant assay payload
 * consumed by renderCrisprReportSvg, batch comparison charts, and mobile read-only view.
 */
export function parseCrispresso2ResultToAssayPayload({
  sampleName = 'Sample',
  refSeq,
  sgrna,
  expectedHdrSeq = '',
  quantTsv,
  allelesTsv = '',
  isCodingExon = true,
  minReadQ = 20,
  edgeMaskBp = 0
}) {
  const ref = loadReferenceText(refSeq);
  let sgInfo = null;
  try {
    sgInfo = findSgRnaAndCut(ref, sgrna);
  } catch {
    const cleanSg = String(sgrna || '').trim().toUpperCase();
    sgInfo = {
      strand: '+',
      sgrna: cleanSg,
      protoStart0: 0,
      protoEnd0: cleanSg.length,
      pamStart0: cleanSg.length,
      pamEnd0: cleanSg.length + 3,
      pamDisplay: '---',
      cutAfter1Based: Math.round(ref.length / 2)
    };
  }
  const windows = computeAnalysisWindows(ref.length, sgInfo.cutAfter1Based);

  const quant = parseCrispresso2QuantificationTable(quantTsv);
  const alleleStats = allelesTsv
    ? parseCrispresso2AllelesTable(allelesTsv, { maxAlleles: 25, minPct: 0 })
    : {
        topAlleles: [],
        totalAlleleReads: 0,
        wtReads: 0,
        frameshiftReads: 0,
        inFrameReads: 0,
        hdrReadsFromAlleles: 0,
        subOnlyReads: 0,
        indelSizeDistribution: {}
      };

  const nPass = Math.max(quant.alignedReads, alleleStats.totalAlleleReads);
  const nWt = quant.unmodifiedReads;
  const nHdr = quant.hasHdrRow ? quant.hdrReads : alleleStats.hdrReadsFromAlleles;
  const nEdited = Math.max(0, nPass - nWt);
  const nFs = alleleStats.frameshiftReads;
  const nIf = alleleStats.inFrameReads;

  const editingPct = roundPct(nEdited, nPass);
  const wtPct = roundPct(nWt, nPass);
  const frameshiftPct = roundPct(nFs, nPass);
  const inFramePct = roundPct(nIf, nPass);
  const hdrPct = roundPct(nHdr, nPass);
  const nhejReads = Math.max(0, nEdited - nHdr);
  const nhejPct = roundPct(nhejReads, nPass);

  let calledGenotypeSummary = 'Uncalled (0 reads)';
  if (nPass > 0) {
    if (nHdr > 0 || String(expectedHdrSeq || '').trim()) {
      calledGenotypeSummary = `HDR ${hdrPct.toFixed(1)}% / NHEJ ${nhejPct.toFixed(1)}% (WT ${wtPct.toFixed(1)}%)`;
    } else if (editingPct < 5) {
      calledGenotypeSummary = `WT (${wtPct.toFixed(1)}%)`;
    } else if (isCodingExon) {
      calledGenotypeSummary = `Edited ${editingPct.toFixed(1)}% (FS ${frameshiftPct.toFixed(1)}% / IF ${inFramePct.toFixed(1)}%)`;
    } else {
      calledGenotypeSummary = `Edited ${editingPct.toFixed(1)}% (WT ${wtPct.toFixed(1)}%)`;
    }
  }

  return {
    engine: 'crispresso2',
    sampleName: String(sampleName || 'Sample').trim() || 'Sample',
    refSeq: ref,
    refLength: ref.length,
    sgrna: sgInfo.sgrna,
    isCodingExon: Boolean(isCodingExon),
    thresholds: {
      minReadQ: Number(minReadQ) || 20,
      minWinQ: Number(minReadQ) || 20,
      maxLen: ref.length + 100,
      edgeMaskBp: Math.max(0, Math.round(Number(edgeMaskBp) || 0))
    },
    sgInfo,
    windows,
    qcSummary: {
      rawFastqReads: quant.totalReads,
      shortReadsLt100: 0,
      concatemersGtMaxlen: 0,
      lowQualityReadsLtMinQ: quant.discardedReads,
      primaryBamReads: quant.alignedReads,
      totalBamRecords: quant.totalReads,
      strictQcPassedReads: nPass,
      passRatePct: roundPct(nPass, quant.totalReads),
      perfectMdCount: 0,
      perfectMdMatchRef: false
    },
    editingMetrics: {
      wtReads: nWt,
      wtPct,
      editedReads: nEdited,
      editingPct,
      frameshiftReads: nFs,
      frameshiftPct,
      inFrameReads: nIf,
      inFramePct,
      controlNoiseReads: 0,
      controlNoisePct: 0,
      peakIndelRatePct: editingPct,
      peakIndelPos1: sgInfo.cutAfter1Based
    },
    hdrMetrics: {
      enabled: Boolean(String(expectedHdrSeq || '').trim() || quant.hasHdrRow),
      expectedHdrSeq: String(expectedHdrSeq || '').trim().toUpperCase(),
      hdrReads: nHdr,
      hdrPct,
      nhejReads,
      nhejPct
    },
    perBaseRates: new Array(ref.length).fill(0),
    indelSizeDistribution: alleleStats.indelSizeDistribution,
    topAlleles: alleleStats.topAlleles,
    calledGenotypeSummary
  };
}

/**
 * Compute a safe default edge-mask length for Nanopore amplicons.
 * Matches nCRISPResso2 recommendation for long amplicons while keeping short amplicons intact.
 */
export function suggestNanoporeEdgeMaskBp(refLen) {
  const len = Number(refLen || 0);
  if (len >= 500) return 100;
  if (len >= 320) return 40;
  if (len >= 180) return 20;
  return 0;
}

/**
 * Generate a copy-ready CRISPResso2 command preview string.
 */
export function buildCrispresso2CommandPreview({
  fastqPath = '<sample.fastq.gz>',
  refSeq = '<AMPLICON_SEQ>',
  sgrna = '<SGRNA_20BP>',
  expectedHdrSeq = '',
  minBpQualityOrN = 20,
  nProcesses = 4,
  outputDir = '<output_dir>',
  extraArgs = ''
} = {}) {
  const parts = [
    'CRISPResso',
    `--fastq_r1 "${fastqPath}"`,
    `--amplicon_seq "${String(refSeq || '').trim().slice(0, 48)}${String(refSeq || '').trim().length > 48 ? '...' : ''}"`,
    `--guide_seq "${String(sgrna || '').trim()}"`,
    `--min_bp_quality_or_N ${Number(minBpQualityOrN) || 20}`,
    '--exclude_bp_from_left 0',
    '--exclude_bp_from_right 0',
    `--n_processes ${Math.max(1, Math.round(Number(nProcesses) || 4))}`,
    `--output_folder "${outputDir}"`
  ];
  if (String(expectedHdrSeq || '').trim()) {
    const hdr = String(expectedHdrSeq || '').trim();
    parts.push(`--expected_hdr_amplicon_seq "${hdr.slice(0, 48)}${hdr.length > 48 ? '...' : ''}"`);
  }
  if (String(extraArgs || '').trim()) {
    parts.push(String(extraArgs).trim());
  }
  return parts.join(' \\\n  ');
}

/**
 * Copy-ready WSL2 + Miniforge + CRISPResso2 installation script for Windows users.
 */
export function buildCrispresso2WslInstallScript({ envName = 'crispresso2' } = {}) {
  return [
    '# 1) 在 Windows「管理员 PowerShell」中安装 WSL2（Ubuntu，已安装可跳过）',
    'wsl --install -d Ubuntu',
    '',
    '# 2) 重启后打开 Ubuntu 终端，粘贴以下命令安装 Miniforge 与 CRISPResso2',
    'sudo apt-get update && sudo apt-get install -y curl bzip2 ca-certificates',
    'curl -fsSL "https://github.com/conda-forge/miniforge/releases/latest/download/Miniforge3-Linux-$(uname -m).sh" -o /tmp/miniforge.sh',
    'bash /tmp/miniforge.sh -b -p "$HOME/miniforge3"',
    'rm -f /tmp/miniforge.sh',
    '"$HOME/miniforge3/bin/conda" init bash',
    'source "$HOME/.bashrc"',
    `conda create -n ${envName} -c bioconda -c conda-forge crispresso2 python=3.10 -y`,
    `conda activate ${envName}`,
    'CRISPResso --version',
    '',
    `# 完成后回到「湿实验助手」桌面端，点击「检测 WSL2 环境」即可自动识别！`
  ].join('\n');
}

/**
 * Copy-ready macOS (Apple Silicon arm64 & Intel x86_64) Miniforge + CRISPResso2 installation script.
 */
export function buildCrispresso2MacInstallScript({ envName = 'crispresso2' } = {}) {
  return [
    '# 在 macOS「终端 (Terminal)」中粘贴执行（同时支持 Apple Silicon M 系列与 Intel Mac）',
    'set -e',
    'ARCH="$(uname -m)"',
    'if ! command -v conda >/dev/null 2>&1; then',
    '  curl -fsSL "https://github.com/conda-forge/miniforge/releases/latest/download/Miniforge3-MacOSX-${ARCH}.sh" -o /tmp/miniforge-mac.sh',
    '  bash /tmp/miniforge-mac.sh -b -p "$HOME/miniforge3"',
    '  rm -f /tmp/miniforge-mac.sh',
    '  "$HOME/miniforge3/bin/conda" init zsh bash',
    '  export PATH="$HOME/miniforge3/bin:$PATH"',
    'fi',
    'eval "$(conda shell.bash hook)"',
    `if ! conda create -n ${envName} -c bioconda -c conda-forge crispresso2 python=3.10 -y; then`,
    '  echo "原生 arm64 依赖安装失败，自动切换 Rosetta (osx-64) 模式重试..."',
    `  CONDA_SUBDIR=osx-64 conda create -n ${envName} -c bioconda -c conda-forge crispresso2 python=3.10 -y`,
    `  conda run -n ${envName} conda config --env --set subdir osx-64`,
    'fi',
    `conda activate ${envName}`,
    'CRISPResso --version',
    '',
    '# 完成后打开「湿实验助手」Mac 版，点击「检测本地环境」即可自动识别！'
  ].join('\n');
}
