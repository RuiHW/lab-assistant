import { addDaysToDateString, diffDaysBetweenDates, toLocalDateString } from './calculations.js';

function roundNum(val, digits = 2) {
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

/**
 * Compute postnatal age and P14 tail-snip / P21 weaning milestone states for a litter.
 */
export function computeLitterMilestones(litter, breeding = {}, today = toLocalDateString(new Date())) {
  const dob = String(litter?.dob || '').trim();
  const tailSnipDays = Math.max(1, Number(breeding?.tailSnipDays ?? 14));
  const weanDays = Math.max(1, Number(breeding?.weanDays ?? 21));
  const tailSnipDate = litter?.tailSnipDate || (dob ? addDaysToDateString(dob, tailSnipDays) : '');
  const weanDate = litter?.weanDate || (dob ? addDaysToDateString(dob, weanDays) : '');
  const ageDays = dob ? Math.max(0, diffDaysBetweenDates(dob, today)) : 0;

  const stateForDate = (targetDate, isDone) => {
    if (isDone) return 'done';
    if (!targetDate) return 'upcoming';
    const diff = diffDaysBetweenDates(today, targetDate);
    if (diff < 0) return 'overdue';
    if (diff === 0) return 'today';
    return 'upcoming';
  };

  const tailDone = Boolean(litter?.weaned);
  const weanDone = Boolean(litter?.weaned);

  return {
    ageDays,
    tailSnipDays,
    weanDays,
    tailSnipDate,
    weanDate,
    daysToTailSnip: tailSnipDate ? diffDaysBetweenDates(today, tailSnipDate) : 0,
    daysToWean: weanDate ? diffDaysBetweenDates(today, weanDate) : 0,
    tailState: stateForDate(tailSnipDate, tailDone),
    weanState: stateForDate(weanDate, weanDone)
  };
}

/**
 * Aggregate Mendelian genotype distribution across offspring linked to a litter.
 */
export function computeLitterGenotypeStats(litter, cohorts = []) {
  const idSet = new Set(Array.isArray(litter?.weanedAnimalIds) ? litter.weanedAnimalIds : []);
  const litterId = litter?.litterId || '';
  const counts = {};
  let total = 0;

  for (const cohort of cohorts || []) {
    for (const animal of cohort.animals || []) {
      const matched = (litterId && animal.litterId === litterId) || idSet.has(animal.animalId);
      if (!matched) continue;
      const g = String(animal.genotype || '待鉴定').trim() || '待鉴定';
      counts[g] = (counts[g] || 0) + 1;
      total += 1;
    }
  }

  const order = ['WT', 'Het', 'KO', '待鉴定'];
  const keys = Array.from(new Set([...order.filter((k) => counts[k] > 0), ...Object.keys(counts)]));
  const items = keys.map((label) => ({
    label,
    count: counts[label] || 0,
    pct: total > 0 ? roundNum(((counts[label] || 0) / total) * 100, 1) : 0
  }));

  return { total, counts, items };
}

/**
 * Deterministically plan weaning cages and offspring animal records from a litter.
 */
export function planLitterWeaning({
  breeding,
  litter,
  targetCohort,
  maleCount = 0,
  femaleCount = 0,
  earTagPrefix = '',
  maleCageId = '',
  femaleCageId = '',
  maleCageLabel = '',
  femaleCageLabel = '',
  today = toLocalDateString(new Date())
}) {
  const mCount = Math.max(0, Math.floor(Number(maleCount) || 0));
  const fCount = Math.max(0, Math.floor(Number(femaleCount) || 0));
  const existingCageIds = new Set((targetCohort?.cages || []).map((c) => c.cageId));
  const existingAnimalIds = new Set((targetCohort?.animals || []).map((a) => a.animalId));

  const nextUniqueId = (base, takenSet) => {
    let candidate = base;
    let i = 2;
    while (takenSet.has(candidate)) {
      candidate = `${base}-${i}`;
      i += 1;
    }
    takenSet.add(candidate);
    return candidate;
  };

  const prefix = String(earTagPrefix || `${breeding?.name || 'Litter'}-${litter?.dob?.slice(5).replace('-', '') || 'W'}`)
    .trim()
    .replace(/\s+/g, '-');

  const newCages = [];
  const newAnimals = [];
  let seq = 1;

  const ensureCage = (desiredId, label, sexLabel) => {
    const cleanId = String(desiredId || '').trim();
    if (cleanId && existingCageIds.has(cleanId)) {
      return cleanId;
    }
    const cid = nextUniqueId(cleanId || `${prefix}-${sexLabel === '雄' ? 'M' : 'F'}1`, existingCageIds);
    newCages.push({
      cageId: cid,
      label: String(label || `${breeding?.name || '离乳'} ${sexLabel}笼`).trim(),
      location: breeding?.cageLabel || '',
      group: breeding?.strain || '',
      checkIntervalDays: 7,
      checkPurpose: `离乳后常规巡检（${breeding?.name || ''}）`,
      nextCheckAt: addDaysToDateString(today, 7),
      lastCheckedAt: null,
      checkHistory: []
    });
    return cid;
  };

  const safeBase = prefix.replace(/[^A-Za-z0-9._-]/g, '') || 'pup';
  const pushOffspring = (sex, count, cageId) => {
    for (let i = 0; i < count; i += 1) {
      const aid = nextUniqueId(`${safeBase}-${sex}${i + 1}`, existingAnimalIds);
      const earTag = `${prefix}-${seq}`;
      seq += 1;
      newAnimals.push({
        animalId: aid,
        cageId,
        earTag,
        sex,
        group: `${breeding?.name || 'Breeding'}`,
        genotype: '待鉴定',
        status: 'alive',
        dob: litter?.dob || '',
        fatherId: breeding?.fatherAnimalId || breeding?.fatherEarTag || null,
        motherId: breeding?.motherAnimalId || breeding?.motherEarTag || null,
        breedingId: breeding?.breedingId || null,
        litterId: litter?.litterId || null,
        weights: [],
        notes: `离乳自 ${breeding?.name || ''}（DOB ${litter?.dob || ''}）`
      });
    }
  };

  if (mCount > 0) {
    const mCid = ensureCage(maleCageId, maleCageLabel, '雄');
    pushOffspring('M', mCount, mCid);
  }
  if (fCount > 0) {
    const fCid = ensureCage(femaleCageId, femaleCageLabel, '雌');
    pushOffspring('F', fCount, fCid);
  }

  return {
    newCages,
    newAnimals,
    summary: `计划离乳建档 ${mCount} 雄 ${fCount} 雌（共 ${newAnimals.length} 只），新建笼位 ${newCages.length} 个`
  };
}

const SERIES_COLORS_LIGHT = ['#386650', '#B46917', '#4F6296', '#9E3A32', '#6B5A8E', '#2F7A82'];
const SERIES_COLORS_DARK = ['#67A989', '#E09F52', '#8FA4DA', '#E07A70', '#B5A1DC', '#6ABBC4'];

/**
 * Aggregate lightweight body weight (g) records into group/genotype longitudinal Mean ± SD series.
 */
export function computeWeightSeries(cohort, { groupBy = 'group', dark = false } = {}) {
  const palette = dark ? SERIES_COLORS_DARK : SERIES_COLORS_LIGHT;
  const rows = [];
  const dateSet = new Set();
  const groupSet = new Set();
  const bucketMap = new Map();

  for (const animal of cohort?.animals || []) {
    const gRaw = groupBy === 'genotype'
      ? (animal.genotype || '待鉴定')
      : (animal.group || '默认组');
    const group = String(gRaw).trim() || '默认组';

    for (const w of animal.weights || []) {
      const date = String(w.date || '').trim();
      const grams = Number(w.grams);
      if (!date || !Number.isFinite(grams) || grams <= 0) continue;
      dateSet.add(date);
      groupSet.add(group);
      const key = `${group}\u0000${date}`;
      if (!bucketMap.has(key)) bucketMap.set(key, []);
      bucketMap.get(key).push(grams);
      rows.push({
        animalId: animal.animalId,
        earTag: animal.earTag || '',
        sex: animal.sex || '',
        cageId: animal.cageId || '',
        group: animal.group || '默认组',
        genotype: animal.genotype || '待鉴定',
        date,
        grams: roundNum(grams, 2),
        note: w.note || ''
      });
    }
  }

  const dates = Array.from(dateSet).sort((a, b) => a.localeCompare(b));
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.animalId.localeCompare(b.animalId));
  const groupNames = Array.from(groupSet);

  const groups = groupNames.map((name, idx) => {
    const points = dates
      .map((date) => {
        const vals = bucketMap.get(`${name}\u0000${date}`) || [];
        if (!vals.length) return null;
        const mean = calcMean(vals);
        const sd = calcSampleSd(vals, mean);
        return {
          date,
          n: vals.length,
          mean: roundNum(mean, 2),
          sd: roundNum(sd, 2),
          values: vals.map((v) => roundNum(v, 2))
        };
      })
      .filter(Boolean);
    return {
      name,
      color: palette[idx % palette.length],
      points
    };
  });

  return { groupBy, dates, groups, rows };
}

/**
 * Render an 880×420 longitudinal body weight (g) Mean ± SD line chart SVG.
 */
export function renderWeightChartSvg(series, { title = '小鼠体重曲线', dark = false } = {}) {
  const width = 880;
  const height = 420;
  const pal = dark
    ? { bg: '#171B19', axis: '#64746C', grid: 'rgba(220, 232, 226, 0.1)', text: '#E9EFEA', muted: '#94A39B' }
    : { bg: '#FFFFFF', axis: '#47504A', grid: 'rgba(24, 30, 26, 0.08)', text: '#181B19', muted: '#6C7570' };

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

  const dates = series?.dates || [];
  const groups = series?.groups || [];
  if (!dates.length || !groups.length) {
    add(`<text x="${width / 2}" y="${height / 2 - 6}" text-anchor="middle" font-size="14" font-weight="600" fill="${pal.muted}">暂无体重记录</text>`);
    add(`<text x="${width / 2}" y="${height / 2 + 18}" text-anchor="middle" font-size="12" fill="${pal.muted}">请在笼位卡片点击「称重」批量录入体重 (g)</text>`);
    add('</svg>');
    return parts.join('');
  }

  add(`<text x="34" y="34" font-size="16" font-weight="700" fill="${pal.text}">${escXml(title)}</text>`);
  add(`<text x="34" y="54" font-size="11.5" fill="${pal.muted}">按${series.groupBy === 'genotype' ? '基因型' : '分组'}汇总 · Mean ± SD（单位：g）</text>`);

  // Legend
  let lx = width - 34;
  for (let i = groups.length - 1; i >= 0; i -= 1) {
    const g = groups[i];
    const labelW = Math.max(46, g.name.length * 10 + 22);
    lx -= labelW;
    add(`<circle cx="${lx}" cy="40" r="4.5" fill="${g.color}"/>`);
    add(`<text x="${lx + 9}" y="44" font-size="11" font-weight="600" fill="${pal.text}">${escXml(g.name)}</text>`);
    lx -= 12;
  }

  const plotX = 76;
  const plotY = 82;
  const plotW = 764;
  const plotH = 272;
  const plotBottom = plotY + plotH;

  let minY = Infinity;
  let maxY = -Infinity;
  for (const g of groups) {
    for (const pt of g.points) {
      minY = Math.min(minY, pt.mean - pt.sd);
      maxY = Math.max(maxY, pt.mean + pt.sd);
    }
  }
  const pad = Math.max(1.5, (maxY - minY) * 0.16);
  const yMin = Math.max(0, Math.floor(minY - pad));
  const yMax = Math.ceil(maxY + pad);
  const ySpan = Math.max(1, yMax - yMin);

  const dateIndex = new Map(dates.map((d, i) => [d, i]));
  const xToPx = (date) => {
    if (dates.length === 1) return plotX + plotW / 2;
    return plotX + (dateIndex.get(date) / (dates.length - 1)) * plotW;
  };
  const yToPx = (v) => plotBottom - ((v - yMin) / ySpan) * plotH;

  for (let i = 0; i <= 5; i += 1) {
    const val = yMin + (ySpan * i) / 5;
    const py = yToPx(val);
    add(`<line x1="${plotX}" y1="${py.toFixed(1)}" x2="${plotX + plotW}" y2="${py.toFixed(1)}" stroke="${pal.grid}" stroke-width="1"/>`);
    add(`<text class="mono" x="${plotX - 10}" y="${(py + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" fill="${pal.muted}">${val.toFixed(1)}</text>`);
  }

  add(`<line x1="${plotX}" y1="${plotY}" x2="${plotX}" y2="${plotBottom}" stroke="${pal.axis}" stroke-width="1.3"/>`);
  add(`<line x1="${plotX}" y1="${plotBottom}" x2="${plotX + plotW}" y2="${plotBottom}" stroke="${pal.axis}" stroke-width="1.3"/>`);

  // X date ticks (max ~8 readable ticks)
  const stride = Math.max(1, Math.ceil(dates.length / 8));
  dates.forEach((d, idx) => {
    if (idx % stride !== 0 && idx !== dates.length - 1) return;
    const px = xToPx(d);
    add(`<line x1="${px.toFixed(1)}" y1="${plotBottom}" x2="${px.toFixed(1)}" y2="${plotBottom + 5}" stroke="${pal.axis}" stroke-width="1.2"/>`);
    add(`<text class="mono" x="${px.toFixed(1)}" y="${plotBottom + 20}" text-anchor="middle" font-size="10" fill="${pal.muted}">${escXml(d.slice(5))}</text>`);
  });

  // Lines, SD bars, dots
  for (const g of groups) {
    if (!g.points.length) continue;
    if (g.points.length >= 2) {
      const dAttr = g.points
        .map((pt, i) => `${i === 0 ? 'M' : 'L'}${xToPx(pt.date).toFixed(1)},${yToPx(pt.mean).toFixed(1)}`)
        .join(' ');
      add(`<path d="${dAttr}" fill="none" stroke="${g.color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`);
    }
    for (const pt of g.points) {
      const cx = xToPx(pt.date);
      const cy = yToPx(pt.mean);
      if (pt.sd > 0) {
        const yTop = yToPx(pt.mean + pt.sd);
        const yBot = yToPx(Math.max(yMin, pt.mean - pt.sd));
        add(`<line x1="${cx.toFixed(1)}" y1="${yTop.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yBot.toFixed(1)}" stroke="${g.color}" stroke-width="1.4" stroke-opacity="0.75"/>`);
        add(`<line x1="${(cx - 4).toFixed(1)}" y1="${yTop.toFixed(1)}" x2="${(cx + 4).toFixed(1)}" y2="${yTop.toFixed(1)}" stroke="${g.color}" stroke-width="1.4"/>`);
        add(`<line x1="${(cx - 4).toFixed(1)}" y1="${yBot.toFixed(1)}" x2="${(cx + 4).toFixed(1)}" y2="${yBot.toFixed(1)}" stroke="${g.color}" stroke-width="1.4"/>`);
      }
      add(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" fill="${g.color}" stroke="${pal.bg}" stroke-width="1.5"/>`);
    }
  }

  add(`<text x="34" y="${height - 16}" font-size="10" fill="${pal.muted}">纵轴：体重 (g) · 横轴：日期（月-日）</text>`);
  add('</svg>');
  return parts.join('');
}

/**
 * Format UTF-8 BOM CSV for mouse weight records and group summaries.
 */
export function formatWeightCsv(series, cohortName = 'Cohort') {
  const lines = [];
  lines.push(['[Individual Weights]', cohortName].map(csvCell).join(','));
  lines.push(['Date', 'Animal_ID', 'Ear_Tag', 'Sex', 'Cage', 'Group', 'Genotype', 'Weight_g', 'Note'].join(','));
  for (const r of series?.rows || []) {
    lines.push([r.date, r.animalId, r.earTag, r.sex, r.cageId, r.group, r.genotype, r.grams, r.note].map(csvCell).join(','));
  }

  lines.push('');
  lines.push(['[Group Mean±SD]', `groupBy=${series?.groupBy || 'group'}`].map(csvCell).join(','));
  lines.push(['Group', 'Date', 'n', 'Mean_g', 'SD_g'].join(','));
  for (const g of series?.groups || []) {
    for (const pt of g.points || []) {
      lines.push([g.name, pt.date, pt.n, pt.mean, pt.sd].map(csvCell).join(','));
    }
  }

  return '\uFEFF' + lines.join('\r\n');
}
