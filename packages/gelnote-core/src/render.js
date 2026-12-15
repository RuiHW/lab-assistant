import { clamp } from './math.js';
import { defaultMarkerNamePoint } from './geometry.js';
import {
  DEFAULT_FONT_FAMILY,
  estimateTextWidth,
  imageFontPx,
  resolveColor,
  showLeaderLine
} from './layout.js';
import { addPngDpiBlob } from './png.js';

function haloColor(color) {
  const c = String(color || '').toLowerCase();
  return c === '#ffffff' || c === '#fff' ? 'rgba(0, 0, 0, 0.8)' : 'rgba(255, 255, 255, 0.92)';
}

function drawText(context, text, point, style, fontPx, align = style.align || 'left', fontFamily = style.fontFamily || DEFAULT_FONT_FAMILY) {
  const lines = String(text || '').split('\n');
  const lineHeight = fontPx * 1.22;
  context.save();
  context.font = `600 ${fontPx}px ${fontFamily}`;
  context.textAlign = align;
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  lines.forEach((line, idx) => {
    const y = point.y + (idx - (lines.length - 1) / 2) * lineHeight;
    if (style.halo !== false) {
      context.lineWidth = Math.max(2, fontPx * 0.16);
      context.strokeStyle = haloColor(style.color);
      context.strokeText(line, point.x, y);
    }
    context.fillStyle = style.color;
    context.fillText(line, point.x, y);
  });
  context.restore();
}

function drawLine(context, start, end, style, arrow = false) {
  context.save();
  context.strokeStyle = style.color;
  context.fillStyle = style.color;
  context.lineWidth = style.lineWidth;
  context.lineCap = 'round';
  context.setLineDash(style.dashed ? [style.lineWidth * 4, style.lineWidth * 2.5] : []);
  context.beginPath();
  context.moveTo(start.x, start.y);
  context.lineTo(end.x, end.y);
  context.stroke();
  if (arrow) {
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const size = Math.max(9, style.lineWidth * 5);
    context.setLineDash([]);
    context.beginPath();
    context.moveTo(end.x, end.y);
    context.lineTo(end.x - size * Math.cos(angle - Math.PI / 6), end.y - size * Math.sin(angle - Math.PI / 6));
    context.lineTo(end.x - size * Math.cos(angle + Math.PI / 6), end.y - size * Math.sin(angle + Math.PI / 6));
    context.closePath();
    context.fill();
  }
  context.restore();
}

function drawAnnotation(context, ann, unit, imageData) {
  if (ann.visible === false) return;
  const style = ann.style || {};
  const fontPx = Math.max(8, (style.fontSize || 0.022) * unit);
  const color =
    style.autoColor === false
      ? style.color || '#ffffff'
      : resolveColor('auto', undefined, imageData, ann.start, Math.max(8, fontPx * 0.7));
  const resolved = {
    color,
    fontSize: style.fontSize || 0.022,
    lineWidth: style.lineWidth || Math.max(1.8, fontPx * 0.1),
    dashed: Boolean(style.dashed),
    halo: style.halo !== false,
    align: style.align || 'left',
    fontFamily: style.fontFamily || DEFAULT_FONT_FAMILY
  };

  if (ann.kind === 'text' && ann.text) {
    drawText(context, ann.text, ann.start, resolved, fontPx, resolved.align, resolved.fontFamily);
    return;
  }
  if (ann.kind === 'leader' && ann.end) {
    drawLine(context, ann.start, ann.end, resolved, false);
    if (ann.text) drawText(context, ann.text, ann.start, resolved, fontPx, resolved.align, resolved.fontFamily);
    return;
  }
  if (!ann.end) return;
  if (ann.kind === 'arrow') {
    drawLine(context, ann.start, ann.end, resolved, true);
  } else if (ann.kind === 'line') {
    drawLine(context, ann.start, ann.end, resolved, false);
  } else if (ann.kind === 'rect') {
    context.save();
    context.strokeStyle = resolved.color;
    context.lineWidth = resolved.lineWidth;
    context.setLineDash(resolved.dashed ? [resolved.lineWidth * 4, resolved.lineWidth * 2.5] : []);
    context.strokeRect(
      Math.min(ann.start.x, ann.end.x),
      Math.min(ann.start.y, ann.end.y),
      Math.abs(ann.end.x - ann.start.x),
      Math.abs(ann.end.y - ann.start.y)
    );
    context.restore();
  }
}

function drawMarker(context, marker, profile, unit, imageData, settings, showGuides, selectedTarget) {
  // Visibility bug fix: strictly honor marker.visible
  if (marker.visible === false) return;

  if (showGuides && Array.isArray(marker.corners) && marker.corners.length === 4) {
    const isSelected = selectedTarget?.kind === 'marker' && selectedTarget.id === marker.id;
    context.save();
    context.strokeStyle = marker.status === 'candidate' ? '#F59E0B' : isSelected ? '#4ADE80' : 'rgba(141,242,189,0.7)';
    context.lineWidth = isSelected ? 2.5 : 1.5;
    if (marker.status === 'candidate') context.setLineDash([6, 4]);
    context.beginPath();
    marker.corners.forEach((pt, idx) => (idx === 0 ? context.moveTo(pt.x, pt.y) : context.lineTo(pt.x, pt.y)));
    context.closePath();
    context.stroke();
    context.restore();
  }

  const nameRel = marker.nameFontSize ?? marker.fontSize ?? 0.024;
  const namePx = imageFontPx(nameRel, imageData);
  const rawNamePt = marker.namePoint ?? defaultMarkerNamePoint(marker, namePx);
  const nameText = profile ? profile.displayName || profile.name : '';
  if (profile && marker.nameVisible !== false && nameText) {
    const nameW = estimateTextWidth(nameText, namePx);
    const namePt = {
      x: clamp(rawNamePt.x, nameW / 2 + 2, imageData.width - nameW / 2 - 2),
      y: clamp(rawNamePt.y, namePx, imageData.height - namePx)
    };
    const nameColor = resolveColor(
      marker.nameColorMode ?? marker.colorMode,
      marker.nameColor ?? marker.color,
      imageData,
      namePt,
      Math.max(8, namePx * 0.7)
    );
    drawText(
      context,
      nameText,
      namePt,
      { color: nameColor, halo: true, align: 'center' },
      namePx,
      'center',
      marker.nameFontFamily ?? marker.fontFamily ?? DEFAULT_FONT_FAMILY
    );
  }

  (marker.bands || []).forEach((band) => {
    if (showGuides) {
      const isBandSel = selectedTarget?.kind === 'band' && selectedTarget.bandId === band.id;
      context.save();
      context.fillStyle = isBandSel ? '#FBBF24' : band.bp !== undefined ? '#4ADE80' : '#F87171';
      context.strokeStyle = '#111111';
      context.lineWidth = 1.5;
      context.beginPath();
      context.arc(band.point.x, band.point.y, isBandSel ? 6 : 4.5, 0, Math.PI * 2);
      context.fill();
      context.stroke();
      context.restore();
    }

    // Visibility bug fix: honor band.labelVisible
    if (band.bp === undefined || band.labelVisible === false) return;

    const align = marker.labelSide === 'left' ? 'right' : 'left';
    const fontSize = imageFontPx(band.fontSize ?? marker.fontSize ?? 0.022, imageData);
    const color = resolveColor(
      band.colorMode ?? marker.colorMode,
      band.color ?? marker.color,
      imageData,
      band.labelPoint,
      Math.max(8, fontSize * 0.7)
    );
    const lineW = Math.max(1.5, fontSize * 0.09);

    if (
      showLeaderLine(
        marker,
        band.point,
        band.labelPoint,
        fontSize,
        settings.showFarLeader ?? true,
        settings.leaderThreshold ?? 1.5
      )
    ) {
      context.save();
      context.strokeStyle = color.toLowerCase() === '#111111' ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.82)';
      context.lineWidth = lineW * 3;
      context.beginPath();
      context.moveTo(band.point.x, band.point.y);
      context.lineTo(band.labelPoint.x, band.labelPoint.y);
      context.stroke();
      context.strokeStyle = color;
      context.lineWidth = lineW;
      context.stroke();
      context.restore();
    }

    drawText(
      context,
      `${band.bp} bp`,
      band.labelPoint,
      { color, halo: true, align },
      fontSize,
      align,
      band.fontFamily ?? marker.fontFamily ?? DEFAULT_FONT_FAMILY
    );
  });
}

/**
 * Single unified vector overlay renderer shared between interactive canvas and PNG export.
 */
export function drawGelOverlay(
  context,
  {
    imageData,
    content,
    profiles = [],
    settings = { showFarLeader: true, leaderThreshold: 1.5 },
    showGuides = false,
    selectedTarget = null
  }
) {
  const unit = Math.min(imageData.width, imageData.height);
  (content.markers || []).forEach((marker) => {
    const profile = profiles.find((p) => p.id === marker.profileId);
    drawMarker(context, marker, profile, unit, imageData, settings, showGuides, selectedTarget);
  });
  (content.annotations || []).forEach((ann) => {
    drawAnnotation(context, ann, unit, imageData);
  });
}

export async function exportAnnotatedPngBlob({
  imageData,
  content,
  profiles,
  settings = { showFarLeader: true, leaderThreshold: 1.5 },
  scale = 1,
  dpiX = 300,
  dpiY = 300
}) {
  const outW = Math.max(1, Math.round(imageData.width * scale));
  const outH = Math.max(1, Math.round(imageData.height * scale));
  if (outW * outH > 120_000_000) {
    throw new Error('导出像素超过 120 MP 上限，请降低放大倍率');
  }

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = imageData.width;
  srcCanvas.height = imageData.height;
  srcCanvas.getContext('2d').putImageData(imageData, 0, 0);

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, 0, 0, outW, outH);

  ctx.save();
  ctx.scale(scale, scale);
  drawGelOverlay(ctx, {
    imageData,
    content,
    profiles,
    settings,
    showGuides: false
  });
  ctx.restore();

  const rawBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!rawBlob) throw new Error('PNG 导出失败');
  return dpiX && dpiY ? addPngDpiBlob(rawBlob, dpiX, dpiY) : rawBlob;
}
