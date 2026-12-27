/**
 * Zero-dependency qPCR ΔΔCt engine:
 * - Bio-Rad CFX / ABI QuantStudio / generic CSV & Excel TSV paste parser
 * - Technical replicates -> Biological samples -> Group Mean ± SD pipeline
 * - Multi-reference gene arithmetic mean, SD outlier & Undetermined flagging
 * - Pure JS exploratory two-tailed Welch's t-test (Lanczos log-gamma + incomplete beta)
 * - Publication-ready 880×440 SVG scatter bar chart & UTF-8 BOM Prism CSV export
 */

import { renderScatterBarChartSvg } from './charts.js';
import { formatCoord, parseCoord } from './grid.js';
import { calcMean, calcSampleSd, clamp, csvCell, escXml, inferGroupName, roundNum } from './utils.js';

function normalizeWellCoord(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  const m = s.match(/^([A-Z]+)0*(\d+)$/);
  if (!m) return '';
  return `${m[1]}${Number.parseInt(m[2], 10)}`;
}

function parseDelimitedLine(line, delimiter) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

const WELL_ALIASES = ['well', 'well position', 'pos', 'position', '孔位', '孔'];
const GENE_ALIASES = ['target name', 'target', 'gene', 'gene name', 'detector', 'assay', '基因', '目的基因', '引物'];
const SAMPLE_ALIASES = ['sample name', 'sample', 'sample id', '样本', '样本名', '样品'];
const GROUP_ALIASES = ['group', 'sample group', 'condition', '分组', '组别'];
const CT_ALIASES = ['ct', 'cq', 'cт', 'cp', 'ct mean', 'ct value', 'threshold cycle', 'ct值', 'cq值'];

function matchHeaderIndex(headers, aliases) {
  const lowered = headers.map((h) => String(h || '').trim().toLowerCase().replace(/[_\-]+/g, ' '));
  for (const alias of aliases) {
    const idx = lowered.findIndex((h) => h === alias);
    if (idx !== -1) return idx;
  }
  for (const alias of aliases) {
    if (alias.length < 2) continue;
    const isShortAscii = /^[a-z0-9]+$/i.test(alias) && alias.length <= 3;
    const idx = lowered.findIndex((h) => {
      if (isShortAscii) {
        return new RegExp(`(^|[^a-z0-9])${alias}([^a-z0-9]|$)`, 'i').test(h);
      }
      return h.includes(alias);
    });
    if (idx !== -1) return idx;
  }
  return -1;
}

function detectDelimiter(lines) {
  const sample = lines.slice(0, 40);
  let tabScore = 0;
  let commaScore = 0;
  let semiScore = 0;
  for (const line of sample) {
    if (!line.trim()) continue;
    tabScore += (line.match(/\t/g) || []).length;
    commaScore += (line.match(/,/g) || []).length;
    semiScore += (line.match(/;/g) || []).length;
  }
  if (tabScore >= commaScore && tabScore >= semiScore && tabScore > 0) return '\t';
  if (semiScore > commaScore && semiScore > 0) return ';';
  return ',';
}

function parseCtValue(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { ct: null, undetermined: false };
  const low = s.toLowerCase();
  if (
    low === 'undetermined' ||
    low === 'n/a' ||
    low === 'na' ||
    low === 'nan' ||
    low === 'none' ||
    low === 'neg' ||
    low === 'negative' ||
    low === '-' ||
    low === '—' ||
    low === '未检出'
  ) {
    return { ct: null, undetermined: true };
  }
  const num = Number(s.replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0 || num > 55) {
    return { ct: null, undetermined: true };
  }
  return { ct: roundNum(num, 3), undetermined: false };
}

/**
 * Parse Bio-Rad CFX, ABI QuantStudio, generic CSV, or Excel TSV paste into normalized qPCR rows.
 */
export function parseQpcrTableText(rawText, { columnMap = null } = {}) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const allLines = text.split(/\r?\n/);
  const nonEmptyEntries = allLines
    .map((line, idx) => ({ line, idx }))
    .filter((e) => e.line.trim().length > 0);

  if (!nonEmptyEntries.length) {
    return { delimiter: '\t', headers: [], detectedMap: { well: -1, gene: -1, sample: -1, group: -1, ct: -1 }, rows: [], skippedLines: 0 };
  }

  const delimiter = detectDelimiter(nonEmptyEntries.map((e) => e.line));

  // Locate header row automatically (handles Bio-Rad / ABI metadata preamble)
  let headerPos = 0;
  let headers = parseDelimitedLine(nonEmptyEntries[0].line, delimiter);
  let detectedMap = {
    well: matchHeaderIndex(headers, WELL_ALIASES),
    gene: matchHeaderIndex(headers, GENE_ALIASES),
    sample: matchHeaderIndex(headers, SAMPLE_ALIASES),
    group: matchHeaderIndex(headers, GROUP_ALIASES),
    ct: matchHeaderIndex(headers, CT_ALIASES)
  };

  for (let i = 0; i < Math.min(nonEmptyEntries.length, 60); i += 1) {
    const cols = parseDelimitedLine(nonEmptyEntries[i].line, delimiter);
    if (cols.length < 2) continue;
    const cand = {
      well: matchHeaderIndex(cols, WELL_ALIASES),
      gene: matchHeaderIndex(cols, GENE_ALIASES),
      sample: matchHeaderIndex(cols, SAMPLE_ALIASES),
      group: matchHeaderIndex(cols, GROUP_ALIASES),
      ct: matchHeaderIndex(cols, CT_ALIASES)
    };
    const score = (cand.ct !== -1 ? 2 : 0) + (cand.gene !== -1 ? 1 : 0) + (cand.sample !== -1 ? 1 : 0) + (cand.well !== -1 ? 1 : 0);
    if (score >= 3) {
      headerPos = i;
      headers = cols;
      detectedMap = cand;
      break;
    }
  }

  // Fallback for headerless 3-column Excel paste: Sample | Gene | Ct
  const hasHeaderMatch = detectedMap.ct !== -1 || detectedMap.gene !== -1 || detectedMap.sample !== -1;
  let dataStartPos = headerPos + 1;
  if (!hasHeaderMatch && headers.length === 3) {
    const thirdParsed = parseCtValue(headers[2]);
    if (thirdParsed.ct !== null || thirdParsed.undetermined) {
      headers = ['Sample', 'Gene', 'Ct'];
      detectedMap = { well: -1, sample: 0, gene: 1, group: -1, ct: 2 };
      dataStartPos = 0;
    }
  }

  const activeMap = {
    well: Number.isInteger(columnMap?.well) ? columnMap.well : detectedMap.well,
    gene: Number.isInteger(columnMap?.gene) ? columnMap.gene : detectedMap.gene,
    sample: Number.isInteger(columnMap?.sample) ? columnMap.sample : detectedMap.sample,
    group: Number.isInteger(columnMap?.group) ? columnMap.group : detectedMap.group,
    ct: Number.isInteger(columnMap?.ct) ? columnMap.ct : detectedMap.ct
  };

  const rows = [];
  for (let i = dataStartPos; i < nonEmptyEntries.length; i += 1) {
    const cols = parseDelimitedLine(nonEmptyEntries[i].line, delimiter);
    if (!cols.length || cols.every((c) => !c)) continue;
    const rawWell = activeMap.well >= 0 ? cols[activeMap.well] || '' : '';
    const gene = activeMap.gene >= 0 ? String(cols[activeMap.gene] || '').trim() : '';
    const sampleName = activeMap.sample >= 0 ? String(cols[activeMap.sample] || '').trim() : '';
    const sampleGroup = activeMap.group >= 0 ? String(cols[activeMap.group] || '').trim() : '';
    const rawCt = activeMap.ct >= 0 ? cols[activeMap.ct] : '';
    const { ct, undetermined } = parseCtValue(rawCt);

    if (!rawWell && !gene && !sampleName) continue;
    if (ct === null && !undetermined && !rawCt) continue;

    rows.push({
      well: normalizeWellCoord(rawWell),
      rawWell: rawWell.trim(),
      gene,
      sampleName,
      sampleGroup,
      ct,
      undetermined
    });
  }

  return {
    delimiter,
    headers,
    detectedMap: activeMap,
    rows,
    skippedLines: dataStartPos
  };
}

/**
 * Strip trailing replicate suffix (e.g. "Ctrl-1" -> "Ctrl", "KO_2" -> "KO", "WT #3" -> "WT").
 */
export function inferSampleGroupName(sampleName) {
  return inferGroupName(sampleName, 'Unassigned');
}

// --- Pure JS Student-t two-tailed p-value via Lanczos log-gamma + Lentz incomplete beta ---
function logGamma(z) {
  const coefs = [
    676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  let x = 0.99999999999980993;
  const zm = z - 1;
  for (let i = 0; i < coefs.length; i += 1) {
    x += coefs[i] / (zm + i + 1);
  }
  const t = zm + coefs.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm + 0.5) * Math.log(t) - t + Math.log(x);
}

function betacf(a, b, x) {
  const maxIter = 200;
  const eps = 3e-7;
  const fpMin = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}

function regIncompleteBeta(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/**
 * Pure JS exploratory two-tailed Welch's t-test.
 */
export function computeWelchTTest(valsA, valsB) {
  const a = (valsA || []).filter((v) => Number.isFinite(v));
  const b = (valsB || []).filter((v) => Number.isFinite(v));
  if (a.length < 2 || b.length < 2) return null;
  const meanA = calcMean(a);
  const meanB = calcMean(b);
  const varA = calcSampleSd(a, meanA) ** 2;
  const varB = calcSampleSd(b, meanB) ** 2;
  const se2A = varA / a.length;
  const se2B = varB / b.length;
  const denom = se2A + se2B;
  if (denom <= 0) {
    return null;
  }
  const t = (meanA - meanB) / Math.sqrt(denom);
  const dfNum = denom ** 2;
  const dfDen = (se2A ** 2) / (a.length - 1) + (se2B ** 2) / (b.length - 1);
  const df = dfDen > 0 ? dfNum / dfDen : a.length + b.length - 2;
  const x = df / (df + t * t);
  const p = clamp(regIncompleteBeta(df / 2, 0.5, x), 0, 1);
  const stars = p < 0.001 ? '***' : p < 0.01 ? '**' : p < 0.05 ? '*' : 'ns';
  return { t: roundNum(t, 4), df: roundNum(df, 2), p: roundNum(p, 5), stars };
}

const REF_GENE_RE = /^(gapdh|actb|b-?actin|β-?actin|actin|18s|rpl\w*|tbp|hprt1?|tub\w*|pgk1|ppia)$/i;
const NTC_SAMPLE_RE = /^(ntc|blank|water|h2o|ddh2o|no[\s_-]*template|neg(?:ative)?[\s_-]*(?:ctrl|control)?|阴性对照|空白对照?|无模板(?:对照)?)(?:[\s_\-#]*\d+)?$/i;

function pToStars(p) {
  return p < 0.001 ? '***' : p < 0.01 ? '**' : p < 0.05 ? '*' : 'ns';
}

/**
 * Convert standard-curve slope to amplification efficiency percentage:
 * E% = (10^(-1/slope) - 1) * 100
 */
export function efficiencyFromSlope(slope) {
  const s = Number(slope);
  if (!Number.isFinite(s) || s >= 0) return null;
  const pct = (10 ** (-1 / s) - 1) * 100;
  if (!Number.isFinite(pct)) return null;
  return {
    efficiencyPct: roundNum(pct, 1),
    valid: pct >= 50 && pct <= 130,
    idealRange: pct >= 90 && pct <= 110
  };
}

/**
 * Auto-detect No-Template Control (NTC) / Blank / H2O sample labels.
 */
export function isNtcSampleName(sampleName) {
  const s = String(sampleName || '').trim();
  if (!s) return false;
  return NTC_SAMPLE_RE.test(s);
}

/**
 * Step-down Holm-Bonferroni multiple-comparison adjustment.
 * Returns Map<key, { pRaw, pAdj, adjusted, stars }>.
 */
export function applyHolmBonferroni(items = []) {
  const valid = (Array.isArray(items) ? items : []).filter((it) => it && Number.isFinite(it.pRaw));
  const out = new Map();
  const m = valid.length;
  if (m === 0) return out;

  const sorted = [...valid].sort((a, b) => a.pRaw - b.pRaw);
  let prevAdj = 0;
  for (let i = 0; i < m; i += 1) {
    const rawAdj = (m - i) * sorted[i].pRaw;
    const adj = clamp(Math.max(prevAdj, rawAdj), 0, 1);
    prevAdj = adj;
    const pAdj = roundNum(adj, 5);
    out.set(sorted[i].key, {
      pRaw: roundNum(sorted[i].pRaw, 5),
      pAdj,
      adjusted: m > 1,
      stars: pToStars(pAdj)
    });
  }
  return out;
}

/**
 * Compute MIQE 2.0-aligned Technical Replicates -> Biological Samples -> Group quantification.
 * Supports:
 * - Unified log2-space Pfaffl (2001) / qBase (2007) / Livak (2001) math (E=100% reduces identically to 2^-ΔΔCt)
 * - Geometric mean ± asymmetric SD bounds [2^(μ-SD), 2^(μ+SD)] with Control GeoMean = exact 1.0000
 * - Welch's t-test on log2(NRQ) + Holm-Bonferroni step-down correction for multi-group designs
 * - NTC auto-detection & contamination QC status ('pass' / 'warn' / 'fail')
 * - Strict multi-reference completeness guard
 */
export function computeQpcrDdct(plate) {
  const qpcrCfg = plate?.qpcr || {};
  const sdThreshold = clamp(qpcrCfg.sdThreshold ?? 0.5, 0.1, 5);
  const configuredRefGenes = Array.isArray(qpcrCfg.refGenes) ? qpcrCfg.refGenes.filter(Boolean) : [];
  const sampleGroupsCfg = qpcrCfg.sampleGroups || {};
  const controlGroupCfg = String(qpcrCfg.controlGroup || '').trim();
  const geneEfficienciesCfg = qpcrCfg.geneEfficiencies && typeof qpcrCfg.geneEfficiencies === 'object' ? qpcrCfg.geneEfficiencies : {};
  const strictRefComplete = qpcrCfg.strictRefComplete !== false;
  const chartScale = qpcrCfg.chartScale === 'log2' ? 'log2' : 'fc';

  const getGeneEffPct = (gene) => {
    const raw = geneEfficienciesCfg[gene];
    const num = Number(raw);
    if (raw === undefined || raw === null || raw === '' || !Number.isFinite(num)) return 100;
    return roundNum(clamp(num, 50, 130), 1);
  };
  const getEffBase = (gene) => 1 + getGeneEffPct(gene) / 100;

  const wells = Object.values(plate?.wells || {});
  const wellRows = [];
  const geneSet = new Set();
  const bioSampleSet = new Set();
  const ntcSampleSet = new Set();
  const sampleGroupHint = new Map();

  for (const w of wells) {
    if (!w) continue;
    const gene = String(w.gene || '').trim();
    const ctNum = w.ct !== null && w.ct !== undefined && w.ct !== '' ? Number(w.ct) : null;
    const hasValidCt = Number.isFinite(ctNum) && ctNum > 0;
    const undetermined = Boolean(w.undetermined);
    if (!gene || (!hasValidCt && !undetermined)) continue;

    const sampleName = String(w.sampleName || w.label || w.coord || '').trim();
    const rawTask = String(w.task || '').trim().toUpperCase();
    const task = rawTask === 'N' || rawTask === 'S' ? rawTask : 'U';
    const isStandard = task === 'S';
    const isNtc = !isStandard && (task === 'N' || isNtcSampleName(sampleName));
    const explicitGroup = String(sampleGroupsCfg[sampleName] || w.sampleGroup || '').trim();
    const group = isNtc ? 'NTC' : isStandard ? 'Standard' : (explicitGroup || inferSampleGroupName(sampleName));
    if (!isNtc && !isStandard && explicitGroup && !sampleGroupHint.has(sampleName)) {
      sampleGroupHint.set(sampleName, explicitGroup);
    }

    if (!isStandard) geneSet.add(gene);
    if (isNtc) {
      ntcSampleSet.add(sampleName);
    } else if (!isStandard) {
      bioSampleSet.add(sampleName);
    }
    wellRows.push({
      coord: w.coord,
      sampleName,
      group,
      gene,
      task,
      quantity: isStandard && w.quantity !== null && w.quantity !== undefined && Number.isFinite(Number(w.quantity)) ? Number(w.quantity) : null,
      ct: hasValidCt ? roundNum(ctNum, 3) : null,
      undetermined,
      excluded: Boolean(w.excluded),
      isNtc,
      isStandard
    });
  }

  wellRows.sort((a, b) => a.gene.localeCompare(b.gene) || a.sampleName.localeCompare(b.sampleName) || a.coord.localeCompare(b.coord));

  const allGenes = Array.from(geneSet);
  const allSamples = Array.from(bioSampleSet);
  const ntcSamples = Array.from(ntcSampleSet);
  const suggestedRefGene = allGenes.find((g) => REF_GENE_RE.test(g.trim())) || '';
  const activeRefGenes = configuredRefGenes.filter((g) => geneSet.has(g));
  const targetGenes = allGenes.filter((g) => !activeRefGenes.includes(g));

  const geneEfficiencies = {};
  for (const g of allGenes) {
    geneEfficiencies[g] = getGeneEffPct(g);
  }
  const refUsesEff = activeRefGenes.some((rg) => getGeneEffPct(rg) !== 100);
  const usesEfficiencyCorrection = refUsesEff || targetGenes.some((tg) => getGeneEffPct(tg) !== 100);

  // Technical replicate aggregation: (sampleName, gene) — exclude Task S standards from bio/NTC stats
  const techMap = new Map();
  for (const row of wellRows) {
    if (row.isStandard) continue;
    const key = `${row.sampleName}\u0000${row.gene}`;
    if (!techMap.has(key)) techMap.set(key, []);
    techMap.get(key).push(row);
  }

  const techStats = [];
  const techLookup = new Map();
  for (const [key, list] of techMap.entries()) {
    const activeCts = list.filter((r) => !r.excluded && !r.undetermined && r.ct !== null).map((r) => r.ct);
    const hasUndetermined = list.some((r) => r.undetermined);
    const meanCt = activeCts.length > 0 ? calcMean(activeCts) : null;
    const sd = activeCts.length >= 2 ? calcSampleSd(activeCts, meanCt) : 0;
    const highSd = activeCts.length >= 2 && sd > sdThreshold;
    const stat = {
      key,
      sampleName: list[0].sampleName,
      group: list[0].group,
      gene: list[0].gene,
      isNtc: list[0].isNtc,
      activeCount: activeCts.length,
      totalCount: list.length,
      meanCt: meanCt !== null ? roundNum(meanCt, 3) : null,
      sd: roundNum(sd, 3),
      hasUndetermined,
      highSd
    };
    techStats.push(stat);
    techLookup.set(key, stat);

    for (const r of list) {
      r.techSd = stat.sd;
      r.techMeanCt = stat.meanCt;
      r.highSd = highSd;
      r.flagged = r.isNtc ? (!r.undetermined && r.ct !== null && !r.excluded) : (highSd || r.undetermined);
    }
  }

  // Per-gene NTC contamination QC
  const ntcQc = [];
  let totalNtcWells = 0;
  for (const gene of allGenes) {
    const ntcWells = wellRows.filter((r) => r.gene === gene && r.isNtc && !r.excluded);
    if (ntcWells.length === 0) continue;
    totalNtcWells += ntcWells.length;
    const ampCts = ntcWells.filter((r) => !r.undetermined && r.ct !== null).map((r) => r.ct);
    const sampleCts = wellRows.filter((r) => r.gene === gene && !r.isNtc && !r.excluded && !r.undetermined && r.ct !== null).map((r) => r.ct);
    const minNtcCt = ampCts.length > 0 ? Math.min(...ampCts) : null;
    const maxSampleCt = sampleCts.length > 0 ? Math.max(...sampleCts) : null;
    const deltaCt = minNtcCt !== null && maxSampleCt !== null ? roundNum(minNtcCt - maxSampleCt, 2) : null;

    let status = 'pass';
    if (ampCts.length > 0) {
      if (minNtcCt < 35 || (deltaCt !== null && deltaCt < 5)) {
        status = 'fail';
      } else {
        status = 'warn';
      }
    }
    ntcQc.push({
      gene,
      ntcWellCount: ntcWells.length,
      amplifiedCount: ampCts.length,
      minNtcCt: minNtcCt !== null ? roundNum(minNtcCt, 2) : null,
      maxSampleCt: maxSampleCt !== null ? roundNum(maxSampleCt, 2) : null,
      deltaCt,
      status
    });
  }
  const failCount = ntcQc.filter((q) => q.status === 'fail').length;
  const warnCount = ntcQc.filter((q) => q.status === 'warn').length;
  const passCount = ntcQc.filter((q) => q.status === 'pass').length;
  const ntcSummary = {
    totalNtcWells,
    genes: ntcQc,
    failCount,
    warnCount,
    passCount,
    status: failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : totalNtcWells > 0 ? 'pass' : 'none'
  };

  // Biological groups (NTC strictly excluded)
  const groupSet = new Set();
  for (const s of allSamples) {
    const g = String(sampleGroupsCfg[s] || sampleGroupHint.get(s) || inferSampleGroupName(s)).trim();
    if (g) groupSet.add(g);
  }
  const allGroups = Array.from(groupSet);
  const controlGroup = controlGroupCfg && allGroups.includes(controlGroupCfg)
    ? controlGroupCfg
    : allGroups.find((g) => /^(ctrl|control|wt|nc|mock|vehicle|对照)/i.test(g)) || allGroups[0] || '';

  // Per-sample reference normalization factor in log2 space (geometric mean of ref RQs)
  const incompleteRefSamples = [];
  const refLog2NfBySample = new Map();
  const refCtBySample = new Map();
  const partialRefSamples = new Set();

  for (const s of allSamples) {
    const presentRefs = [];
    const missingRefs = [];
    const presentCts = [];
    const log2RefRqs = [];
    for (const rg of activeRefGenes) {
      const st = techLookup.get(`${s}\u0000${rg}`);
      if (st && st.meanCt !== null) {
        presentRefs.push(rg);
        presentCts.push(st.meanCt);
        log2RefRqs.push(-st.meanCt * Math.log2(getEffBase(rg)));
      } else {
        missingRefs.push(rg);
      }
    }
    if (activeRefGenes.length >= 2 && missingRefs.length > 0 && presentRefs.length > 0) {
      incompleteRefSamples.push({ sampleName: s, presentRefs, missingRefs });
      if (strictRefComplete) continue;
      partialRefSamples.add(s);
    }
    if (presentCts.length > 0) {
      refCtBySample.set(s, calcMean(presentCts));
      refLog2NfBySample.set(s, calcMean(log2RefRqs));
    }
  }

  // Biological sample Pfaffl/qBase/Livak quantification & log2-scale Welch + Holm-Bonferroni
  const targets = targetGenes.map((gene) => {
    const effPct = getGeneEffPct(gene);
    const log2Base = Math.log2(getEffBase(gene));
    const targetUsesEff = refUsesEff || effPct !== 100;

    const sampleRows = [];
    for (const s of allSamples) {
      const tStat = techLookup.get(`${s}\u0000${gene}`);
      const refCt = refCtBySample.get(s);
      const log2Nf = refLog2NfBySample.get(s);
      if (!tStat || tStat.meanCt === null || refCt === undefined || log2Nf === undefined) continue;
      const group = String(sampleGroupsCfg[s] || sampleGroupHint.get(s) || inferSampleGroupName(s)).trim();
      const deltaCt = tStat.meanCt - refCt;
      const log2Rq = -tStat.meanCt * log2Base;
      const log2Nrq = log2Rq - log2Nf;
      sampleRows.push({
        sampleName: s,
        group,
        targetCt: roundNum(tStat.meanCt, 3),
        targetSd: tStat.sd,
        refCt: roundNum(refCt, 3),
        deltaCt,
        log2Nrq,
        deltaDeltaCt: null,
        log2Fc: null,
        foldChange: null,
        partialRef: partialRefSamples.has(s),
        techFlagged: tStat.highSd || tStat.hasUndetermined
      });
    }

    const ctrlLog2Nrqs = sampleRows.filter((r) => r.group === controlGroup).map((r) => r.log2Nrq);
    const ctrlDeltas = sampleRows.filter((r) => r.group === controlGroup).map((r) => r.deltaCt);
    const isNormalized = ctrlLog2Nrqs.length > 0;
    const ctrlMeanLog2Nrq = isNormalized ? calcMean(ctrlLog2Nrqs) : 0;
    const ctrlMeanDeltaCt = isNormalized ? calcMean(ctrlDeltas) : 0;

    const finalRows = sampleRows.map((r) => {
      const log2Fc = isNormalized ? r.log2Nrq - ctrlMeanLog2Nrq : r.log2Nrq;
      const ddct = isNormalized ? -log2Fc : -r.log2Nrq;
      const fc = 2 ** log2Fc;
      return {
        ...r,
        deltaCt: roundNum(r.deltaCt, 3),
        log2Nrq: roundNum(r.log2Nrq, 4),
        deltaDeltaCt: roundNum(ddct, 3),
        log2Fc: roundNum(log2Fc, 4),
        foldChange: roundNum(fc, 4)
      };
    });

    const groupOrder = [];
    const buckets = new Map();
    for (const r of finalRows) {
      if (!buckets.has(r.group)) {
        groupOrder.push(r.group);
        buckets.set(r.group, { fc: [], log2Fc: [], log2Nrq: [] });
      }
      const b = buckets.get(r.group);
      b.fc.push(r.foldChange);
      b.log2Fc.push(r.log2Fc);
      b.log2Nrq.push(r.log2Nrq);
    }

    // Raw Welch t-test on log2(NRQ) scale (Yuan et al. 2006; Taylor et al. 2019)
    const rawTests = new Map();
    const holmInputs = [];
    const ctrlBucketNrqs = buckets.get(controlGroup)?.log2Nrq || [];
    for (const gName of groupOrder) {
      if (!isNormalized || gName === controlGroup) continue;
      const gNrqs = buckets.get(gName)?.log2Nrq || [];
      const tRes = computeWelchTTest(gNrqs, ctrlBucketNrqs);
      if (tRes) {
        rawTests.set(gName, tRes);
        holmInputs.push({ key: gName, pRaw: tRes.p });
      }
    }
    const holmMap = applyHolmBonferroni(holmInputs);
    const multipleComparisonAdjusted = holmInputs.length > 1;

    const groups = groupOrder.map((gName) => {
      const b = buckets.get(gName) || { fc: [], log2Fc: [], log2Nrq: [] };
      const log2MeanRaw = calcMean(b.log2Fc);
      const log2SdRaw = calcSampleSd(b.log2Fc, log2MeanRaw);
      const geoMeanRaw = 2 ** log2MeanRaw;
      const fcLowerRaw = 2 ** (log2MeanRaw - log2SdRaw);
      const fcUpperRaw = 2 ** (log2MeanRaw + log2SdRaw);
      const arithmeticMeanRaw = calcMean(b.fc);
      const arithmeticSdRaw = calcSampleSd(b.fc, arithmeticMeanRaw);

      const tRes = rawTests.get(gName);
      const hRes = holmMap.get(gName);
      const welch = tRes && hRes
        ? {
            t: tRes.t,
            df: tRes.df,
            p: hRes.pAdj,
            pRaw: hRes.pRaw,
            pAdj: hRes.pAdj,
            adjusted: hRes.adjusted,
            stars: hRes.stars,
            scale: 'log2',
            method: hRes.adjusted ? 'Welch (log2, Holm)' : 'Welch (log2)'
          }
        : null;

      return {
        group: gName,
        n: b.fc.length,
        values: b.fc.map((v) => roundNum(v, 4)),
        log2Values: b.log2Fc.map((v) => roundNum(v, 4)),
        geoMean: roundNum(geoMeanRaw, 4),
        fcLower: roundNum(fcLowerRaw, 4),
        fcUpper: roundNum(fcUpperRaw, 4),
        log2Mean: roundNum(log2MeanRaw, 4),
        log2Sd: roundNum(log2SdRaw, 4),
        arithmeticMean: roundNum(arithmeticMeanRaw, 4),
        arithmeticSd: roundNum(arithmeticSdRaw, 4),
        // Backward-compatible summary fields
        mean: roundNum(geoMeanRaw, 4),
        sd: roundNum(arithmeticSdRaw, 4),
        welch
      };
    });

    return {
      gene,
      efficiencyPct: effPct,
      usesEfficiencyCorrection: targetUsesEff,
      multipleComparisonAdjusted,
      isNormalized,
      controlGroup: isNormalized ? controlGroup : '',
      controlMeanDeltaCt: roundNum(ctrlMeanDeltaCt, 3),
      sampleRows: finalRows,
      groups
    };
  });

  return {
    sdThreshold,
    chartScale,
    strictRefComplete,
    geneEfficiencies,
    usesEfficiencyCorrection,
    allGenes,
    allSamples,
    ntcSamples,
    allGroups,
    refGenes: activeRefGenes,
    suggestedRefGene,
    targetGenes,
    controlGroup,
    wellRows,
    techStats,
    flaggedCount: wellRows.filter((r) => !r.isNtc && r.flagged && !r.excluded).length,
    incompleteRefSamples,
    ntcQc,
    ntcSummary,
    targets
  };
}

/**
 * Render an 880×440 publication-grade qPCR bar chart SVG.
 * Supports dual scales:
 * - 'fc'   : Geometric mean with asymmetric 2^(μ±SD) error bounds (Control = 1.0)
 * - 'log2' : log2(FC) Mean ± SD on symmetric axis supporting downregulation (Control = 0.0)
 */
export function renderQpcrChartSvg(result, { gene = null, dark = false, scale = null } = {}) {
  const targets = result?.targets || [];
  const target = (gene ? targets.find((t) => t.gene === gene) : null) || targets[0] || null;

  if (!target || !target.groups.length) {
    return renderScatterBarChartSvg({
      width: 880,
      height: 440,
      dark,
      emptyTitle: '尚无 qPCR ΔΔCt 定量结果',
      emptySubtitle: '请导入 Ct 表格并至少勾选 1 个内参基因'
    });
  }

  const activeScale = scale === 'log2' || scale === 'fc' ? scale : (result?.chartScale === 'log2' ? 'log2' : 'fc');
  const refLabel = (result.refGenes || []).join(' + ') || 'Ref';
  const holmNote = target.multipleComparisonAdjusted ? '并经 Holm-Bonferroni 多重比较校正' : '';
  const footerNote = `注：技术复孔先合并至生物样本；探索性 Welch t 检验基于 log2(NRQ) 对数标度${holmNote}（* p<0.05, ** p<0.01, *** p<0.001）。`;

  if (activeScale === 'log2') {
    return renderScatterBarChartSvg({
      width: 880,
      height: 440,
      dark,
      title: `${target.gene} 相对表达量 log2(FC)${target.usesEfficiencyCorrection ? ' (效率校正)' : ''}`,
      subtitle: `内参：${refLabel} · ${target.isNormalized ? `对照组 ${target.controlGroup} = 0.0` : '未找到对照组'} · Mean ± SD（对数对称标度）`,
      footerNote,
      plot: { x: 88, y: 86, w: 752, h: 264 },
      allowNegative: true,
      yPadRatio: 1.28,
      refLine: target.isNormalized ? { value: 0, label: 'Ctrl = 0.0' } : null,
      groups: target.groups.map((g) => ({
        group: g.group,
        n: g.n,
        value: g.log2Mean,
        errLow: g.log2Mean - g.log2Sd,
        errHigh: g.log2Mean + g.log2Sd,
        values: g.log2Values || [],
        badgeText: g.welch?.stars || ''
      }))
    });
  }

  const methodTag = target.usesEfficiencyCorrection ? 'Pfaffl / qBase 效率校正' : '2^-ΔΔCt';
  return renderScatterBarChartSvg({
    width: 880,
    height: 440,
    dark,
    title: `${target.gene} 相对表达量 (${methodTag})`,
    subtitle: `内参：${refLabel} · ${target.isNormalized ? `对照组 ${target.controlGroup} = 1.0` : '未找到对照组'} · 几何均值 + 不对称误差棒 (2^(μ±SD))`,
    footerNote,
    plot: { x: 88, y: 86, w: 752, h: 264 },
    allowNegative: false,
    minYMax: target.isNormalized ? 1.2 : 0,
    yPadRatio: 1.24,
    refLine: target.isNormalized ? { value: 1.0, label: 'Ctrl = 1.0' } : null,
    groups: target.groups.map((g) => ({
      group: g.group,
      n: g.n,
      value: g.geoMean,
      errLow: g.fcLower,
      errHigh: g.fcUpper,
      values: g.values || [],
      badgeText: g.welch?.stars || ''
    }))
  });
}

/**
 * Format UTF-8 BOM CSV with MIQE 2.0 summary ready for Excel / GraphPad Prism.
 */
export function formatQpcrCsv(result, plateName = 'qPCR') {
  const lines = [];
  const effEntries = Object.entries(result?.geneEfficiencies || {})
    .map(([g, e]) => `${g}=${e}%`)
    .join('; ');
  lines.push(['[MIQE 2.0 Summary]', plateName].map(csvCell).join(','));
  lines.push(['Method', result?.usesEfficiencyCorrection ? 'Pfaffl/qBase Efficiency-Corrected (log2 space)' : 'Livak 2^-ddCt (E=100%)'].map(csvCell).join(','));
  lines.push(['Reference_Genes', (result?.refGenes || []).join(';')].map(csvCell).join(','));
  lines.push(['Control_Group', result?.controlGroup || ''].map(csvCell).join(','));
  lines.push(['Strict_Ref_Complete', result?.strictRefComplete !== false ? 'Yes' : 'No'].map(csvCell).join(','));
  lines.push(['NTC_Status', result?.ntcSummary?.status || 'none'].map(csvCell).join(','));
  lines.push(['Gene_Efficiencies', effEntries].map(csvCell).join(','));

  lines.push('');
  lines.push(['[Well Details]', plateName].map(csvCell).join(','));
  lines.push(['Well', 'Sample', 'Group', 'Gene', 'Ct', 'Is_NTC', 'Undetermined', 'Excluded', 'Tech_Mean_Ct', 'Tech_SD', 'QC_Flag'].join(','));
  for (const r of result?.wellRows || []) {
    const qcFlag = r.isNtc
      ? (r.undetermined ? 'NTC_OK' : 'NTC_AMPLIFIED')
      : (r.flagged ? (r.undetermined ? 'Undetermined' : 'High SD') : 'OK');
    lines.push([
      r.coord,
      r.sampleName,
      r.group,
      r.gene,
      r.ct ?? '',
      r.isNtc ? 'Yes' : 'No',
      r.undetermined ? 'Yes' : 'No',
      r.excluded ? 'Yes' : 'No',
      r.techMeanCt ?? '',
      r.techSd ?? '',
      qcFlag
    ].map(csvCell).join(','));
  }

  lines.push('');
  lines.push('[Sample ΔΔCt]');
  lines.push(['Gene', 'Gene_Eff_%', 'Sample', 'Group', 'Target_Ct', 'Ref_Ct', 'Delta_Ct', 'Log2_NRQ', 'Delta_Delta_Ct', 'Log2_FC', 'Fold_Change'].join(','));
  for (const t of result?.targets || []) {
    for (const sr of t.sampleRows || []) {
      lines.push([
        t.gene,
        t.efficiencyPct,
        sr.sampleName,
        sr.group,
        sr.targetCt,
        sr.refCt,
        sr.deltaCt,
        sr.log2Nrq,
        sr.deltaDeltaCt,
        sr.log2Fc,
        sr.foldChange
      ].map(csvCell).join(','));
    }
  }

  lines.push('');
  lines.push('[Group Summary]');
  lines.push([
    'Gene',
    'Group',
    'n',
    'GeoMean_FC',
    'FC_Lower_SD',
    'FC_Upper_SD',
    'Log2_Mean',
    'Log2_SD',
    'Arith_Mean',
    'Arith_SD',
    'Welch_t_Log2',
    'Welch_p_Raw',
    'Welch_p_Adj_Holm',
    'Stars',
    'Individual_FC_Values',
    'Individual_Log2FC_Values'
  ].join(','));
  for (const t of result?.targets || []) {
    for (const g of t.groups || []) {
      lines.push([
        t.gene,
        g.group,
        g.n,
        g.geoMean,
        g.fcLower,
        g.fcUpper,
        g.log2Mean,
        g.log2Sd,
        g.arithmeticMean,
        g.arithmeticSd,
        g.welch?.t ?? '',
        g.welch?.pRaw ?? '',
        g.welch?.pAdj ?? '',
        g.welch?.stars ?? '',
        (g.values || []).join(';'),
        (g.log2Values || []).join(';')
      ].map(csvCell).join(','));
    }
  }

  return '\uFEFF' + lines.join('\r\n');
}

export const QPCR_GENE_COLORS = [
  '#1E5A94',
  '#386650',
  '#9E6624',
  '#5B46A8',
  '#B93829',
  '#226796',
  '#4F6296',
  '#7A5632'
];

export const QPCR_SAMPLE_COLORS = [
  '#4A6E8A',
  '#5D7B6F',
  '#8F6A4A',
  '#6D5B8E',
  '#8E5555',
  '#3F7278',
  '#6B705C',
  '#7C627A'
];

function uniqueStrings(list) {
  const out = [];
  const seen = new Set();
  for (const raw of list || []) {
    const s = String(raw || '').trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

/**
 * Return all coordinates in the inclusive rectangle between startCoord and endCoord.
 */
export function getCoordsInRect(startCoord, endCoord, rows = 8, cols = 12) {
  const a = parseCoord(startCoord);
  const b = parseCoord(endCoord);
  if (!a || !b) return [];
  const safeRows = Math.max(1, Math.min(16, Number.parseInt(rows, 10) || 8));
  const safeCols = Math.max(1, Math.min(24, Number.parseInt(cols, 10) || 12));
  const r1 = clamp(Math.min(a.row, b.row), 0, safeRows - 1);
  const r2 = clamp(Math.max(a.row, b.row), 0, safeRows - 1);
  const c1 = clamp(Math.min(a.col, b.col), 0, safeCols - 1);
  const c2 = clamp(Math.max(a.col, b.col), 0, safeCols - 1);
  const out = [];
  for (let r = r1; r <= r2; r += 1) {
    for (let c = c1; c <= c2; c += 1) {
      out.push(formatCoord(r, c));
    }
  }
  return out;
}

export function getRowCoords(rowIndex, cols = 12) {
  const r = Number.parseInt(rowIndex, 10);
  const safeCols = Math.max(1, Math.min(24, Number.parseInt(cols, 10) || 12));
  if (!Number.isInteger(r) || r < 0 || r >= 16) return [];
  const out = [];
  for (let c = 0; c < safeCols; c += 1) {
    out.push(formatCoord(r, c));
  }
  return out;
}

export function getColCoords(colIndex, rows = 8) {
  const c = Number.parseInt(colIndex, 10);
  const safeRows = Math.max(1, Math.min(16, Number.parseInt(rows, 10) || 8));
  if (!Number.isInteger(c) || c < 0 || c >= 24) return [];
  const out = [];
  for (let r = 0; r < safeRows; r += 1) {
    out.push(formatCoord(r, c));
  }
  return out;
}

export function getAllPlateCoords(rows = 8, cols = 12) {
  const safeRows = Math.max(1, Math.min(16, Number.parseInt(rows, 10) || 8));
  const safeCols = Math.max(1, Math.min(24, Number.parseInt(cols, 10) || 12));
  const out = [];
  for (let r = 0; r < safeRows; r += 1) {
    for (let c = 0; c < safeCols; c += 1) {
      out.push(formatCoord(r, c));
    }
  }
  return out;
}

function formatQpcrWellLabel(well) {
  const sample = String(well?.sampleName || '').trim();
  const gene = String(well?.gene || '').trim();
  if (sample && gene) return `${sample} · ${gene}`;
  return sample || gene || '';
}

function isQpcrWellEmpty(well) {
  if (!well) return true;
  const task = String(well.task || 'U').toUpperCase();
  return !(
    well.gene ||
    well.sampleName ||
    well.label ||
    well.sampleId ||
    well.animalId ||
    well.ct !== null && well.ct !== undefined && well.ct !== '' ||
    well.undetermined ||
    well.checked ||
    task !== 'U'
  );
}

/**
 * Derive QuantStudio 3/5 Targets & Samples lists from plate.qpcr, auto-hydrating
 * any genes or samples already assigned inside plate.wells without mutating plate.
 */
export function deriveQpcrDefinitions(plate) {
  const qpcr = plate?.qpcr || {};
  const refSet = new Set(Array.isArray(qpcr.refGenes) ? qpcr.refGenes.map((g) => String(g || '').trim()).filter(Boolean) : []);
  const groupColorByName = new Map();
  for (const g of plate?.groups || []) {
    const gName = String(g?.name || '').trim();
    if (gName && g?.color) groupColorByName.set(gName, g.color);
  }
  const sampleGroupsCfg = qpcr.sampleGroups && typeof qpcr.sampleGroups === 'object' ? qpcr.sampleGroups : {};

  const targets = Array.isArray(qpcr.targets)
    ? qpcr.targets.map((t, idx) => ({
        targetId: String(t.targetId || `tgt-${idx + 1}`).trim(),
        name: String(t.name || '').trim(),
        color: String(t.color || QPCR_GENE_COLORS[idx % QPCR_GENE_COLORS.length]),
        isRef: Boolean(t.isRef || (t.name && refSet.has(String(t.name).trim()))),
        reporter: String(t.reporter || '').trim(),
        quencher: String(t.quencher || '').trim(),
        comments: String(t.comments || '').trim()
      }))
    : [];
  const seenTargetNames = new Set(targets.map((t) => t.name).filter(Boolean));
  const usedTargetIds = new Set(targets.map((t) => t.targetId));

  const samples = Array.isArray(qpcr.samples)
    ? qpcr.samples.map((s, idx) => ({
        sampleId: String(s.sampleId || `smp-${idx + 1}`).trim(),
        name: String(s.name || '').trim(),
        color: String(s.color || QPCR_SAMPLE_COLORS[idx % QPCR_SAMPLE_COLORS.length]),
        group: String(s.group || (s.name ? sampleGroupsCfg[s.name] : '') || '').trim(),
        comments: String(s.comments || '').trim()
      }))
    : [];
  const seenSampleNames = new Set(samples.map((s) => s.name).filter(Boolean));
  const usedSampleIds = new Set(samples.map((s) => s.sampleId));

  const makeUniqueId = (prefix, usedSet) => {
    let n = usedSet.size + 1;
    let id = `${prefix}-${n}`;
    while (usedSet.has(id)) {
      n += 1;
      id = `${prefix}-${n}`;
    }
    usedSet.add(id);
    return id;
  };

  for (const w of Object.values(plate?.wells || {})) {
    if (!w) continue;
    const gene = String(w.gene || '').trim();
    if (gene && !seenTargetNames.has(gene)) {
      seenTargetNames.add(gene);
      targets.push({
        targetId: makeUniqueId('tgt', usedTargetIds),
        name: gene,
        color: groupColorByName.get(gene) || QPCR_GENE_COLORS[targets.length % QPCR_GENE_COLORS.length],
        isRef: refSet.has(gene),
        reporter: String(w.reporter || '').trim(),
        quencher: String(w.quencher || '').trim(),
        comments: ''
      });
    }
    const sampleName = String(w.sampleName || '').trim();
    const isNtc = String(w.task || '').toUpperCase() === 'N' || isNtcSampleName(sampleName);
    if (sampleName && !isNtc && !seenSampleNames.has(sampleName)) {
      seenSampleNames.add(sampleName);
      samples.push({
        sampleId: makeUniqueId('smp', usedSampleIds),
        name: sampleName,
        color: QPCR_SAMPLE_COLORS[samples.length % QPCR_SAMPLE_COLORS.length],
        group: String(sampleGroupsCfg[sampleName] || w.sampleGroup || '').trim() || inferSampleGroupName(sampleName),
        comments: ''
      });
    }
  }

  return { targets, samples };
}

/**
 * Pure batch assignment helper mimicking QuantStudio 3/5 "Assign Targets and Samples".
 * Mutates a shallowly cloned copy of plate (does not mutate the input object).
 */
export function applyQpcrBatchAssignment(plate, coords, op = {}) {
  const safeRows = Math.max(1, Math.min(16, Number.parseInt(plate?.rows, 10) || 8));
  const safeCols = Math.max(1, Math.min(24, Number.parseInt(plate?.cols, 10) || 12));
  const validCoords = uniqueStrings(coords)
    .map((c) => parseCoord(c))
    .filter((p) => p && p.row < safeRows && p.col < safeCols)
    .map((p) => p.coord);

  const next = {
    ...plate,
    groups: Array.isArray(plate?.groups) ? plate.groups.map((g) => ({ ...g })) : [],
    wells: { ...(plate?.wells || {}) },
    qpcr: {
      ...(plate?.qpcr || {}),
      sampleGroups: { ...(plate?.qpcr?.sampleGroups || {}) }
    }
  };
  const { targets, samples } = deriveQpcrDefinitions(next);
  next.qpcr.targets = targets;
  next.qpcr.samples = samples;

  const ensureWell = (coord) => {
    const existing = next.wells[coord];
    if (existing) return { ...existing, coord };
    return {
      coord,
      label: '',
      groupId: '',
      concentration: '',
      sampleId: null,
      animalId: null,
      cohortId: null,
      gene: '',
      sampleName: '',
      sampleGroup: '',
      task: 'U',
      quantity: null,
      reporter: '',
      quencher: '',
      ct: null,
      undetermined: false,
      excluded: false,
      checked: false,
      notes: ''
    };
  };

  const ensureGroupForTarget = (target) => {
    let grp = next.groups.find((g) => String(g.name || '').trim() === target.name);
    if (!grp) {
      let idx = next.groups.length + 1;
      let groupId = `grp-gene-${idx}`;
      const existingIds = new Set(next.groups.map((g) => g.groupId));
      while (existingIds.has(groupId)) {
        idx += 1;
        groupId = `grp-gene-${idx}`;
      }
      grp = { groupId, name: target.name, color: target.color || QPCR_GENE_COLORS[(idx - 1) % QPCR_GENE_COLORS.length] };
      next.groups.push(grp);
    }
    return grp;
  };

  const kind = op?.kind || '';
  if (kind === 'clear-wells') {
    for (const coord of validCoords) {
      delete next.wells[coord];
    }
  } else if (kind === 'assign-target') {
    const target = targets.find((t) => t.targetId === op.targetId);
    if (target) {
      const assign = Boolean(op.assign);
      const grp = assign && target.name ? ensureGroupForTarget(target) : null;
      for (const coord of validCoords) {
        const w = ensureWell(coord);
        if (assign) {
          w.gene = target.name;
          w.groupId = grp ? grp.groupId : '';
          w.reporter = target.reporter || '';
          w.quencher = target.quencher || '';
        } else if (w.gene === target.name) {
          w.gene = '';
          w.groupId = '';
          w.reporter = '';
          w.quencher = '';
        }
        w.label = formatQpcrWellLabel(w);
        if (isQpcrWellEmpty(w)) delete next.wells[coord];
        else next.wells[coord] = w;
      }
    }
  } else if (kind === 'assign-sample') {
    const sample = samples.find((s) => s.sampleId === op.sampleId);
    if (sample) {
      const assign = Boolean(op.assign);
      const sampleIsNtc = isNtcSampleName(sample.name);
      if (assign && sample.name && !sampleIsNtc && sample.group) {
        next.qpcr.sampleGroups[sample.name] = sample.group;
      }
      for (const coord of validCoords) {
        const w = ensureWell(coord);
        if (assign) {
          w.sampleName = sample.name;
          w.sampleGroup = sampleIsNtc ? 'NTC' : (sample.group || inferSampleGroupName(sample.name));
          if (sampleIsNtc) {
            w.task = 'N';
            w.quantity = null;
          } else if (w.task === 'N') {
            w.task = 'U';
          }
        } else if (w.sampleName === sample.name) {
          w.sampleName = '';
          w.sampleGroup = '';
        }
        w.label = formatQpcrWellLabel(w);
        if (isQpcrWellEmpty(w)) delete next.wells[coord];
        else next.wells[coord] = w;
      }
    }
  } else if (kind === 'set-task') {
    const rawTask = String(op.task || 'U').toUpperCase();
    const task = rawTask === 'N' || rawTask === 'S' ? rawTask : 'U';
    const qtyRaw = op.quantity;
    const qtyNum = qtyRaw !== undefined && qtyRaw !== null && String(qtyRaw).trim() !== '' ? Number(qtyRaw) : null;
    const validQty = task === 'S' && qtyNum !== null && Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : null;
    for (const coord of validCoords) {
      const w = ensureWell(coord);
      w.task = task;
      w.quantity = task === 'S' ? (op.keepQuantity ? w.quantity : validQty) : null;
      if (task === 'N') {
        if (!w.sampleName) {
          w.sampleName = 'NTC';
          w.sampleGroup = 'NTC';
        }
      } else if (w.sampleName === 'NTC') {
        w.sampleName = '';
        w.sampleGroup = '';
      }
      w.label = formatQpcrWellLabel(w);
      if (isQpcrWellEmpty(w)) delete next.wells[coord];
      else next.wells[coord] = w;
    }
  }

  next.qpcr.refGenes = next.qpcr.targets.filter((t) => t.isRef && t.name).map((t) => t.name);
  return next;
}

/**
 * Automatically lay out a qPCR plate given samples, target/reference genes,
 * technical replicates, and optional NTC wells.
 */
export function buildQpcrAutoLayout({
  rows = 8,
  cols = 12,
  samples = [],
  targetGenes = [],
  refGenes = [],
  techReps = 3,
  includeNtc = true,
  layoutMode = 'by_gene_row',
  controlGroup = ''
} = {}) {
  const safeRows = Math.max(1, Math.min(16, Number.parseInt(rows, 10) || 8));
  const safeCols = Math.max(1, Math.min(24, Number.parseInt(cols, 10) || 12));
  const reps = Math.max(1, Math.min(6, Number.parseInt(techReps, 10) || 3));

  const cleanRefs = uniqueStrings(refGenes);
  const cleanTargets = uniqueStrings(targetGenes).filter((g) => !cleanRefs.includes(g));
  const allGenes = [...cleanRefs, ...cleanTargets];

  const cleanSamples = [];
  const seenSamples = new Set();
  for (const raw of samples || []) {
    const entry = typeof raw === 'string' ? { name: raw, group: '' } : raw || {};
    const name = String(entry.name || entry.sampleName || '').trim();
    if (!name || seenSamples.has(name)) continue;
    seenSamples.add(name);
    cleanSamples.push({
      name,
      group: String(entry.group || entry.sampleGroup || '').trim() || inferSampleGroupName(name),
      animalId: entry.animalId ? String(entry.animalId).trim() : null,
      cohortId: entry.cohortId ? String(entry.cohortId).trim() : null
    });
  }

  const errors = [];
  if (cleanSamples.length === 0) errors.push('请至少输入或选择 1 个样本');
  if (allGenes.length === 0) errors.push('请至少填写 1 个基因（内参基因或目的基因）');
  if (errors.length > 0) return { ok: false, errors };

  const sampleList = includeNtc
    ? [...cleanSamples, { name: 'NTC', group: 'NTC', animalId: null, cohortId: null, isNtc: true }]
    : cleanSamples;

  const wellsPerGene = sampleList.length * reps;
  const totalWells = allGenes.length * wellsPerGene;
  const capacity = safeRows * safeCols;
  if (totalWells > capacity) {
    return {
      ok: false,
      errors: [`孔位容量不足：需要 ${totalWells} 孔（${allGenes.length} 基因 × ${sampleList.length} 样本 × ${reps} 复孔），但当前孔板仅 ${capacity} 孔`]
    };
  }

  const groups = allGenes.map((gene, idx) => ({
    groupId: `grp-gene-${idx + 1}`,
    name: gene,
    color: QPCR_GENE_COLORS[idx % QPCR_GENE_COLORS.length]
  }));
  const groupIdByGene = new Map(allGenes.map((gene, idx) => [gene, groups[idx].groupId]));
  const targets = allGenes.map((gene, idx) => ({
    targetId: `tgt-${idx + 1}`,
    name: gene,
    color: QPCR_GENE_COLORS[idx % QPCR_GENE_COLORS.length],
    isRef: cleanRefs.includes(gene),
    reporter: '',
    quencher: '',
    comments: ''
  }));
  const sampleDefs = cleanSamples.map((s, idx) => ({
    sampleId: `smp-${idx + 1}`,
    name: s.name,
    color: QPCR_SAMPLE_COLORS[idx % QPCR_SAMPLE_COLORS.length],
    group: s.group || '',
    comments: ''
  }));

  const sampleGroups = {};
  for (const s of cleanSamples) {
    if (s.group && !isNtcSampleName(s.name)) {
      sampleGroups[s.name] = s.group;
    }
  }
  const resolvedControl =
    String(controlGroup || '').trim() ||
    Object.values(sampleGroups).find((g) => /ctrl|control|wt|对照|blank/i.test(g)) ||
    Object.values(sampleGroups)[0] ||
    '';

  const wells = {};
  let cursor = 0;
  let rowCursor = 0;

  for (const gene of allGenes) {
    const groupId = groupIdByGene.get(gene);
    if (layoutMode === 'by_gene_row') {
      let colCursor = 0;
      for (const sample of sampleList) {
        for (let rep = 1; rep <= reps; rep += 1) {
          if (colCursor >= safeCols) {
            rowCursor += 1;
            colCursor = 0;
          }
          if (rowCursor >= safeRows) {
            return {
              ok: false,
              errors: [`按基因分行排布超出孔板行数上限（${safeRows} 行），请切换为「连续排布」或增大孔板规格`]
            };
          }
          const coord = formatCoord(rowCursor, colCursor);
          const isNtc = Boolean(sample.isNtc || isNtcSampleName(sample.name));
          wells[coord] = {
            coord,
            label: `${sample.name} · ${gene}`,
            groupId,
            concentration: '',
            sampleId: null,
            animalId: sample.animalId || null,
            cohortId: sample.cohortId || null,
            gene,
            sampleName: sample.name,
            sampleGroup: isNtc ? 'NTC' : sample.group,
            task: isNtc ? 'N' : 'U',
            quantity: null,
            reporter: '',
            quencher: '',
            ct: null,
            undetermined: false,
            excluded: false,
            checked: false,
            notes: isNtc ? 'NTC 无模板对照' : `复孔 #${rep}`
          };
          colCursor += 1;
        }
      }
      rowCursor += 1;
    } else {
      for (const sample of sampleList) {
        for (let rep = 1; rep <= reps; rep += 1) {
          const r = Math.floor(cursor / safeCols);
          const c = cursor % safeCols;
          const coord = formatCoord(r, c);
          const isNtc = Boolean(sample.isNtc || isNtcSampleName(sample.name));
          wells[coord] = {
            coord,
            label: `${sample.name} · ${gene}`,
            groupId,
            concentration: '',
            sampleId: null,
            animalId: sample.animalId || null,
            cohortId: sample.cohortId || null,
            gene,
            sampleName: sample.name,
            sampleGroup: isNtc ? 'NTC' : sample.group,
            task: isNtc ? 'N' : 'U',
            quantity: null,
            reporter: '',
            quencher: '',
            ct: null,
            undetermined: false,
            excluded: false,
            checked: false,
            notes: isNtc ? 'NTC 无模板对照' : `复孔 #${rep}`
          };
          cursor += 1;
        }
      }
    }
  }

  return {
    ok: true,
    errors: [],
    wells,
    groups,
    qpcrPatch: {
      refGenes: cleanRefs,
      controlGroup: resolvedControl,
      sampleGroups,
      targets,
      samples: sampleDefs
    },
    summary: {
      totalWells,
      geneCount: allGenes.length,
      sampleCount: cleanSamples.length,
      techReps: reps,
      includeNtc: Boolean(includeNtc),
      allGenes
    }
  };
}

/**
 * Compute per-gene Master Mix pipetting volumes (one tube per target/ref gene).
 */
export function calculatePerGeneMasterMix(plate, overageOverride = null) {
  const mix = plate?.masterMix || { reactionVolumeUl: 20, overagePercent: 10, reagents: [] };
  const overagePercent =
    overageOverride !== null && overageOverride !== undefined && Number.isFinite(Number(overageOverride))
      ? Math.max(0, Number(overageOverride))
      : Math.max(0, Number(mix.overagePercent ?? 10));
  const groupsById = new Map((plate?.groups || []).map((g) => [g.groupId, g]));
  const buckets = new Map();

  for (const well of Object.values(plate?.wells || {})) {
    const isOccupied = Boolean(well && (well.label || well.groupId || well.sampleId || well.animalId || well.gene));
    if (!isOccupied) continue;
    const grp = well.groupId ? groupsById.get(well.groupId) : null;
    const geneKey = String(well.gene || grp?.name || '通用体系').trim() || '通用体系';
    if (!buckets.has(geneKey)) {
      buckets.set(geneKey, {
        gene: geneKey,
        groupId: grp?.groupId || '',
        color: grp?.color || '#1E5A94',
        wellCount: 0,
        checkedCount: 0
      });
    }
    const bucket = buckets.get(geneKey);
    bucket.wellCount += 1;
    if (well.checked) bucket.checkedCount += 1;
  }

  const baseReagents = Array.isArray(mix.reagents) ? mix.reagents : [];
  const reactionVolumeUl = Number(mix.reactionVolumeUl || 20);
  const items = [];
  for (const bucket of buckets.values()) {
    const multiplier = bucket.wellCount * (1 + overagePercent / 100);
    const effectiveReactions = Math.ceil(multiplier * 10) / 10;
    const reagents = baseReagents.map((r) => {
      const perReactionUl = Number(r.perReactionUl || 0);
      return {
        ...r,
        perReactionUl,
        totalUl: roundNum(perReactionUl * multiplier, 1)
      };
    });
    const sumPerReactionUl = roundNum(
      reagents.reduce((acc, r) => acc + r.perReactionUl, 0),
      2
    );
    const totalMixUl = roundNum(reagents.reduce((acc, r) => acc + r.totalUl, 0), 1);
    items.push({
      ...bucket,
      overagePercent,
      effectiveReactions,
      reactionVolumeUl,
      sumPerReactionUl,
      totalMixUl,
      reagents
    });
  }

  return {
    overagePercent,
    reactionVolumeUl,
    geneCount: items.length,
    totalWells: items.reduce((acc, it) => acc + it.wellCount, 0),
    totalChecked: items.reduce((acc, it) => acc + it.checkedCount, 0),
    items
  };
}

