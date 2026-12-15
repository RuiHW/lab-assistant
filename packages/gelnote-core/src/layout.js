import { clamp, luminanceAt } from './math.js';
import { defaultMarkerNamePoint } from './geometry.js';

export const DEFAULT_FONT_FAMILY = '"Times New Roman", "SimSun", "宋体", sans-serif';

export function imageFontPx(relative, imageSize) {
  return Math.max(8, (relative || 0.022) * Math.min(imageSize.width, imageSize.height));
}

export function estimateTextWidth(text, fontPx) {
  const lines = String(text || '').split('\n');
  return Math.max(
    1,
    ...lines.map((line) => {
      let units = 0;
      for (const ch of line) {
        units += /[\u3400-\u9fff]/.test(ch) ? 1 : /[A-Z0-9]/.test(ch) ? 0.62 : 0.54;
      }
      return units * fontPx;
    })
  );
}

export function autoColorAt(imageData, point, radius = 12) {
  const values = [];
  const step = Math.max(2, Math.round(radius / 3));
  for (let y = -radius; y <= radius; y += step) {
    for (let x = -radius; x <= radius; x += step) {
      values.push(luminanceAt(imageData, point.x + x, point.y + y));
    }
  }
  values.sort((a, b) => a - b);
  const med = values[Math.floor(values.length / 2)] ?? 128;
  return med > 142 ? '#111111' : '#ffffff';
}

export function resolveColor(mode, manual, imageData, point, radius = 12) {
  return mode === 'manual' && manual ? manual : autoColorAt(imageData, point, radius);
}

export function showLeaderLine(marker, anchor, label, fontPx, globalShow = true, thresholdMultiplier = 1.5) {
  const visible = marker.showFarLeader ?? globalShow;
  if (!visible) return false;
  return Math.hypot(label.x - anchor.x, label.y - anchor.y) >= fontPx * thresholdMultiplier;
}

function textBox(item) {
  const left =
    item.align === 'left'
      ? item.position.x
      : item.align === 'center'
        ? item.position.x - item.width / 2
        : item.position.x - item.width;
  return {
    left,
    top: item.position.y - item.height / 2,
    right: left + item.width,
    bottom: item.position.y + item.height / 2
  };
}

function overlaps(a, b, gap = 2) {
  return (
    a.left < b.right + gap &&
    a.right + gap > b.left &&
    a.top < b.bottom + gap &&
    a.bottom + gap > b.top
  );
}

export function resolveTextOverlaps(content, imageSize, profiles, scope = { type: 'all' }) {
  const items = [];
  const selectedMarkerId = scope.type === 'marker' ? scope.markerId : null;

  (content.markers || []).forEach((marker) => {
    const profile = profiles.find((p) => p.id === marker.profileId);
    if (!profile || marker.visible === false) return;
    const markerSel = scope.type === 'all' || selectedMarkerId === marker.id;
    const nameRel = marker.nameFontSize ?? marker.fontSize ?? 0.022;
    const namePx = imageFontPx(nameRel, imageSize);
    const namePoint = marker.namePoint ?? defaultMarkerNamePoint(marker, namePx);
    const nameText = profile.displayName || profile.name;
    if (marker.nameVisible !== false) {
      items.push({
        id: `name-${marker.id}`,
        position: namePoint,
        width: estimateTextWidth(nameText, namePx),
        height: namePx * 1.22,
        align: 'center',
        movable: markerSel && !marker.nameLayoutLocked,
        anchorY: namePoint.y
      });
    }
    (marker.bands || []).forEach((band) => {
      if (band.bp === undefined || band.labelVisible === false) return;
      const bandPx = imageFontPx(band.fontSize ?? marker.fontSize ?? 0.022, imageSize);
      items.push({
        id: `band-${marker.id}-${band.id}`,
        position: band.labelPoint,
        width: estimateTextWidth(`${band.bp} bp`, bandPx),
        height: bandPx * 1.22,
        align: marker.labelSide === 'left' ? 'right' : 'left',
        anchor: band.point,
        movable: markerSel && !band.layoutLocked,
        anchorY: band.point.y
      });
    });
  });

  (content.annotations || []).forEach((ann) => {
    if ((ann.kind !== 'text' && ann.kind !== 'leader') || !ann.text || ann.visible === false) return;
    const px = imageFontPx(ann.style?.fontSize ?? 0.022, imageSize);
    items.push({
      id: `ann-${ann.id}`,
      position: ann.start,
      width: estimateTextWidth(ann.text, px),
      height: px * 1.22 * ann.text.split('\n').length,
      align: ann.style?.align || 'left',
      movable: scope.type === 'all',
      anchorY: ann.start.y
    });
  });

  const occupied = items.filter((i) => !i.movable).map(textBox);
  const positions = new Map();
  const movable = items.filter((i) => i.movable).sort((a, b) => a.anchorY - b.anchorY);

  for (const item of movable) {
    const base = item.position;
    const stepY = Math.max(4, item.height * 0.68);
    const stepX = Math.max(8, item.width * 0.38);
    const cands = [{ ...base }];
    for (let lvl = 1; lvl <= 24; lvl += 1) {
      cands.push({ x: base.x, y: base.y + stepY * lvl });
      cands.push({ x: base.x, y: base.y - stepY * lvl });
      if (lvl <= 8) {
        const dir = item.align === 'right' ? -1 : 1;
        cands.push({
          x: base.x + dir * stepX * lvl,
          y: base.y + stepY * Math.ceil(lvl / 2) * (lvl % 2 ? 1 : -1)
        });
      }
    }
    let chosen = null;
    for (const c of cands) {
      const pos = {
        x: clamp(c.x, item.align === 'left' ? 4 : item.width, imageSize.width - (item.align === 'right' ? 4 : item.width * 0.5)),
        y: clamp(c.y, item.height / 2 + 2, imageSize.height - item.height / 2 - 2)
      };
      const box = textBox({ ...item, position: pos });
      if (occupied.every((o) => !overlaps(box, o, 2))) {
        chosen = pos;
        break;
      }
    }
    const finalPos = chosen ?? base;
    occupied.push(textBox({ ...item, position: finalPos }));
    positions.set(item.id, finalPos);
  }

  return {
    ...content,
    markers: (content.markers || []).map((m) => ({
      ...m,
      namePoint: positions.get(`name-${m.id}`) ?? m.namePoint,
      bands: (m.bands || []).map((b) => ({
        ...b,
        labelPoint: positions.get(`band-${m.id}-${b.id}`) ?? b.labelPoint
      }))
    })),
    annotations: (content.annotations || []).map((a) => ({
      ...a,
      start: positions.get(`ann-${a.id}`) ?? a.start
    }))
  };
}
