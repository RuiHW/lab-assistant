import { decompressBgzf, decompressGzipBlock, isGzipBytes } from './bgzf.js';

export const NT_TABLE = '=ACMGRSVTWYHKDBN';
export const CIGAR_OPS = 'MIDNSHP=X';

const COMPLEMENT_MAP = {
  A: 'T',
  T: 'A',
  C: 'G',
  G: 'C',
  N: 'N',
  a: 't',
  t: 'a',
  c: 'g',
  g: 'c',
  n: 'n'
};

// Precompute 10^(-Q/10) probability-space error lookup for Q in [-5, 100]
const ERR_OFFSET = 5;
const POW10_ERR_LUT = new Float64Array(106);
for (let i = 0; i < POW10_ERR_LUT.length; i += 1) {
  const q = i - ERR_OFFSET;
  POW10_ERR_LUT[i] = 10 ** (-q / 10);
}

const textDecoder = new TextDecoder('utf-8');

export function revcomp(seq) {
  const s = String(seq || '');
  let out = '';
  for (let i = s.length - 1; i >= 0; i -= 1) {
    const ch = s[i];
    out += COMPLEMENT_MAP[ch] || ch;
  }
  return out;
}

export function loadReferenceText(rawInput) {
  const lines = String(rawInput || '').split(/\r?\n/);
  const parts = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('>')) continue;
    parts.push(trimmed.replace(/\s+/g, ''));
  }
  const clean = parts.join('').toUpperCase();
  if (!clean || clean.length < 40) {
    throw new Error('参考扩增子序列为空或长度不足（至少 40 bp）');
  }
  if (/[^ACGTN]/.test(clean)) {
    throw new Error('参考序列包含非法碱基字符，仅支持 A/C/G/T/N');
  }
  return clean;
}

export function findSgRnaAndCut(refInput, sgrnaInput) {
  const ref = String(refInput || '').trim().toUpperCase();
  const sg = String(sgrnaInput || '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
  if (!sg || sg.length < 15 || /[^ACGTN]/.test(sg)) {
    throw new Error('请输入有效的 sgRNA 序列（仅支持 A/C/G/T/N，至少 15 nt）');
  }

  const sg20 =
    sg.length === 23 && (sg.endsWith('GG') || sg.endsWith('AG')) ? sg.slice(0, 20) : sg;

  const idxPlus = ref.indexOf(sg20);
  if (idxPlus !== -1) {
    const pamStart0 = idxPlus + sg20.length;
    const pamEnd0 = pamStart0 + 3;
    const pamDisplay = ref.slice(pamStart0, pamEnd0) || '---';
    const cutAfter1Based = idxPlus + sg20.length - 3;
    return {
      strand: '+',
      sgrna: sg20,
      protoStart0: idxPlus,
      protoEnd0: idxPlus + sg20.length,
      pamStart0,
      pamEnd0,
      pamDisplay,
      cutAfter1Based
    };
  }

  const rcSg = revcomp(sg20);
  const idxMinus = ref.indexOf(rcSg);
  if (idxMinus !== -1) {
    const pamStart0 = Math.max(0, idxMinus - 3);
    const pamEnd0 = idxMinus;
    const pamSeq = ref.slice(pamStart0, pamEnd0);
    const pamRc = revcomp(pamSeq);
    const cutAfter1Based = idxMinus + 3;
    return {
      strand: '-',
      sgrna: sg20,
      protoStart0: idxMinus,
      protoEnd0: idxMinus + sg20.length,
      pamStart0,
      pamEnd0,
      pamDisplay: pamSeq ? `${pamSeq} (${pamRc} on -)` : '---',
      cutAfter1Based
    };
  }

  throw new Error(`在参考扩增子正链与反链均未找到 sgRNA 序列 '${sg20}'`);
}

export function computeAnalysisWindows(refLen, cutAfter1Based) {
  const targWs0 = Math.max(20, cutAfter1Based - 20);
  const targWe0 = Math.min(refLen - 20, cutAfter1Based + 11);
  const dispWs0 = Math.max(20, cutAfter1Based - 25);
  const dispWe0 = Math.min(refLen - 20, cutAfter1Based + 16);

  let ctrlWs0 = 30;
  let ctrlWe0 = 61;
  if (!(ctrlWe0 <= targWs0 - 5 || ctrlWs0 >= targWe0 + 5)) {
    ctrlWs0 = Math.max(20, refLen - 61);
    ctrlWe0 = Math.min(refLen - 20, ctrlWs0 + 31);
  }
  return {
    targWs0,
    targWe0,
    dispWs0,
    dispWe0,
    ctrlWs0,
    ctrlWe0
  };
}

export function parseFastqText(fastqText, minReadQ = 25.0) {
  const reads = new Map();
  const stats = {
    totalFastq: 0,
    shortLt100: 0,
    concatGt300: 0,
    qLt20: 0,
    qLt25: 0,
    qLtMinReadQ: 0
  };

  const raw = String(fastqText || '');
  const lines = raw.split(/\r?\n/);
  let i = 0;

  while (i < lines.length) {
    while (i < lines.length && lines[i].trim() === '') i += 1;
    if (i >= lines.length) break;

    const hdr = lines[i].trim();
    const seq = (lines[i + 1] || '').trim();
    const qual = (lines[i + 3] || '').trim();
    i += 4;
    if (!hdr || !seq || !qual) break;

    const sp = hdr.slice(1).trim().split(/\s+/)[0];
    let errSum = 0;
    const qlen = qual.length;
    for (let k = 0; k < qlen; k += 1) {
      const q = qual.charCodeAt(k) - 33;
      const idx = q + ERR_OFFSET;
      errSum += idx >= 0 && idx < POW10_ERR_LUT.length ? POW10_ERR_LUT[idx] : 10 ** (-q / 10);
    }
    const meanErr = errSum / qlen;
    const mq = -10.0 * Math.log10(Math.max(meanErr, 1e-12));

    const slen = seq.length;
    reads.set(sp, [slen, mq]);
    stats.totalFastq += 1;
    if (slen < 100) stats.shortLt100 += 1;
    if (slen > 300) stats.concatGt300 += 1;
    if (mq < 20.0) stats.qLt20 += 1;
    if (mq < 25.0) stats.qLt25 += 1;
    if (mq < minReadQ) stats.qLtMinReadQ += 1;
  }

  return { reads, stats };
}

export function extractWindowState(cigar, seq, qvals, pos, ws0, we0) {
  let rpos = pos;
  let qpos = 0;
  if (rpos > ws0) return null;

  const grid = [];
  let minQ = 99;
  let netIndel = 0;
  const insertions = [];

  for (let ci = 0; ci < cigar.length; ci += 1) {
    const c = cigar[ci];
    const op = CIGAR_OPS[c & 0xf];
    const ln = c >>> 4;

    if (op === 'M' || op === '=' || op === 'X') {
      for (let k = 0; k < ln; k += 1) {
        const rp = rpos + k;
        if (ws0 <= rp && rp < we0) {
          grid.push(seq[qpos + k]);
          const q = qvals[qpos + k];
          if (q < minQ) minQ = q;
        }
      }
      rpos += ln;
      qpos += ln;
    } else if (op === 'I') {
      if (ws0 <= rpos && rpos <= we0) {
        const insSeq = seq.slice(qpos, qpos + ln);
        insertions.push({ pos0: rpos, seq: insSeq });
        for (let k = 0; k < ln; k += 1) {
          const q = qvals[qpos + k];
          if (q < minQ) minQ = q;
        }
        netIndel += ln;
      }
      qpos += ln;
    } else if (op === 'D' || op === 'N') {
      for (let k = 0; k < ln; k += 1) {
        const rp = rpos + k;
        if (ws0 <= rp && rp < we0) {
          grid.push('-');
          netIndel -= 1;
        }
      }
      rpos += ln;
    } else if (op === 'S') {
      qpos += ln;
    }
  }

  if (rpos < we0 || grid.length !== we0 - ws0) {
    return null;
  }

  const alignedGridSeq = grid.join('');
  let canonicalAlleleSeq;
  if (insertions.length === 0) {
    canonicalAlleleSeq = alignedGridSeq;
  } else {
    const parts = grid.slice();
    for (let i = insertions.length - 1; i >= 0; i -= 1) {
      const rel = insertions[i].pos0 - ws0;
      parts.splice(rel, 0, `+${insertions[i].seq}`);
    }
    canonicalAlleleSeq = parts.join('');
  }

  return {
    alignedGridSeq,
    canonicalAlleleSeq,
    netIndel,
    minQ,
    insertions
  };
}

export function classifyIndel(netIndel) {
  if (netIndel === 0) return 'WT';
  if (netIndel % 3 === 0) return 'IF';
  return 'FS';
}

function bytesIncludeAscii(haystack, needleStr) {
  const nLen = needleStr.length + 1; // + '\0'
  if (haystack.length < nLen) return false;
  const end = haystack.length - nLen;
  for (let i = 0; i <= end; i += 1) {
    let match = true;
    for (let j = 0; j < needleStr.length; j += 1) {
      if (haystack[i + j] !== needleStr.charCodeAt(j)) {
        match = false;
        break;
      }
    }
    if (match && haystack[i + needleStr.length] === 0) {
      return true;
    }
  }
  return false;
}

export function parseAndAnalyzeBamBuffer(
  rawBamBytes,
  ref,
  fqReads,
  windows,
  { minReadQ = 25.0, minWinQ = 20, maxLen = ref.length + 27 } = {}
) {
  const raw = rawBamBytes instanceof Uint8Array ? rawBamBytes : new Uint8Array(rawBamBytes || 0);
  if (raw.length < 12 || raw[0] !== 66 || raw[1] !== 65 || raw[2] !== 77 || raw[3] !== 1) {
    throw new Error('无效的 BAM 二进制文件头（缺少 BAM\\x01 魔数）');
  }

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const lText = view.getInt32(4, true);
  let p = 8 + lText;
  const nRef = view.getInt32(p, true);
  p += 4;

  const bamRefs = [];
  for (let i = 0; i < nRef; i += 1) {
    const ln = view.getInt32(p, true);
    p += 4;
    const rnameRef = textDecoder.decode(raw.subarray(p, p + Math.max(0, ln - 1)));
    p += ln;
    const rlenRef = view.getInt32(p, true);
    p += 4;
    bamRefs.push({ name: rnameRef, length: rlenRef });
  }

  const refLen = ref.length;
  const mdNeedle = `MDZ${refLen}`;
  let perfectMdCount = 0;
  let perfectMdMatchRef = false;

  let totalBamRecords = 0;
  let primaryBamRecords = 0;
  let concatGtMaxlen = 0;
  let passedReads = 0;

  const ctrlIndels = new Map();
  const targIndels = new Map();
  const dispAlleles = new Map(); // canonicalKey -> entry
  const outcomeCounts = { WT: 0, FS: 0, IF: 0 };

  const perBaseIndelCounts = new Int32Array(refLen);
  const perBaseCovCounts = new Int32Array(refLen);

  const { targWs0, targWe0, ctrlWs0, ctrlWe0, dispWs0, dispWe0 } = windows;

  while (p < raw.length) {
    if (p + 4 > raw.length) break;
    const bs = view.getInt32(p, true);
    p += 4;
    if (bs <= 0 || p + bs > raw.length) break;

    const recStart = p;
    const recEnd = p + bs;
    p = recEnd;
    totalBamRecords += 1;

    const flag = view.getUint16(recStart + 14, true);
    if ((flag & 0x904) !== 0) continue;
    primaryBamRecords += 1;

    const pos = view.getInt32(recStart + 4, true);
    const lrn = raw[recStart + 8];
    const nc = view.getUint16(recStart + 12, true);
    const lseq = view.getInt32(recStart + 16, true);

    const rname = textDecoder.decode(raw.subarray(recStart + 32, recStart + 32 + Math.max(0, lrn - 1)));
    let off = recStart + 32 + lrn;

    const cigar = new Uint32Array(nc);
    for (let ci = 0; ci < nc; ci += 1) {
      cigar[ci] = view.getUint32(off, true);
      off += 4;
    }

    const seqByteLen = (lseq + 1) >> 1;
    const sb = raw.subarray(off, off + seqByteLen);
    off += seqByteLen;

    const qvals = raw.subarray(off, off + lseq);
    off += lseq;

    const aux = raw.subarray(off, recEnd);

    const seqChars = new Array(lseq);
    for (let i = 0; i < lseq; i += 1) {
      const b = sb[i >> 1];
      seqChars[i] = NT_TABLE[(i & 1) === 0 ? b >> 4 : b & 0xf];
    }
    const seq = seqChars.join('');

    if (nc === 1 && (cigar[0] & 0xf) === 0 && cigar[0] >>> 4 === refLen && pos === 0) {
      if (bytesIncludeAscii(aux, mdNeedle)) {
        perfectMdCount += 1;
        if (seq === ref) {
          perfectMdMatchRef = true;
        }
      }
    }

    const finfo = fqReads.get(rname);
    const flen = finfo ? finfo[0] : lseq;
    const rq = finfo ? finfo[1] : 0.0;

    if (flen > maxLen) {
      concatGtMaxlen += 1;
    }

    let soft = 0;
    let refSpan = 0;
    for (let ci = 0; ci < nc; ci += 1) {
      const op = CIGAR_OPS[cigar[ci] & 0xf];
      const ln = cigar[ci] >>> 4;
      if (op === 'S') soft += ln;
      if (op === 'M' || op === 'D' || op === 'N' || op === '=' || op === 'X') refSpan += ln;
    }
    const rend = pos + refSpan;

    if (rq < minReadQ) continue;
    if (pos > 3 || rend < refLen - 3 || soft > 10 || flen > maxLen) continue;

    const cw = extractWindowState(cigar, seq, qvals, pos, ctrlWs0, ctrlWe0);
    const tw = extractWindowState(cigar, seq, qvals, pos, targWs0, targWe0);
    const dw = extractWindowState(cigar, seq, qvals, pos, dispWs0, dispWe0);
    if (!cw || !tw || !dw) continue;
    if (cw.minQ < minWinQ || tw.minQ < minWinQ) continue;

    passedReads += 1;
    ctrlIndels.set(cw.netIndel, (ctrlIndels.get(cw.netIndel) || 0) + 1);
    targIndels.set(tw.netIndel, (targIndels.get(tw.netIndel) || 0) + 1);
    const cls = classifyIndel(tw.netIndel);
    outcomeCounts[cls] += 1;

    const aKey = `${dw.alignedGridSeq}\u0001${dw.canonicalAlleleSeq}\u0001${tw.netIndel}\u0001${cls}`;
    const existingAllele = dispAlleles.get(aKey);
    if (existingAllele) {
      existingAllele.count += 1;
    } else {
      dispAlleles.set(aKey, {
        alignedGridSeq: dw.alignedGridSeq,
        canonicalAlleleSeq: dw.canonicalAlleleSeq,
        netIndelBp: tw.netIndel,
        class: cls,
        insertions: dw.insertions,
        count: 1
      });
    }

    // Per-base indel profile across full amplicon
    let rpos = pos;
    const readDel = new Uint8Array(refLen);
    const readIns = new Uint8Array(refLen);
    const readCov = new Uint8Array(refLen);

    for (let ci = 0; ci < nc; ci += 1) {
      const op = CIGAR_OPS[cigar[ci] & 0xf];
      const ln = cigar[ci] >>> 4;
      if (op === 'M' || op === '=' || op === 'X') {
        const start = Math.max(0, rpos);
        const stop = Math.min(refLen, rpos + ln);
        for (let k = start; k < stop; k += 1) {
          readCov[k] = 1;
        }
        rpos += ln;
      } else if (op === 'I') {
        const idxI = Math.min(Math.max(rpos, 0), refLen - 1);
        readIns[idxI] = 1;
      } else if (op === 'D' || op === 'N') {
        const start = Math.max(0, rpos);
        const stop = Math.min(refLen, rpos + ln);
        for (let k = start; k < stop; k += 1) {
          readCov[k] = 1;
          readDel[k] = 1;
        }
        rpos += ln;
      }
    }

    for (let i = 0; i < refLen; i += 1) {
      if (readCov[i]) {
        perBaseCovCounts[i] += 1;
        if (readDel[i] || readIns[i]) {
          perBaseIndelCounts[i] += 1;
        }
      }
    }
  }

  const perBaseRates = new Array(refLen);
  for (let i = 0; i < refLen; i += 1) {
    perBaseRates[i] =
      perBaseCovCounts[i] > 0
        ? Math.round((perBaseIndelCounts[i] / perBaseCovCounts[i]) * 100 * 10000) / 10000
        : 0.0;
  }

  return {
    bamRefs,
    perfectMdCount,
    perfectMdMatchRef,
    totalBamRecords,
    primaryBamRecords,
    concatGtMaxlen,
    passedReads,
    ctrlIndels,
    targIndels,
    dispAlleles,
    outcomeCounts,
    perBaseRates
  };
}

function roundPct(numerator, denominator) {
  if (!denominator) return 0;
  return Math.round((numerator / denominator) * 100 * 100) / 100;
}

export async function analyzeCrisprSample({
  bamBytes,
  fastqText = '',
  fastqBytes = null,
  refSeq,
  sgrna,
  sampleName = 'Sample',
  minReadQ = 25.0,
  minWinQ = 20,
  maxLen = null,
  isCodingExon = true
}) {
  if (!bamBytes || (bamBytes.byteLength ?? bamBytes.length ?? 0) === 0) {
    throw new Error('缺少 .bam 比对文件数据');
  }
  const ref = loadReferenceText(refSeq);
  const sgInfo = findSgRnaAndCut(ref, sgrna);
  const windows = computeAnalysisWindows(ref.length, sgInfo.cutAfter1Based);

  const parsedMinReadQ = Number.isFinite(Number(minReadQ)) ? Number(minReadQ) : 25.0;
  const parsedMinWinQ = Number.isFinite(Number(minWinQ)) ? Number(minWinQ) : 20;
  const parsedMaxLen =
    maxLen !== null && maxLen !== undefined && maxLen !== '' && Number(maxLen) > 0
      ? Math.round(Number(maxLen))
      : ref.length + 27;

  let resolvedFastqText = fastqText;
  if (!resolvedFastqText && fastqBytes) {
    const fqUint = fastqBytes instanceof Uint8Array ? fastqBytes : new Uint8Array(fastqBytes);
    const plainFqBytes = isGzipBytes(fqUint) ? await decompressGzipBlock(fqUint) : fqUint;
    resolvedFastqText = textDecoder.decode(plainFqBytes);
  }
  if (!resolvedFastqText || !resolvedFastqText.trim()) {
    throw new Error('缺少 .fastq 原始测序文件数据');
  }

  const { reads: fqReads, stats: fqStats } = parseFastqText(resolvedFastqText, parsedMinReadQ);
  const rawBam = await decompressBgzf(bamBytes);
  const bamRes = parseAndAnalyzeBamBuffer(rawBam, ref, fqReads, windows, {
    minReadQ: parsedMinReadQ,
    minWinQ: parsedMinWinQ,
    maxLen: parsedMaxLen
  });

  const nPass = bamRes.passedReads;
  const nWt = bamRes.outcomeCounts.WT;
  const nFs = bamRes.outcomeCounts.FS;
  const nIf = bamRes.outcomeCounts.IF;
  const nEdited = nPass - nWt;
  const ctrlWt = bamRes.ctrlIndels.get(0) || 0;
  const ctrlNoiseReads = nPass - ctrlWt;

  const indelSizeDistribution = {};
  for (const [sz, cnt] of Array.from(bamRes.targIndels.entries()).sort((a, b) => a[0] - b[0])) {
    indelSizeDistribution[String(sz)] = cnt;
  }

  // Sort stable by count desc to preserve BAM traversal order on ties (matching Python Counter.most_common)
  const sortedAlleles = Array.from(bamRes.dispAlleles.values()).sort((a, b) => b.count - a.count);
  const topAlleles = sortedAlleles.slice(0, 25).map((item, idx) => ({
    rank: idx + 1,
    alignedGridSeq: item.alignedGridSeq,
    canonicalAlleleSeq: item.canonicalAlleleSeq,
    netIndelBp: item.netIndelBp,
    class: item.class,
    insertions: item.insertions,
    count: item.count,
    percentage: roundPct(item.count, nPass)
  }));

  let peakIndelRatePct = 0;
  let peakIndelPos1 = 1;
  for (let i = 0; i < bamRes.perBaseRates.length; i += 1) {
    if (bamRes.perBaseRates[i] > peakIndelRatePct) {
      peakIndelRatePct = bamRes.perBaseRates[i];
      peakIndelPos1 = i + 1;
    }
  }

  const cleanSampleName = String(sampleName || 'Sample').trim() || 'Sample';
  const editingPct = roundPct(nEdited, nPass);
  const frameshiftPct = roundPct(nFs, nPass);
  const inFramePct = roundPct(nIf, nPass);
  const wtPct = roundPct(nWt, nPass);

  let calledGenotypeSummary = 'Uncalled (0 reads)';
  if (nPass > 0) {
    if (editingPct < 5) {
      calledGenotypeSummary = `WT (${wtPct.toFixed(1)}%)`;
    } else if (isCodingExon) {
      calledGenotypeSummary = `Edited ${editingPct.toFixed(1)}% (FS ${frameshiftPct.toFixed(1)}% / IF ${inFramePct.toFixed(1)}%)`;
    } else {
      calledGenotypeSummary = `Edited ${editingPct.toFixed(1)}% (WT ${wtPct.toFixed(1)}%)`;
    }
  }

  return {
    sampleName: cleanSampleName,
    refSeq: ref,
    refLength: ref.length,
    sgrna: sgInfo.sgrna,
    isCodingExon: Boolean(isCodingExon),
    thresholds: {
      minReadQ: parsedMinReadQ,
      minWinQ: parsedMinWinQ,
      maxLen: parsedMaxLen
    },
    sgInfo,
    windows,
    qcSummary: {
      rawFastqReads: fqStats.totalFastq,
      shortReadsLt100: fqStats.shortLt100,
      concatemersGtMaxlen: bamRes.concatGtMaxlen,
      lowQualityReadsLtMinQ: fqStats.qLtMinReadQ,
      primaryBamReads: bamRes.primaryBamRecords,
      totalBamRecords: bamRes.totalBamRecords,
      strictQcPassedReads: nPass,
      passRatePct: roundPct(nPass, fqStats.totalFastq),
      perfectMdCount: bamRes.perfectMdCount,
      perfectMdMatchRef: bamRes.perfectMdMatchRef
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
      controlNoiseReads: ctrlNoiseReads,
      controlNoisePct: roundPct(ctrlNoiseReads, nPass),
      peakIndelRatePct: Math.round(peakIndelRatePct * 10) / 10,
      peakIndelPos1
    },
    perBaseRates: bamRes.perBaseRates,
    indelSizeDistribution,
    topAlleles,
    calledGenotypeSummary
  };
}
