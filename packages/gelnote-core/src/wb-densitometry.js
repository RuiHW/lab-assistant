import { clamp, median } from './math.js';

function escXml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function roundNum(val, digits = 3) {
  const f = Math.pow(10, digits);
  return Math.round((Number(val) || 0) * f) / f;
}

/**
 * Infer experimental group name from lane label by stripping trailing replicate suffix.
 * e.g. "Ctrl-1" -> "Ctrl", "KO_2" -> "KO", "Treat 3" -> "Treat", "WT(1)" -> "WT".
 */
export function inferLaneGroupName(label) {
  const raw = String(label || '').trim();
  if (!raw) return 'Group';
  const stripped = raw.replace(/(?:[\s\-_#]+|\()(\d+)\)?$/, '').trim();
  return stripped || raw;
}

/**
 * Split normalized strip width into N equal-width ROI boxes for Western Blot densitometry.
 */
export function generateEqualLaneRois(
  laneLabels = [],
  { yPct = 0.24, hPct = 0.52, padXPct = 0.04, gapPct = 0.015 } = {}
) {
  const labels = Array.isArray(laneLabels) && laneLabels.length > 0 ? laneLabels : ['Lane 1', 'Lane 2'];
  const n = labels.length;
  const usable = Math.max(0.1, 1 - padXPct * 2);
  const safeGap = n > 1 ? Math.min(gapPct, (usable * 0.45) / (n - 1)) : 0;
  const wPct = Math.max(0.02, (usable - safeGap * (n - 1)) / n);
  const clampedY = clamp(Number(yPct), 0.02, 0.94);
  const clampedH = clamp(Number(hPct), 0.04, 1 - clampedY);

  return labels.map((lbl, idx) => ({
    id: `roi-${idx + 1}`,
    laneIndex: idx,
    laneLabel: String(lbl || `Lane ${idx + 1}`),
    xPct: roundNum(padXPct + idx * (wPct + safeGap), 4),
    yPct: roundNum(clampedY, 4),
    wPct: roundNum(wPct, 4),
    hPct: roundNum(clampedH, 4)
  }));
}

/**
 * Measure Western Blot band densitometry strictly from RAW unmodified ImageData.
 * Local background is estimated via the median signal of thin strips above & below each ROI.
 */
export function measureStripDensitometry(
  rawImageData,
  rois = [],
  { polarity = 'dark_on_light', bgMarginPct = 0.14 } = {}
) {
  if (!rawImageData || !rawImageData.data || !rawImageData.width || !rawImageData.height) {
    return [];
  }
  const { width, height, data } = rawImageData;
  const isLightOnDark = polarity === 'light_on_dark';

  const signalAt = (x, y) => {
    const idx = (y * width + x) * 4;
    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    return isLightOnDark ? lum : 255 - lum;
  };

  return (Array.isArray(rois) ? rois : []).map((roi, rIdx) => {
    const x0 = Math.max(0, Math.min(width - 1, Math.floor(clamp(roi.xPct, 0, 0.99) * width)));
    const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil(clamp(roi.xPct + roi.wPct, 0.01, 1) * width)));
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(clamp(roi.yPct, 0, 0.99) * height)));
    const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil(clamp(roi.yPct + roi.hPct, 0.01, 1) * height)));

    const marginPx = Math.max(2, Math.round((y1 - y0) * bgMarginPct));
    const bgSamples = [];

    const topStart = Math.max(0, y0 - marginPx);
    for (let y = topStart; y < y0; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        bgSamples.push(signalAt(x, y));
      }
    }
    const botEnd = Math.min(height, y1 + marginPx);
    for (let y = y1; y < botEnd; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        bgSamples.push(signalAt(x, y));
      }
    }
    // Fallback to ROI top/bottom border rows if ROI touches canvas edges
    if (bgSamples.length === 0) {
      for (let x = x0; x < x1; x += 1) {
        bgSamples.push(signalAt(x, y0));
        if (y1 - 1 > y0) bgSamples.push(signalAt(x, y1 - 1));
      }
    }

    const bgMedian = bgSamples.length > 0 ? median(bgSamples) : 0;
    let sumRaw = 0;
    let netIntDen = 0;
    let areaPx = 0;

    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const sig = signalAt(x, y);
        sumRaw += sig;
        const net = sig - bgMedian;
        if (net > 0) netIntDen += net;
        areaPx += 1;
      }
    }

    return {
      roiId: String(roi.id || `roi-${rIdx + 1}`),
      laneIndex: Number.isInteger(roi.laneIndex) ? roi.laneIndex : rIdx,
      laneLabel: String(roi.laneLabel || `Lane ${rIdx + 1}`),
      rawMean: roundNum(areaPx > 0 ? sumRaw / areaPx : 0, 2),
      bgMedian: roundNum(bgMedian, 2),
      netIntDen: roundNum(netIntDen, 1),
      areaPx
    };
  });
}

function calcMean(vals) {
  if (!vals.length) return 0;
  return vals.reduce((acc, v) => acc + v, 0) / vals.length;
}

function calcSampleSd(vals, mean) {
  if (vals.length <= 1) return 0;
  const variance = vals.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / (vals.length - 1);
  return Math.sqrt(Math.max(0, variance));
}

/**
 * Compute loading-control normalized ratios, group-normalized fold change (control mean = 1.0),
 * and per-group Mean ± SD summaries for all measured target strips.
 */
export function computeWbQuantSummary(wbAssay) {
  const strips = Array.isArray(wbAssay?.strips) ? wbAssay.strips : [];
  const laneLabels =
    Array.isArray(wbAssay?.laneHeaderLabels) && wbAssay.laneHeaderLabels.length > 0
      ? wbAssay.laneHeaderLabels
      : (wbAssay?.lanes || []).filter((l) => !l.isMarker).map((l) => l.label);

  const densCfg = wbAssay?.densitometry || {};
  const explicitControl = densCfg.controlStripId
    ? strips.find((s) => s.id === densCfg.controlStripId) || null
    : null;
  const controlStrip = explicitControl || strips.find((s) => s.isLoadingControl) || null;
  const controlByIdx = new Map();
  if (controlStrip) {
    for (const m of controlStrip.measurements || []) {
      controlByIdx.set(m.laneIndex, Number(m.netIntDen) || 0);
    }
  }

  const configuredGroups = Array.isArray(densCfg.laneGroups) ? densCfg.laneGroups : [];
  const resolveGroup = (laneIdx, laneLabel) => {
    const g = String(configuredGroups[laneIdx] || '').trim();
    return g || inferLaneGroupName(laneLabel);
  };

  const targets = strips
    .filter((s) => (s.measurements || []).length > 0 && (!controlStrip || s.id !== controlStrip.id || strips.length === 1))
    .map((strip) => {
      const hasControl = Boolean(controlStrip && controlStrip.id !== strip.id);
      const rawRows = (strip.measurements || [])
        .slice()
        .sort((a, b) => a.laneIndex - b.laneIndex)
        .map((m) => {
          const lbl = laneLabels[m.laneIndex] || m.laneLabel || `Lane ${m.laneIndex + 1}`;
          const ctrlVal = hasControl ? controlByIdx.get(m.laneIndex) ?? 0 : null;
          const targetVal = Number(m.netIntDen) || 0;
          const ratio = hasControl ? (ctrlVal > 0 ? targetVal / ctrlVal : 0) : targetVal;
          const group = resolveGroup(m.laneIndex, lbl);
          return {
            laneIndex: m.laneIndex,
            laneLabel: lbl,
            group,
            rawMean: m.rawMean,
            bgMedian: m.bgMedian,
            netIntDen: targetVal,
            controlIntDen: ctrlVal,
            ratio,
            normalized: ratio
          };
        });

      const controlGroupName = String(densCfg.controlGroup || '').trim();
      let controlMean = 0;
      let isControlNormalized = false;
      if (controlGroupName) {
        const ctrlVals = rawRows
          .filter((r) => r.group === controlGroupName && Number.isFinite(r.ratio))
          .map((r) => r.ratio);
        const mVal = calcMean(ctrlVals);
        if (ctrlVals.length > 0 && mVal > 0) {
          controlMean = mVal;
          isControlNormalized = true;
        }
      }

      const rows = rawRows.map((r) => ({
        ...r,
        ratio: roundNum(r.ratio, 4),
        normalized: roundNum(isControlNormalized ? r.ratio / controlMean : r.ratio, 4)
      }));

      const groupOrder = [];
      const groupBuckets = new Map();
      for (const r of rows) {
        if (!groupBuckets.has(r.group)) {
          groupOrder.push(r.group);
          groupBuckets.set(r.group, []);
        }
        groupBuckets.get(r.group).push(r.normalized);
      }

      const groups = groupOrder.map((gName) => {
        const values = groupBuckets.get(gName) || [];
        const mean = calcMean(values);
        const sd = calcSampleSd(values, mean);
        return {
          group: gName,
          n: values.length,
          values: values.map((v) => roundNum(v, 4)),
          mean: roundNum(mean, 4),
          sd: roundNum(sd, 4)
        };
      });

      return {
        stripId: strip.id,
        label: strip.label || 'Target',
        kdaLabel: strip.kdaLabel || '',
        hasControl,
        controlLabel: hasControl ? controlStrip.label || 'Control' : '',
        isControlNormalized,
        controlGroup: isControlNormalized ? controlGroupName : '',
        rows,
        groups
      };
    });

  return {
    controlStripId: controlStrip?.id || null,
    controlStripLabel: controlStrip?.label || '',
    controlGroup: String(densCfg.controlGroup || '').trim(),
    targets
  };
}

/**
 * Render an 880×420 SVG bar chart with Mean ± SD error whiskers and individual replicate scatter dots.
 */
export function renderWbQuantChartSvg(quantSummary, { targetStripId = null, dark = false } = {}) {
  const width = 880;
  const height = 420;
  const pal = dark
    ? {
        bg: '#171B19',
        panel: '#1E2421',
        axis: '#64746C',
        grid: 'rgba(220, 232, 226, 0.1)',
        text: '#E9EFEA',
        muted: '#94A39B',
        bar: '#67A989',
        barStroke: '#82BF9F',
        dot: '#E9EFEA',
        dotStroke: '#171B19',
        refLine: '#E09F52'
      }
    : {
        bg: '#FFFFFF',
        panel: '#FCFCFA',
        axis: '#47504A',
        grid: 'rgba(24, 30, 26, 0.08)',
        text: '#181B19',
        muted: '#6C7570',
        bar: '#386650',
        barStroke: '#2B513F',
        dot: '#181B19',
        dotStroke: '#FFFFFF',
        refLine: '#B46917'
      };

  const targets = quantSummary?.targets || [];
  const target =
    (targetStripId ? targets.find((t) => t.stripId === targetStripId) : null) ||
    targets[0] ||
    null;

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
    add(
      `<text x="${width / 2}" y="${height / 2 - 6}" text-anchor="middle" font-size="14" font-weight="600" fill="${pal.muted}">尚无灰度定量结果</text>`
    );
    add(
      `<text x="${width / 2}" y="${height / 2 + 18}" text-anchor="middle" font-size="12" fill="${pal.muted}">请先在条带画布上生成 ROI 框并点击「重新计算灰度」</text>`
    );
    add('</svg>');
    return parts.join('');
  }

  const yTitle = target.isControlNormalized
    ? `相对表达量 (${target.controlGroup} = 1.0)`
    : target.hasControl
      ? `${target.label} / ${target.controlLabel} 比值`
      : '净积分灰度 (Net IntDen)';

  add(`<text x="34" y="34" font-size="16" font-weight="700" fill="${pal.text}">${escXml(target.label)}${target.kdaLabel ? ` (${escXml(target.kdaLabel)})` : ''} 定量统计</text>`);
  add(`<text x="34" y="54" font-size="11.5" fill="${pal.muted}">${escXml(yTitle)} · Mean ± SD（含单泳道重复散点）</text>`);

  const plotX = 88;
  const plotY = 80;
  const plotW = 752;
  const plotH = 278;
  const plotBottom = plotY + plotH;

  let maxDataVal = target.isControlNormalized ? 1.2 : 0;
  for (const g of target.groups) {
    maxDataVal = Math.max(maxDataVal, g.mean + g.sd, ...(g.values || []));
  }
  const yMax = maxDataVal > 0 ? maxDataVal * 1.18 : 1;

  const yToPx = (v) => plotBottom - (clamp(v, 0, yMax) / yMax) * plotH;

  // Horizontal grid + Y ticks
  const tickCount = 5;
  for (let i = 0; i <= tickCount; i += 1) {
    const val = (yMax * i) / tickCount;
    const py = yToPx(val);
    add(`<line x1="${plotX}" y1="${py.toFixed(1)}" x2="${plotX + plotW}" y2="${py.toFixed(1)}" stroke="${pal.grid}" stroke-width="1"/>`);
    const fmt = yMax >= 100 ? Math.round(val).toString() : val.toFixed(2);
    add(`<text class="mono" x="${plotX - 10}" y="${(py + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" fill="${pal.muted}">${fmt}</text>`);
  }

  // Control baseline = 1.0 dashed guide
  if (target.isControlNormalized) {
    const refY = yToPx(1.0);
    add(`<line x1="${plotX}" y1="${refY.toFixed(1)}" x2="${plotX + plotW}" y2="${refY.toFixed(1)}" stroke="${pal.refLine}" stroke-width="1.4" stroke-dasharray="5 4"/>`);
    add(`<text class="mono" x="${plotX + plotW - 4}" y="${(refY - 6).toFixed(1)}" text-anchor="end" font-size="10" font-weight="600" fill="${pal.refLine}">Ctrl = 1.0</text>`);
  }

  // Axes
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

    // SD error bar
    if (g.sd > 0) {
      const errTop = yToPx(g.mean + g.sd);
      const errBot = yToPx(Math.max(0, g.mean - g.sd));
      const capW = Math.min(18, barW * 0.34);
      add(`<line x1="${cx.toFixed(1)}" y1="${errTop.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${errBot.toFixed(1)}" stroke="${pal.text}" stroke-width="1.5"/>`);
      add(`<line x1="${(cx - capW / 2).toFixed(1)}" y1="${errTop.toFixed(1)}" x2="${(cx + capW / 2).toFixed(1)}" y2="${errTop.toFixed(1)}" stroke="${pal.text}" stroke-width="1.5"/>`);
      add(`<line x1="${(cx - capW / 2).toFixed(1)}" y1="${errBot.toFixed(1)}" x2="${(cx + capW / 2).toFixed(1)}" y2="${errBot.toFixed(1)}" stroke="${pal.text}" stroke-width="1.5"/>`);
    }

    // Replicate scatter dots with deterministic horizontal jitter
    const dotCount = g.values.length;
    g.values.forEach((v, di) => {
      const jitterSpread = Math.min(barW * 0.55, 28);
      const offset =
        dotCount <= 1 ? 0 : ((di / (dotCount - 1)) - 0.5) * jitterSpread;
      const dx = cx + offset;
      const dy = yToPx(v);
      add(`<circle cx="${dx.toFixed(1)}" cy="${dy.toFixed(1)}" r="4" fill="${pal.dot}" stroke="${pal.dotStroke}" stroke-width="1.3"/>`);
    });

    // Mean value label above whisker
    const labelVal = yMax >= 100 ? Math.round(g.mean).toString() : g.mean.toFixed(2);
    const valY = Math.max(plotY + 12, yToPx(g.mean + g.sd) - 8);
    add(`<text class="mono" x="${cx.toFixed(1)}" y="${valY.toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${pal.text}">${labelVal}</text>`);

    // Group label & sample size
    add(`<text x="${cx.toFixed(1)}" y="${plotBottom + 20}" text-anchor="middle" font-size="12" font-weight="600" fill="${pal.text}">${escXml(g.group)}</text>`);
    add(`<text class="mono" x="${cx.toFixed(1)}" y="${plotBottom + 36}" text-anchor="middle" font-size="10.2" fill="${pal.muted}">n=${g.n}</text>`);
  });

  add('</svg>');
  return parts.join('');
}

function csvCell(v) {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Format UTF-8 BOM CSV with both per-lane measurements and per-group Mean ± SD summary tables
 * compatible with Excel and GraphPad Prism.
 */
export function formatWbQuantCsv(wbAssay, quantSummary) {
  const lines = [];
  const summary = quantSummary || computeWbQuantSummary(wbAssay);
  lines.push('# WB Densitometry Export');
  lines.push(`# Assay,${csvCell(wbAssay?.name || 'WB')}`);
  lines.push(`# LoadingControl,${csvCell(summary.controlStripLabel || 'None')}`);
  lines.push(`# ControlGroup,${csvCell(summary.controlGroup || 'None')}`);
  lines.push('');

  lines.push('[Lane Details]');
  lines.push('Target,LaneIndex,LaneLabel,Group,RawMean,BgMedian,NetIntDen,ControlIntDen,Ratio,Normalized');
  for (const t of summary.targets || []) {
    for (const r of t.rows || []) {
      lines.push(
        [
          csvCell(t.label),
          r.laneIndex + 1,
          csvCell(r.laneLabel),
          csvCell(r.group),
          r.rawMean,
          r.bgMedian,
          r.netIntDen,
          r.controlIntDen ?? '',
          r.ratio,
          r.normalized
        ].join(',')
      );
    }
  }

  lines.push('');
  lines.push('[Group Summary]');
  lines.push('Target,Group,N,Mean,SD,Values');
  for (const t of summary.targets || []) {
    for (const g of t.groups || []) {
      lines.push(
        [
          csvCell(t.label),
          csvCell(g.group),
          g.n,
          g.mean,
          g.sd,
          csvCell(g.values.join('; '))
        ].join(',')
      );
    }
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
