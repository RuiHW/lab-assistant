import { DEFAULT_PROTEIN_MARKER_PROFILES } from './profiles.js';
import { clamp } from './math.js';
import { addPngDpiBlob } from './png.js';

export const WB_GEL_PRESETS = [
  { id: '4-20%', label: '4–20% 梯度胶', minKda: 8, maxKda: 280, isGradient: true },
  { id: '4-12%', label: '4–12% 梯度胶', minKda: 10, maxKda: 280, isGradient: true },
  { id: '8%', label: '8% 固定胶', minKda: 35, maxKda: 300, isGradient: false },
  { id: '10%', label: '10% 固定胶', minKda: 22, maxKda: 200, isGradient: false },
  { id: '12%', label: '12% 固定胶', minKda: 14, maxKda: 140, isGradient: false },
  { id: '15%', label: '15% 固定胶', minKda: 8, maxKda: 90, isGradient: false }
];

export const WB_TARGET_COLORS = [
  '#4F6296',
  '#3F7D63',
  '#D99338',
  '#C85252',
  '#7C5EA8',
  '#2E7D9B'
];

function getGelPreset(gelType) {
  return WB_GEL_PRESETS.find((p) => p.id === gelType) || WB_GEL_PRESETS[0];
}

function getProteinMarkerProfile(markerProfileId) {
  return (
    DEFAULT_PROTEIN_MARKER_PROFILES.find((p) => p.id === markerProfileId) ||
    DEFAULT_PROTEIN_MARKER_PROFILES[0]
  );
}

function escXml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Maps molecular weight (kDa) logarithmically onto [0.06, 0.94]
 * where 0.06 is high-MW near the wells and 0.94 is low-MW at the gel front.
 */
export function computeWbMigrationRatio(kda, gelType = '4-20%') {
  const preset = getGelPreset(gelType);
  const safeVal = Math.max(1, Number(kda) || preset.minKda);
  const logMin = Math.log10(preset.minKda);
  const logMax = Math.log10(preset.maxKda);
  const ratio = (logMax - Math.log10(safeVal)) / Math.max(0.001, logMax - logMin);
  return Math.round(clamp(0.06 + ratio * 0.88, 0.05, 0.95) * 10000) / 10000;
}

/**
 * Automatically proposes horizontal membrane cut lines (kDa) between target proteins
 * whose migration ratios are separated by at least 0.07.
 */
export function suggestWbCutLines(targets = [], gelType = '4-20%') {
  const valid = (Array.isArray(targets) ? targets : [])
    .map((t) => {
      const lo = Math.max(1, Number(t.kda) || 0);
      const hi = Math.max(lo, Number(t.kdaMax) || lo);
      return { lo, hi, mid: Math.sqrt(lo * hi) };
    })
    .filter((t) => t.lo > 0)
    .sort((a, b) => b.mid - a.mid);

  if (valid.length < 2) return [];

  const cuts = [];
  for (let i = 0; i < valid.length - 1; i += 1) {
    const upper = valid[i];
    const lower = valid[i + 1];
    const rUpper = computeWbMigrationRatio(upper.lo, gelType);
    const rLower = computeWbMigrationRatio(lower.hi, gelType);
    if (rLower - rUpper >= 0.07) {
      const cutKda = Math.round(Math.sqrt(upper.lo * lower.hi));
      if (cutKda > 0 && !cuts.includes(cutKda)) {
        cuts.push(cutKda);
      }
    }
  }
  return cuts.sort((a, b) => b - a);
}

/**
 * Create a clean, zero-demo-data Western Blot assay record.
 */
export function createDefaultWbAssay({
  assayId,
  name,
  gelType = '4-20%',
  markerProfileId = 'protein-pageruler-plus-250',
  laneCount = 10,
  dualMarkers = true,
  date = ''
}) {
  const count = Math.max(2, Math.min(20, Math.round(Number(laneCount) || 10)));
  const useDual = Boolean(dualMarkers) && count >= 3;
  const lanes = [];
  let sampleIdx = 1;
  for (let i = 1; i <= count; i += 1) {
    const isMarker = i === 1 || (useDual && i === count);
    lanes.push({
      laneNumber: i,
      label: isMarker ? 'Marker' : `Sample ${sampleIdx++}`,
      isMarker
    });
  }

  return {
    assayId,
    type: 'wb_gel',
    name: String(name || 'WB 蛋白电泳实验').trim(),
    gelType: getGelPreset(gelType).id,
    markerProfileId: getProteinMarkerProfile(markerProfileId).id,
    dualMarkers: useDual,
    date: String(date || ''),
    notes: '',
    lanes,
    laneHeaderLabels: lanes.filter((l) => !l.isMarker).map((l) => l.label),
    targets: [],
    cutLinesKda: [],
    strips: []
  };
}

/**
 * Render an airy, LabRhytm-inspired 1120×680 Western Blot planner & membrane-cut SVG.
 */
export function renderWbPlannerSvg(wbAssay, { dark = false } = {}) {
  const width = 1120;
  const height = 680;
  const preset = getGelPreset(wbAssay?.gelType);
  const marker = getProteinMarkerProfile(wbAssay?.markerProfileId);
  const lanes = Array.isArray(wbAssay?.lanes) && wbAssay.lanes.length > 0
    ? wbAssay.lanes
    : [
        { laneNumber: 1, label: 'Marker', isMarker: true },
        { laneNumber: 2, label: 'Ctrl', isMarker: false },
        { laneNumber: 3, label: 'Treat', isMarker: false }
      ];
  const targets = Array.isArray(wbAssay?.targets) ? wbAssay.targets : [];
  const cutLines = (Array.isArray(wbAssay?.cutLinesKda) ? wbAssay.cutLinesKda : [])
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => b - a);

  const pal = dark
    ? {
        bg: '#171B19',
        gelBg: '#1E2421',
        gelStroke: '#323D37',
        laneLine: 'rgba(220, 232, 226, 0.08)',
        text: '#EDF2EF',
        muted: '#9AA8A1',
        cardBg: '#232A26',
        cardStroke: '#37423C',
        cutLine: '#94A3B8',
        cutBg: '#28312C',
        redBand: '#E06C6C',
        blueBand: '#5E9CE0',
        greenBand: '#4DB684',
        markerHead: '#6FB594'
      }
    : {
        bg: '#FFFFFF',
        gelBg: '#FCFCFA',
        gelStroke: '#E2E4DF',
        laneLine: 'rgba(24, 30, 26, 0.06)',
        text: '#1F2421',
        muted: '#747D77',
        cardBg: '#FFFFFF',
        cardStroke: '#E5E7E2',
        cutLine: '#5C6660',
        cutBg: '#F4F4F0',
        redBand: '#C94A4A',
        blueBand: '#3B74B5',
        greenBand: '#368F68',
        markerHead: '#2E6A52'
      };

  const gelX = 248;
  const gelY = 98;
  const gelW = 796;
  const gelH = 524;
  const laneW = gelW / lanes.length;

  const parts = [];
  const add = (s) => parts.push(s);

  add(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  add(
    '<style>' +
      'text{font-family:"PingFang SC","Noto Sans SC",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}' +
      '.mono{font-family:"JetBrains Mono","SFMono-Regular",ui-monospace,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums;}' +
      '</style>'
  );

  // Canvas backdrop
  add(`<rect x="0" y="0" width="${width}" height="${height}" rx="18" fill="${pal.bg}"/>`);

  // Header caption
  add(
    `<text x="34" y="42" font-size="18" font-weight="700" fill="${pal.text}">${escXml(wbAssay?.name || 'WB 蛋白电泳规划')}</text>`
  );
  add(
    `<text x="34" y="64" font-size="12" fill="${pal.muted}">${escXml(preset.label)} · ${escXml(marker.name)} · ${lanes.length} 泳道 · ${cutLines.length} 条裁膜线</text>`
  );

  // Gel chamber container
  add(
    `<rect x="${gelX}" y="${gelY}" width="${gelW}" height="${gelH}" rx="14" fill="${pal.gelBg}" stroke="${pal.gelStroke}" stroke-width="1.2"/>`
  );

  // Lane headers & vertical hairline dividers
  let firstSampleIdx = -1;
  lanes.forEach((lane, idx) => {
    const cx = gelX + idx * laneW + laneW / 2;
    const isM = Boolean(lane.isMarker);
    if (!isM && firstSampleIdx === -1) firstSampleIdx = idx;
    if (idx > 0) {
      const lx = gelX + idx * laneW;
      add(`<line x1="${lx.toFixed(1)}" y1="${gelY + 4}" x2="${lx.toFixed(1)}" y2="${gelY + gelH - 4}" stroke="${pal.laneLine}" stroke-width="1"/>`);
    }
    const numLabel = isM ? `${lane.laneNumber} · M` : String(lane.laneNumber);
    add(
      `<text x="${cx.toFixed(1)}" y="${gelY - 26}" text-anchor="middle" font-size="11.5" font-weight="${isM ? '700' : '600'}" fill="${isM ? pal.markerHead : pal.text}">${escXml(numLabel)}</text>`
    );
    const shortLbl = String(lane.label || (isM ? 'Marker' : '')).slice(0, 10);
    add(
      `<text x="${cx.toFixed(1)}" y="${gelY - 10}" text-anchor="middle" font-size="10.5" fill="${pal.muted}">${escXml(shortLbl)}</text>`
    );

    // Draw pre-stained tri-color protein marker bands
    if (isM) {
      const bandW = Math.min(34, laneW * 0.42);
      const isLeftMarker = idx === 0;
      const redSet = new Set(marker.redBands || []);
      const greenSet = new Set(marker.greenBands || []);
      for (const kda of marker.bands || []) {
        const y = gelY + computeWbMigrationRatio(kda, preset.id) * gelH;
        const bandColor = redSet.has(kda)
          ? pal.redBand
          : greenSet.has(kda)
            ? pal.greenBand
            : pal.blueBand;
        add(
          `<rect x="${(cx - bandW / 2 - (isLeftMarker ? 8 : -8)).toFixed(1)}" y="${(y - 1.8).toFixed(1)}" width="${bandW.toFixed(1)}" height="3.6" rx="1.8" fill="${bandColor}"/>`
        );
        const textX = isLeftMarker ? cx + bandW / 2 - 2 : cx - bandW / 2 + 2;
        add(
          `<text class="mono" x="${textX.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="${isLeftMarker ? 'start' : 'end'}" font-size="10" font-weight="600" fill="${bandColor}">${kda}</text>`
        );
      }
    }
  });

  // Sort target proteins by MW descending for left label cards
  const sortedTargets = [...targets]
    .map((t, origIdx) => {
      const lo = Math.max(1, Number(t.kda) || 1);
      const hi = Math.max(lo, Number(t.kdaMax) || lo);
      const mid = Math.sqrt(lo * hi);
      return {
        ...t,
        lo,
        hi,
        mid,
        color: t.color || WB_TARGET_COLORS[origIdx % WB_TARGET_COLORS.length],
        yMid: gelY + computeWbMigrationRatio(mid, preset.id) * gelH,
        yTop: gelY + computeWbMigrationRatio(hi, preset.id) * gelH,
        yBot: gelY + computeWbMigrationRatio(lo, preset.id) * gelH
      };
    })
    .sort((a, b) => a.yMid - b.yMid);

  // Anti-overlap layout for left-hand P1/P2/P3 cards
  const cardH = 44;
  const minGap = 10;
  let prevBottom = gelY - 4;
  const cardPositions = sortedTargets.map((t) => {
    const desiredTop = clamp(t.yMid - cardH / 2, gelY, gelY + gelH - cardH);
    const actualTop = Math.max(desiredTop, prevBottom + minGap);
    prevBottom = actualTop + cardH;
    return Math.min(actualTop, gelY + gelH - cardH);
  });

  // Draw target bands across non-marker lanes + left cards
  sortedTargets.forEach((t, idx) => {
    const cardY = cardPositions[idx];
    const kdaText = t.hi > t.lo ? `${t.lo}–${t.hi} kDa` : `${t.lo} kDa`;
    const subParts = [kdaText];
    if (t.antibody) subParts.push(t.antibody);
    if (t.dilution) subParts.push(t.dilution);

    add(
      `<rect x="34" y="${cardY.toFixed(1)}" width="184" height="${cardH}" rx="10" fill="${pal.cardBg}" stroke="${pal.cardStroke}" stroke-width="1"/>`
    );
    add(
      `<rect x="34" y="${(cardY + 10).toFixed(1)}" width="4" height="${cardH - 20}" rx="2" fill="${escXml(t.color)}"/>`
    );
    add(
      `<text x="48" y="${(cardY + 19).toFixed(1)}" font-size="12" font-weight="700" fill="${pal.text}">${escXml(`P${idx + 1} · ${t.name}`)}</text>`
    );
    add(
      `<text x="48" y="${(cardY + 34).toFixed(1)}" font-size="10.2" fill="${pal.muted}">${escXml(subParts.join(' · ').slice(0, 28))}</text>`
    );
    add(
      `<line x1="218" y1="${(cardY + cardH / 2).toFixed(1)}" x2="${gelX}" y2="${t.yMid.toFixed(1)}" stroke="${pal.gelStroke}" stroke-width="1" stroke-dasharray="3 3"/>`
    );

    const bandH = Math.max(3.6, Math.min(18, Math.abs(t.yBot - t.yTop) + 3.6));
    const bandY = t.yMid - bandH / 2;
    lanes.forEach((lane, li) => {
      if (lane.isMarker) return;
      const bw = Math.max(18, laneW - 18);
      const bx = gelX + li * laneW + (laneW - bw) / 2;
      add(
        `<rect x="${bx.toFixed(1)}" y="${bandY.toFixed(1)}" width="${bw.toFixed(1)}" height="${bandH.toFixed(1)}" rx="2" fill="${escXml(t.color)}" fill-opacity="${t.hi > t.lo ? '0.32' : '0.88'}"/>`
      );
      if (t.hi > t.lo) {
        add(
          `<line x1="${bx.toFixed(1)}" y1="${t.yMid.toFixed(1)}" x2="${(bx + bw).toFixed(1)}" y2="${t.yMid.toFixed(1)}" stroke="${escXml(t.color)}" stroke-width="1.6"/>`
        );
      }
    });

    if (firstSampleIdx >= 0) {
      const captionX = gelX + firstSampleIdx * laneW + 9;
      add(
        `<text x="${captionX.toFixed(1)}" y="${Math.max(gelY + 14, bandY - 5).toFixed(1)}" font-size="10.5" font-weight="600" fill="${escXml(t.color)}">${escXml(`${t.name} · ${kdaText}`)}</text>`
      );
    }
  });

  // Draw dashed membrane cut lines
  for (const cutKda of cutLines) {
    const cy = gelY + computeWbMigrationRatio(cutKda, preset.id) * gelH;
    add(
      `<line x1="${gelX}" y1="${cy.toFixed(1)}" x2="${gelX + gelW}" y2="${cy.toFixed(1)}" stroke="${pal.cutLine}" stroke-width="1.4" stroke-dasharray="6 4"/>`
    );
    add(
      `<rect x="${gelX + gelW + 8}" y="${(cy - 10).toFixed(1)}" width="58" height="20" rx="10" fill="${pal.cutBg}" stroke="${pal.gelStroke}" stroke-width="1"/>`
    );
    add(
      `<text class="mono" x="${gelX + gelW + 37}" y="${(cy + 3.5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="600" fill="${pal.cutLine}">${cutKda}</text>`
    );
  }

  // Empty prompt inside gel if no targets added yet
  if (sortedTargets.length === 0) {
    add(
      `<text x="${gelX + gelW / 2}" y="${gelY + gelH / 2 - 8}" text-anchor="middle" font-size="14" font-weight="600" fill="${pal.muted}">请在下方添加目的蛋白与内参（如 β-Actin · 42 kDa）</text>`
    );
    add(
      `<text x="${gelX + gelW / 2}" y="${gelY + gelH / 2 + 16}" text-anchor="middle" font-size="12" fill="${pal.muted}">添加后将按对数迁移率自动排布条带，并支持一键生成水平虚线裁膜线</text>`
    );
  }

  add('</svg>');
  return parts.join('');
}

function drawCroppedToCanvas(ctx, img, crop, dx, dy, dw, dh) {
  const topPct = clamp(Number(crop?.topPct || 0), 0, 45);
  const bottomPct = clamp(Number(crop?.bottomPct || 0), 0, 45);
  const leftPct = clamp(Number(crop?.leftPct || 0), 0, 45);
  const rightPct = clamp(Number(crop?.rightPct || 0), 0, 45);
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  const sx = natW * (leftPct / 100);
  const sy = natH * (topPct / 100);
  const sw = Math.max(1, natW * (1 - (leftPct + rightPct) / 100));
  const sh = Math.max(1, natH * (1 - (topPct + bottomPct) / 100));
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function applyStripToneToCanvas(eclImg, markerImg, strip, targetW, targetH, { scale = 2, includeMarkerOverlay = true } = {}) {
  const tmp = document.createElement('canvas');
  tmp.width = Math.max(1, Math.round(targetW));
  tmp.height = Math.max(1, Math.round(targetH));
  const tctx = tmp.getContext('2d');
  if (!tctx) return tmp;

  const crop = strip.crop || {};
  const mode = strip.overlayMode || 'merged';

  tctx.fillStyle = '#FFFFFF';
  tctx.fillRect(0, 0, tmp.width, tmp.height);

  if (mode === 'marker' && markerImg && markerImg.complete) {
    const ox = (Number(strip.overlayOffsetX) || 0) * scale;
    const oy = (Number(strip.overlayOffsetY) || 0) * scale;
    drawCroppedToCanvas(tctx, markerImg, crop, ox, oy, tmp.width, tmp.height);
    return tmp;
  }

  if (eclImg && eclImg.complete) {
    drawCroppedToCanvas(tctx, eclImg, crop, 0, 0, tmp.width, tmp.height);
    const brightness = clamp(Number(strip.brightness ?? 0), -100, 100);
    const contrast = clamp(Number(strip.contrast ?? 0), -100, 100);
    const invert = Boolean(strip.invert);

    if (brightness !== 0 || contrast !== 0 || invert) {
      const imgData = tctx.getImageData(0, 0, tmp.width, tmp.height);
      const d = imgData.data;
      const cFactor = (259 * (contrast + 255)) / (255 * (259 - contrast));
      const bOffset = brightness * 1.4;
      for (let i = 0; i < d.length; i += 4) {
        let r = cFactor * (d[i] - 128) + 128 + bOffset;
        let g = cFactor * (d[i + 1] - 128) + 128 + bOffset;
        let b = cFactor * (d[i + 2] - 128) + 128 + bOffset;
        if (invert) {
          r = 255 - r;
          g = 255 - g;
          b = 255 - b;
        }
        d[i] = clamp(Math.round(r), 0, 255);
        d[i + 1] = clamp(Math.round(g), 0, 255);
        d[i + 2] = clamp(Math.round(b), 0, 255);
      }
      tctx.putImageData(imgData, 0, 0);
    }
  }

  if (mode === 'merged' && includeMarkerOverlay && markerImg && markerImg.complete) {
    const ox = (Number(strip.overlayOffsetX) || 0) * scale;
    const oy = (Number(strip.overlayOffsetY) || 0) * scale;
    tctx.save();
    tctx.globalAlpha = clamp(Number(strip.overlayOpacity ?? 0.45), 0, 1);
    drawCroppedToCanvas(tctx, markerImg, crop, ox, oy, tmp.width, tmp.height);
    tctx.restore();
  }

  return tmp;
}

/**
 * Composite multi-strip Western Blot montage onto a Canvas 2D element without altering source images.
 */
export function renderWbMontageCanvas(
  canvas,
  wbAssay,
  stripImagesMap = new Map(),
  { scale = 2, showLanes = true, showKda = true, includeMarkerOverlay = undefined } = {}
) {
  if (!canvas) return null;
  const strips = Array.isArray(wbAssay?.strips) ? wbAssay.strips : [];
  const sampleLabels =
    Array.isArray(wbAssay?.laneHeaderLabels) && wbAssay.laneHeaderLabels.length > 0
      ? wbAssay.laneHeaderLabels
      : (wbAssay?.lanes || []).filter((l) => !l.isMarker).map((l) => l.label);

  const allowOverlay =
    includeMarkerOverlay !== undefined
      ? Boolean(includeMarkerOverlay)
      : wbAssay?.exportIncludeMarkerOverlay !== false;

  const leftW = 148;
  const contentW = 560;
  const rightW = showKda ? 92 : 24;
  const padX = 16;
  const topH = showLanes && sampleLabels.length > 0 ? 44 : 18;
  const stripH = 88;
  const stripGap = 10;
  const bottomPad = 20;

  const logicalW = padX + leftW + contentW + rightW + padX;
  const bodyH = strips.length > 0 ? strips.length * stripH + (strips.length - 1) * stripGap : 120;
  const logicalH = topH + bodyH + bottomPad;

  canvas.width = Math.round(logicalW * scale);
  canvas.height = Math.round(logicalH * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.save();
  ctx.scale(scale, scale);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, logicalW, logicalH);

  const fontStack = '"PingFang SC", "Noto Sans SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const imgX = padX + leftW;

  // Aligned lane headers
  if (showLanes && sampleLabels.length > 0) {
    ctx.fillStyle = '#1F2421';
    ctx.font = `600 12px ${fontStack}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const colW = contentW / sampleLabels.length;
    sampleLabels.forEach((lbl, i) => {
      ctx.fillText(String(lbl || ''), imgX + i * colW + colW / 2, topH / 2 + 2, colW - 4);
    });
  }

  if (strips.length === 0) {
    ctx.fillStyle = '#767E78';
    ctx.font = `500 13px ${fontStack}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('请点击「新增条带膜」并上传目的蛋白与内参曝光原图', logicalW / 2, topH + bodyH / 2);
    ctx.restore();
    return { width: canvas.width, height: canvas.height };
  }

  strips.forEach((strip, idx) => {
    const sy = topH + idx * (stripH + stripGap);
    // Left protein label
    ctx.fillStyle = '#1F2421';
    ctx.font = `700 14px ${fontStack}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(strip.label || `Band ${idx + 1}`), imgX - 16, sy + stripH / 2, leftW - 22);

    // Strip box (ECL + optional white-light/color Marker overlay)
    const eclEntry = strip.mediaId ? stripImagesMap.get(strip.mediaId) : null;
    const markerEntry = strip.markerMediaId ? stripImagesMap.get(strip.markerMediaId) : null;
    const hasEcl = Boolean(eclEntry?.img && eclEntry.img.complete);
    const hasMarker = Boolean(markerEntry?.img && markerEntry.img.complete);

    if (hasEcl || (strip.overlayMode === 'marker' && hasMarker) || hasMarker) {
      const processed = applyStripToneToCanvas(
        hasEcl ? eclEntry.img : null,
        hasMarker ? markerEntry.img : null,
        strip,
        contentW * scale,
        stripH * scale,
        { scale, includeMarkerOverlay: allowOverlay }
      );
      ctx.drawImage(processed, imgX, sy, contentW, stripH);
    } else {
      ctx.fillStyle = '#F4F4F0';
      ctx.fillRect(imgX, sy, contentW, stripH);
      ctx.fillStyle = '#8B948E';
      ctx.font = `500 12px ${fontStack}`;
      ctx.textAlign = 'center';
      ctx.fillText('待上传此膜曝光原图', imgX + contentW / 2, sy + stripH / 2);
    }

    ctx.strokeStyle = '#1F2421';
    ctx.lineWidth = 1;
    ctx.strokeRect(imgX, sy, contentW, stripH);

    // Right kDa label
    if (showKda) {
      ctx.fillStyle = '#374151';
      ctx.font = `600 12.5px "JetBrains Mono", ui-monospace, Menlo, monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(strip.kdaLabel || ''), imgX + contentW + 12, sy + stripH / 2, rightW - 14);
    }
  });

  ctx.restore();
  return { width: canvas.width, height: canvas.height };
}

export async function exportWbMontagePngBlob(
  wbAssay,
  stripImagesMap = new Map(),
  { scale = 2, dpi = 600, showLanes = true, showKda = true, includeMarkerOverlay = undefined } = {}
) {
  const off = document.createElement('canvas');
  renderWbMontageCanvas(off, wbAssay, stripImagesMap, {
    scale,
    showLanes,
    showKda,
    includeMarkerOverlay
  });
  const rawBlob = await new Promise((resolve, reject) => {
    off.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('WB 拼图 PNG 编码失败'));
    }, 'image/png');
  });
  return addPngDpiBlob(rawBlob, dpi);
}
