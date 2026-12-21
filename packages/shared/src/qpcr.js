/**
 * Zero-dependency qPCR ΔΔCt engine:
 * - Bio-Rad CFX / ABI QuantStudio / generic CSV & Excel TSV paste parser
 * - Technical replicates -> Biological samples -> Group Mean ± SD pipeline
 * - Multi-reference gene arithmetic mean, SD outlier & Undetermined flagging
 * - Pure JS exploratory two-tailed Welch's t-test (Lanczos log-gamma + incomplete beta)
 * - Publication-ready 880×440 SVG scatter bar chart & UTF-8 BOM Prism CSV export
 */

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, Number(v) || 0));
}

function roundNum(val, digits = 4) {
  if (!Number.isFinite(val)) return 0;
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function calcMean(values) {
  if (!values.length) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function calcSampleSd(values, mean = calcMean(values)) {
  if (values.length < 2) return 0;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(Math.max(0, variance));
}

function escXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function csvCell(val) {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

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
  const s = String(sampleName || '').trim();
  if (!s) return 'Unassigned';
  const stripped = s.replace(/[\s_\-#]*\d+$/, '').trim();
  return stripped || s;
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

/**
 * Compute strict Technical Replicates -> Biological Samples -> Group Mean ± SD Livak 2^-ΔΔCt quantification.
 */
export function computeQpcrDdct(plate) {
  const qpcrCfg = plate?.qpcr || {};
  const sdThreshold = clamp(qpcrCfg.sdThreshold ?? 0.5, 0.1, 5);
  const configuredRefGenes = Array.isArray(qpcrCfg.refGenes) ? qpcrCfg.refGenes.filter(Boolean) : [];
  const sampleGroupsCfg = qpcrCfg.sampleGroups || {};
  const controlGroupCfg = String(qpcrCfg.controlGroup || '').trim();

  const wells = Object.values(plate?.wells || {});
  const wellRows = [];
  const geneSet = new Set();
  const sampleSet = new Set();
  const sampleGroupHint = new Map();

  for (const w of wells) {
    if (!w) continue;
    const gene = String(w.gene || '').trim();
    const ctNum = w.ct !== null && w.ct !== undefined && w.ct !== '' ? Number(w.ct) : null;
    const hasValidCt = Number.isFinite(ctNum) && ctNum > 0;
    const undetermined = Boolean(w.undetermined);
    if (!gene || (!hasValidCt && !undetermined)) continue;

    const sampleName = String(w.sampleName || w.label || w.coord || '').trim();
    const explicitGroup = String(sampleGroupsCfg[sampleName] || w.sampleGroup || '').trim();
    const group = explicitGroup || inferSampleGroupName(sampleName);
    if (explicitGroup && !sampleGroupHint.has(sampleName)) {
      sampleGroupHint.set(sampleName, explicitGroup);
    }

    geneSet.add(gene);
    sampleSet.add(sampleName);
    wellRows.push({
      coord: w.coord,
      sampleName,
      group,
      gene,
      ct: hasValidCt ? roundNum(ctNum, 3) : null,
      undetermined,
      excluded: Boolean(w.excluded)
    });
  }

  wellRows.sort((a, b) => a.gene.localeCompare(b.gene) || a.sampleName.localeCompare(b.sampleName) || a.coord.localeCompare(b.coord));

  const allGenes = Array.from(geneSet);
  const allSamples = Array.from(sampleSet);
  const suggestedRefGene = allGenes.find((g) => REF_GENE_RE.test(g.trim())) || '';
  const activeRefGenes = configuredRefGenes.filter((g) => geneSet.has(g));
  const targetGenes = allGenes.filter((g) => !activeRefGenes.includes(g));

  // Technical replicate aggregation: (sampleName, gene)
  const techMap = new Map();
  for (const row of wellRows) {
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
      activeCount: activeCts.length,
      totalCount: list.length,
      meanCt: meanCt !== null ? roundNum(meanCt, 3) : null,
      sd: roundNum(sd, 3),
      hasUndetermined,
      highSd
    };
    techStats.push(stat);
    techLookup.set(key, stat);

    // Annotate wellRows for QC table
    for (const r of list) {
      r.techSd = stat.sd;
      r.techMeanCt = stat.meanCt;
      r.highSd = highSd;
      r.flagged = highSd || r.undetermined;
    }
  }

  // Group options inferred from active samples
  const groupSet = new Set();
  for (const s of allSamples) {
    const g = String(sampleGroupsCfg[s] || sampleGroupHint.get(s) || inferSampleGroupName(s)).trim();
    if (g) groupSet.add(g);
  }
  const allGroups = Array.from(groupSet);
  const controlGroup = controlGroupCfg && allGroups.includes(controlGroupCfg)
    ? controlGroupCfg
    : allGroups.find((g) => /^(ctrl|control|wt|nc|mock|vehicle|对照)/i.test(g)) || allGroups[0] || '';

  // Per-sample reference Ct (arithmetic mean of selected ref genes)
  const refCtBySample = new Map();
  for (const s of allSamples) {
    const rCts = [];
    for (const rg of activeRefGenes) {
      const st = techLookup.get(`${s}\u0000${rg}`);
      if (st && st.meanCt !== null) rCts.push(st.meanCt);
    }
    if (rCts.length > 0) {
      refCtBySample.set(s, calcMean(rCts));
    }
  }

  // Biological sample ΔΔCt & Group summaries per target gene
  const targets = targetGenes.map((gene) => {
    const sampleRows = [];
    for (const s of allSamples) {
      const tStat = techLookup.get(`${s}\u0000${gene}`);
      const refCt = refCtBySample.get(s);
      if (!tStat || tStat.meanCt === null || refCt === undefined) continue;
      const group = String(sampleGroupsCfg[s] || sampleGroupHint.get(s) || inferSampleGroupName(s)).trim();
      const deltaCt = tStat.meanCt - refCt;
      sampleRows.push({
        sampleName: s,
        group,
        targetCt: roundNum(tStat.meanCt, 3),
        targetSd: tStat.sd,
        refCt: roundNum(refCt, 3),
        deltaCt,
        deltaDeltaCt: null,
        foldChange: null,
        techFlagged: tStat.highSd || tStat.hasUndetermined
      });
    }

    const ctrlDeltas = sampleRows.filter((r) => r.group === controlGroup).map((r) => r.deltaCt);
    const isNormalized = ctrlDeltas.length > 0;
    const ctrlMeanDeltaCt = isNormalized ? calcMean(ctrlDeltas) : 0;

    const finalRows = sampleRows.map((r) => {
      const ddct = isNormalized ? r.deltaCt - ctrlMeanDeltaCt : r.deltaCt;
      const fc = isNormalized ? 2 ** (-ddct) : 2 ** (-r.deltaCt);
      return {
        ...r,
        deltaCt: roundNum(r.deltaCt, 3),
        deltaDeltaCt: roundNum(ddct, 3),
        foldChange: roundNum(fc, 4)
      };
    });

    const groupOrder = [];
    const buckets = new Map();
    for (const r of finalRows) {
      if (!buckets.has(r.group)) {
        groupOrder.push(r.group);
        buckets.set(r.group, []);
      }
      buckets.get(r.group).push(r.foldChange);
    }

    const ctrlVals = buckets.get(controlGroup) || [];
    const groups = groupOrder.map((gName) => {
      const values = buckets.get(gName) || [];
      const mean = calcMean(values);
      const sd = calcSampleSd(values, mean);
      const welch = gName !== controlGroup && isNormalized ? computeWelchTTest(values, ctrlVals) : null;
      return {
        group: gName,
        n: values.length,
        values: values.map((v) => roundNum(v, 4)),
        mean: roundNum(mean, 4),
        sd: roundNum(sd, 4),
        welch
      };
    });

    return {
      gene,
      isNormalized,
      controlGroup: isNormalized ? controlGroup : '',
      controlMeanDeltaCt: roundNum(ctrlMeanDeltaCt, 3),
      sampleRows: finalRows,
      groups
    };
  });

  return {
    sdThreshold,
    allGenes,
    allSamples,
    allGroups,
    refGenes: activeRefGenes,
    suggestedRefGene,
    targetGenes,
    controlGroup,
    wellRows,
    techStats,
    flaggedCount: wellRows.filter((r) => r.flagged && !r.excluded).length,
    targets
  };
}

/**
 * Render an 880×440 publication-grade qPCR 2^-ΔΔCt bar chart SVG with Mean ± SD,
 * individual biological replicate scatter dots, Ctrl = 1.0 guide, and exploratory Welch markers.
 */
export function renderQpcrChartSvg(result, { gene = null, dark = false } = {}) {
  const width = 880;
  const height = 440;
  const pal = dark
    ? {
        bg: '#171B19',
        axis: '#64746C',
        grid: 'rgba(220, 232, 226, 0.1)',
        text: '#E9EFEA',
        muted: '#94A39B',
        bar: '#67A989',
        barStroke: '#82BF9F',
        dot: '#E9EFEA',
        dotStroke: '#171B19',
        refLine: '#E09F52',
        sig: '#82BF9F'
      }
    : {
        bg: '#FFFFFF',
        axis: '#47504A',
        grid: 'rgba(24, 30, 26, 0.08)',
        text: '#181B19',
        muted: '#6C7570',
        bar: '#386650',
        barStroke: '#2B513F',
        dot: '#181B19',
        dotStroke: '#FFFFFF',
        refLine: '#B46917',
        sig: '#2B513F'
      };

  const targets = result?.targets || [];
  const target = (gene ? targets.find((t) => t.gene === gene) : null) || targets[0] || null;
  const parts = [];
  const add = (s) => parts.push(s);

  add(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  add(
    '<style>' +
      'text{font-family:"PingFang SC","Noto Sans SC",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}' +
      '.mono{font-family:"JetBrains Mono","SFMono-Regular",ui-monospace,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums;}' +
      '</style>'
  );
  add(`<rect x="0" y="0" width="${width}" height="${height}" rx="16" fill="${pal.bg}"/>`);

  if (!target || !target.groups.length) {
    add(`<text x="${width / 2}" y="${height / 2 - 6}" text-anchor="middle" font-size="14" font-weight="600" fill="${pal.muted}">尚无 qPCR ΔΔCt 定量结果</text>`);
    add(`<text x="${width / 2}" y="${height / 2 + 18}" text-anchor="middle" font-size="12" fill="${pal.muted}">请导入 Ct 表格并至少勾选 1 个内参基因</text>`);
    add('</svg>');
    return parts.join('');
  }

  const refLabel = (result.refGenes || []).join(' + ') || 'Ref';
  add(`<text x="34" y="34" font-size="16" font-weight="700" fill="${pal.text}">${escXml(target.gene)} 相对表达量 (2^-ΔΔCt)</text>`);
  add(`<text x="34" y="54" font-size="11.5" fill="${pal.muted}">内参：${escXml(refLabel)} · ${target.isNormalized ? `对照组 ${escXml(target.controlGroup)} = 1.0` : '未找到对照组（显示 2^-ΔCt）'} · Mean ± SD（含生物样本散点）</text>`);

  const plotX = 88;
  const plotY = 86;
  const plotW = 752;
  const plotH = 264;
  const plotBottom = plotY + plotH;

  let maxDataVal = target.isNormalized ? 1.2 : 0;
  for (const g of target.groups) {
    maxDataVal = Math.max(maxDataVal, g.mean + g.sd, ...(g.values || []));
  }
  const yMax = maxDataVal > 0 ? maxDataVal * 1.24 : 1;
  const yToPx = (v) => plotBottom - (clamp(v, 0, yMax) / yMax) * plotH;

  for (let i = 0; i <= 5; i += 1) {
    const val = (yMax * i) / 5;
    const py = yToPx(val);
    add(`<line x1="${plotX}" y1="${py.toFixed(1)}" x2="${plotX + plotW}" y2="${py.toFixed(1)}" stroke="${pal.grid}" stroke-width="1"/>`);
    const fmt = yMax >= 100 ? Math.round(val).toString() : val.toFixed(2);
    add(`<text class="mono" x="${plotX - 10}" y="${(py + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" fill="${pal.muted}">${fmt}</text>`);
  }

  if (target.isNormalized) {
    const refY = yToPx(1.0);
    add(`<line x1="${plotX}" y1="${refY.toFixed(1)}" x2="${plotX + plotW}" y2="${refY.toFixed(1)}" stroke="${pal.refLine}" stroke-width="1.4" stroke-dasharray="5 4"/>`);
    add(`<text class="mono" x="${plotX + plotW - 4}" y="${(refY - 6).toFixed(1)}" text-anchor="end" font-size="10" font-weight="600" fill="${pal.refLine}">Ctrl = 1.0</text>`);
  }

  add(`<line x1="${plotX}" y1="${plotY}" x2="${plotX}" y2="${plotBottom}" stroke="${pal.axis}" stroke-width="1.3"/>`);
  add(`<line x1="${plotX}" y1="${plotBottom}" x2="${plotX + plotW}" y2="${plotBottom}" stroke="${pal.axis}" stroke-width="1.3"/>`);

  const nGroups = target.groups.length;
  const slotW = plotW / Math.max(1, nGroups);
  const barW = Math.min(72, slotW * 0.52);

  target.groups.forEach((g, idx) => {
    const cx = plotX + idx * slotW + slotW / 2;
    const barTop = yToPx(g.mean);
    const barH = Math.max(1, plotBottom - barTop);
    add(`<rect x="${(cx - barW / 2).toFixed(1)}" y="${barTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="6" fill="${pal.bar}" fill-opacity="0.72" stroke="${pal.barStroke}" stroke-width="1.2"/>`);

    if (g.sd > 0) {
      const errTop = yToPx(g.mean + g.sd);
      const errBot = yToPx(Math.max(0, g.mean - g.sd));
      const capW = Math.min(18, barW * 0.34);
      add(`<line x1="${cx.toFixed(1)}" y1="${errTop.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${errBot.toFixed(1)}" stroke="${pal.text}" stroke-width="1.5"/>`);
      add(`<line x1="${(cx - capW / 2).toFixed(1)}" y1="${errTop.toFixed(1)}" x2="${(cx + capW / 2).toFixed(1)}" y2="${errTop.toFixed(1)}" stroke="${pal.text}" stroke-width="1.5"/>`);
      add(`<line x1="${(cx - capW / 2).toFixed(1)}" y1="${errBot.toFixed(1)}" x2="${(cx + capW / 2).toFixed(1)}" y2="${errBot.toFixed(1)}" stroke="${pal.text}" stroke-width="1.5"/>`);
    }

    const dotCount = g.values.length;
    g.values.forEach((v, di) => {
      const jitterSpread = Math.min(barW * 0.55, 28);
      const offset = dotCount <= 1 ? 0 : (di / (dotCount - 1) - 0.5) * jitterSpread;
      add(`<circle cx="${(cx + offset).toFixed(1)}" cy="${yToPx(v).toFixed(1)}" r="4" fill="${pal.dot}" stroke="${pal.dotStroke}" stroke-width="1.3"/>`);
    });

    const labelVal = yMax >= 100 ? Math.round(g.mean).toString() : g.mean.toFixed(2);
    const valY = Math.max(plotY + 14, yToPx(g.mean + g.sd) - 8);
    add(`<text class="mono" x="${cx.toFixed(1)}" y="${valY.toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${pal.text}">${labelVal}</text>`);

    if (g.welch) {
      add(`<text class="mono" x="${cx.toFixed(1)}" y="${Math.max(plotY, valY - 14).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="${pal.sig}">${escXml(g.welch.stars)}</text>`);
    }

    add(`<text x="${cx.toFixed(1)}" y="${(plotBottom + 20).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="600" fill="${pal.text}">${escXml(g.group)}</text>`);
    add(`<text class="mono" x="${cx.toFixed(1)}" y="${(plotBottom + 36).toFixed(1)}" text-anchor="middle" font-size="10" fill="${pal.muted}">n=${g.n}</text>`);
  });

  add(`<text x="34" y="${height - 16}" font-size="10" fill="${pal.muted}">注：技术复孔先取均值合并至生物样本再做组间汇总；探索性 Welch t 检验仅供参考（* p&lt;0.05, ** p&lt;0.01, *** p&lt;0.001）。</text>`);
  add('</svg>');
  return parts.join('');
}

/**
 * Format UTF-8 BOM CSV ready for Excel / GraphPad Prism.
 */
export function formatQpcrCsv(result, plateName = 'qPCR') {
  const lines = [];
  lines.push(['[Well Details]', plateName].map(csvCell).join(','));
  lines.push(['Well', 'Sample', 'Group', 'Gene', 'Ct', 'Undetermined', 'Excluded', 'Tech_Mean_Ct', 'Tech_SD', 'QC_Flag'].join(','));
  for (const r of result?.wellRows || []) {
    lines.push([
      r.coord,
      r.sampleName,
      r.group,
      r.gene,
      r.ct ?? '',
      r.undetermined ? 'Yes' : 'No',
      r.excluded ? 'Yes' : 'No',
      r.techMeanCt ?? '',
      r.techSd ?? '',
      r.flagged ? (r.undetermined ? 'Undetermined' : 'High SD') : 'OK'
    ].map(csvCell).join(','));
  }

  lines.push('');
  lines.push('[Sample ΔΔCt]');
  lines.push(['Gene', 'Sample', 'Group', 'Target_Ct', 'Ref_Ct', 'Delta_Ct', 'Delta_Delta_Ct', 'Fold_Change_2^-ddCt'].join(','));
  for (const t of result?.targets || []) {
    for (const sr of t.sampleRows || []) {
      lines.push([
        t.gene,
        sr.sampleName,
        sr.group,
        sr.targetCt,
        sr.refCt,
        sr.deltaCt,
        sr.deltaDeltaCt,
        sr.foldChange
      ].map(csvCell).join(','));
    }
  }

  lines.push('');
  lines.push('[Group Summary]');
  lines.push(['Gene', 'Group', 'n', 'Mean', 'SD', 'Welch_t', 'Welch_p_Exploratory', 'Stars', 'Individual_Values'].join(','));
  for (const t of result?.targets || []) {
    for (const g of t.groups || []) {
      lines.push([
        t.gene,
        g.group,
        g.n,
        g.mean,
        g.sd,
        g.welch?.t ?? '',
        g.welch?.p ?? '',
        g.welch?.stars ?? '',
        (g.values || []).join(';')
      ].map(csvCell).join(','));
    }
  }

  return '\uFEFF' + lines.join('\r\n');
}
