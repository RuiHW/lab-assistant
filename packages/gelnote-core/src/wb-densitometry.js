import { renderScatterBarChartSvg } from '../../shared/src/charts.js';
import { calcMean, calcSampleSd, clamp, csvCell, escXml, inferGroupName, roundNum } from '../../shared/src/utils.js';
import { median } from './math.js';

/**
 * Infer experimental group name from lane label by stripping trailing replicate suffix.
 * e.g. "Ctrl-1" -> "Ctrl", "KO_2" -> "KO", "Treat 3" -> "Treat", "WT(1)" -> "WT".
 */
export function inferLaneGroupName(label) {
  return inferGroupName(label, 'Group');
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
  const targets = quantSummary?.targets || [];
  const target =
    (targetStripId ? targets.find((t) => t.stripId === targetStripId) : null) ||
    targets[0] ||
    null;

  if (!target || !target.groups.length) {
    return renderScatterBarChartSvg({
      width: 880,
      height: 420,
      dark,
      emptyTitle: '尚无灰度定量结果',
      emptySubtitle: '请先在条带画布上生成 ROI 框并点击「重新计算灰度」'
    });
  }

  const yTitle = target.isControlNormalized
    ? `相对表达量 (${target.controlGroup} = 1.0)`
    : target.hasControl
      ? `${target.label} / ${target.controlLabel} 比值`
      : '净积分灰度 (Net IntDen)';

  return renderScatterBarChartSvg({
    width: 880,
    height: 420,
    dark,
    title: `${target.label}${target.kdaLabel ? ` (${target.kdaLabel})` : ''} 定量统计`,
    subtitle: `${yTitle} · Mean ± SD（含单泳道重复散点）`,
    plot: { x: 88, y: 80, w: 752, h: 278 },
    minYMax: target.isControlNormalized ? 1.2 : 0,
    yPadRatio: 1.18,
    refLine: target.isControlNormalized ? { value: 1.0, label: 'Ctrl = 1.0' } : null,
    groups: target.groups.map((g) => ({
      group: g.group,
      n: g.n,
      value: g.mean,
      errLow: g.mean - g.sd,
      errHigh: g.mean + g.sd,
      values: g.values || []
    }))
  });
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
