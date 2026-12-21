import { clamp, escXml } from './utils.js';

/**
 * Shared publication-grade SVG scatter-bar chart renderer.
 * Supports:
 * - symmetric (errLow = mean - sd, errHigh = mean + sd) and asymmetric error whiskers
 * - optional negative values (allowNegative = true) with zero baseline & downward bars
 * - deterministic replicate scatter dots, reference guide line, and significance badges
 */
export function renderScatterBarChartSvg({
  width = 880,
  height = 440,
  dark = false,
  title = '',
  subtitle = '',
  footerNote = '',
  emptyTitle = '暂无定量数据',
  emptySubtitle = '',
  plot = { x: 88, y: 86, w: 752, h: 264 },
  allowNegative = false,
  refLine = null,
  minYMax = 0,
  yPadRatio = 1.22,
  groups = []
} = {}) {
  const pal = dark
    ? {
        bg: '#171B19',
        axis: '#64746C',
        grid: 'rgba(220, 232, 226, 0.1)',
        text: '#E9EFEA',
        muted: '#94A39B',
        bar: '#67A989',
        barStroke: '#82BF9F',
        barNeg: '#C97B63',
        barNegStroke: '#DF9B86',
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
        barNeg: '#B85D43',
        barNegStroke: '#964731',
        dot: '#181B19',
        dotStroke: '#FFFFFF',
        refLine: '#B46917',
        sig: '#2B513F'
      };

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

  if (!Array.isArray(groups) || groups.length === 0) {
    add(`<text x="${width / 2}" y="${height / 2 - 6}" text-anchor="middle" font-size="14" font-weight="600" fill="${pal.muted}">${escXml(emptyTitle)}</text>`);
    if (emptySubtitle) {
      add(`<text x="${width / 2}" y="${height / 2 + 18}" text-anchor="middle" font-size="12" fill="${pal.muted}">${escXml(emptySubtitle)}</text>`);
    }
    add('</svg>');
    return parts.join('');
  }

  if (title) {
    add(`<text x="34" y="34" font-size="16" font-weight="700" fill="${pal.text}">${escXml(title)}</text>`);
  }
  if (subtitle) {
    add(`<text x="34" y="54" font-size="11.5" fill="${pal.muted}">${escXml(subtitle)}</text>`);
  }

  const plotX = plot?.x ?? 88;
  const plotY = plot?.y ?? 86;
  const plotW = plot?.w ?? 752;
  const plotH = plot?.h ?? 264;
  const plotBottom = plotY + plotH;

  let dataMin = 0;
  let dataMax = minYMax > 0 ? minYMax : 0;

  for (const g of groups) {
    const val = Number(g.value) || 0;
    const lo = Number.isFinite(g.errLow) ? g.errLow : val;
    const hi = Number.isFinite(g.errHigh) ? g.errHigh : val;
    dataMax = Math.max(dataMax, val, hi, ...(g.values || []).filter((v) => Number.isFinite(v)));
    if (allowNegative) {
      dataMin = Math.min(dataMin, val, lo, ...(g.values || []).filter((v) => Number.isFinite(v)));
    }
  }
  if (refLine && Number.isFinite(refLine.value)) {
    dataMax = Math.max(dataMax, refLine.value);
    if (allowNegative) {
      dataMin = Math.min(dataMin, refLine.value);
    }
  }

  let yMin = 0;
  let yMax = 1;
  if (allowNegative) {
    const absSpan = Math.max(Math.abs(dataMax), Math.abs(dataMin), 0.5);
    yMax = dataMax > 0 ? dataMax * yPadRatio : Math.max(0.5, absSpan * 0.25);
    yMin = dataMin < 0 ? dataMin * yPadRatio : 0;
    if (yMax - yMin < 1e-6) {
      yMax = 1;
      yMin = -1;
    }
  } else {
    yMin = 0;
    yMax = dataMax > 0 ? dataMax * yPadRatio : 1;
  }

  const ySpan = Math.max(1e-9, yMax - yMin);
  const yToPx = (v) => plotBottom - ((clamp(v, yMin, yMax) - yMin) / ySpan) * plotH;
  const zeroY = yToPx(0);
  const fmtTick = (v) => {
    const absSpan = Math.max(Math.abs(yMax), Math.abs(yMin));
    if (absSpan >= 100) return Math.round(v).toString();
    return Number(v).toFixed(2);
  };

  // Horizontal grid + Y ticks
  const tickCount = 5;
  for (let i = 0; i <= tickCount; i += 1) {
    const val = yMin + (ySpan * i) / tickCount;
    const py = yToPx(val);
    add(`<line x1="${plotX}" y1="${py.toFixed(1)}" x2="${plotX + plotW}" y2="${py.toFixed(1)}" stroke="${pal.grid}" stroke-width="1"/>`);
    add(`<text class="mono" x="${plotX - 10}" y="${(py + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" fill="${pal.muted}">${fmtTick(val)}</text>`);
  }

  // Reference guide line
  if (refLine && Number.isFinite(refLine.value)) {
    const refY = yToPx(refLine.value);
    add(`<line x1="${plotX}" y1="${refY.toFixed(1)}" x2="${plotX + plotW}" y2="${refY.toFixed(1)}" stroke="${pal.refLine}" stroke-width="1.4" stroke-dasharray="5 4"/>`);
    if (refLine.label) {
      const lblY = refY < plotY + 14 ? refY + 12 : refY - 6;
      add(`<text class="mono" x="${plotX + plotW - 4}" y="${lblY.toFixed(1)}" text-anchor="end" font-size="10" font-weight="600" fill="${pal.refLine}">${escXml(refLine.label)}</text>`);
    }
  }

  // Axes
  add(`<line x1="${plotX}" y1="${plotY}" x2="${plotX}" y2="${plotBottom}" stroke="${pal.axis}" stroke-width="1.3"/>`);
  const baselineY = allowNegative ? zeroY : plotBottom;
  add(`<line x1="${plotX}" y1="${baselineY.toFixed(1)}" x2="${plotX + plotW}" y2="${baselineY.toFixed(1)}" stroke="${pal.axis}" stroke-width="1.3"/>`);

  const nGroups = groups.length;
  const slotW = plotW / Math.max(1, nGroups);
  const barW = Math.min(72, slotW * 0.52);

  groups.forEach((g, idx) => {
    const cx = plotX + idx * slotW + slotW / 2;
    const val = Number(g.value) || 0;
    const isNeg = allowNegative && val < 0;
    const valPx = yToPx(val);
    const barTop = isNeg ? zeroY : valPx;
    const barH = Math.max(1, Math.abs(zeroY - valPx));
    const fill = isNeg ? pal.barNeg : pal.bar;
    const stroke = isNeg ? pal.barNegStroke : pal.barStroke;

    add(`<rect x="${(cx - barW / 2).toFixed(1)}" y="${barTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="5" fill="${fill}" fill-opacity="0.72" stroke="${stroke}" stroke-width="1.2"/>`);

    // Error bar whiskers (symmetric or asymmetric)
    const rawLow = Number.isFinite(g.errLow) ? g.errLow : val;
    const rawHigh = Number.isFinite(g.errHigh) ? g.errHigh : val;
    const clampedLow = allowNegative ? rawLow : Math.max(0, rawLow);
    const clampedHigh = allowNegative ? rawHigh : Math.max(0, rawHigh);

    if (Math.abs(clampedHigh - clampedLow) > 1e-9) {
      const errTop = yToPx(Math.max(clampedLow, clampedHigh));
      const errBot = yToPx(Math.min(clampedLow, clampedHigh));
      const capW = Math.min(18, barW * 0.34);
      add(`<line x1="${cx.toFixed(1)}" y1="${errTop.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${errBot.toFixed(1)}" stroke="${pal.text}" stroke-width="1.5"/>`);
      add(`<line x1="${(cx - capW / 2).toFixed(1)}" y1="${errTop.toFixed(1)}" x2="${(cx + capW / 2).toFixed(1)}" y2="${errTop.toFixed(1)}" stroke="${pal.text}" stroke-width="1.5"/>`);
      add(`<line x1="${(cx - capW / 2).toFixed(1)}" y1="${errBot.toFixed(1)}" x2="${(cx + capW / 2).toFixed(1)}" y2="${errBot.toFixed(1)}" stroke="${pal.text}" stroke-width="1.5"/>`);
    }

    // Replicate scatter dots with deterministic horizontal jitter
    const dotValues = (g.values || []).filter((v) => Number.isFinite(v));
    const dotCount = dotValues.length;
    dotValues.forEach((v, di) => {
      const jitterSpread = Math.min(barW * 0.55, 28);
      const offset = dotCount <= 1 ? 0 : (di / (dotCount - 1) - 0.5) * jitterSpread;
      add(`<circle cx="${(cx + offset).toFixed(1)}" cy="${yToPx(v).toFixed(1)}" r="4" fill="${pal.dot}" stroke="${pal.dotStroke}" stroke-width="1.3"/>`);
    });

    // Value label + optional significance star
    const absSpan = Math.max(Math.abs(yMax), Math.abs(yMin));
    const labelVal = g.valueLabel != null ? String(g.valueLabel) : (absSpan >= 100 ? Math.round(val).toString() : val.toFixed(2));
    if (isNeg) {
      const anchorLow = Math.min(val, clampedLow);
      const valY = Math.min(plotBottom - 4, yToPx(anchorLow) + 14);
      add(`<text class="mono" x="${cx.toFixed(1)}" y="${valY.toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${pal.text}">${escXml(labelVal)}</text>`);
      if (g.badgeText) {
        add(`<text class="mono" x="${cx.toFixed(1)}" y="${Math.min(plotBottom + 4, valY + 13).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="${pal.sig}">${escXml(g.badgeText)}</text>`);
      }
    } else {
      const anchorHigh = Math.max(val, clampedHigh);
      const valY = Math.max(plotY + 14, yToPx(anchorHigh) - 8);
      add(`<text class="mono" x="${cx.toFixed(1)}" y="${valY.toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${pal.text}">${escXml(labelVal)}</text>`);
      if (g.badgeText) {
        add(`<text class="mono" x="${cx.toFixed(1)}" y="${Math.max(plotY, valY - 14).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="${pal.sig}">${escXml(g.badgeText)}</text>`);
      }
    }

    // Group label & sample size below plotBottom
    add(`<text x="${cx.toFixed(1)}" y="${(plotBottom + 20).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="600" fill="${pal.text}">${escXml(g.group)}</text>`);
    add(`<text class="mono" x="${cx.toFixed(1)}" y="${(plotBottom + 36).toFixed(1)}" text-anchor="middle" font-size="10" fill="${pal.muted}">n=${g.n}</text>`);
  });

  if (footerNote) {
    add(`<text x="34" y="${height - 16}" font-size="10" fill="${pal.muted}">${escXml(footerNote)}</text>`);
  }
  add('</svg>');
  return parts.join('');
}
