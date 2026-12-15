import { clamp } from './math.js';

export function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function subtract(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function multiply(a, scalar) {
  return { x: a.x * scalar, y: a.y * scalar };
}

export function length(point) {
  return Math.hypot(point.x, point.y);
}

export function normalize(point) {
  const len = length(point);
  return len === 0 ? { x: 0, y: 0 } : { x: point.x / len, y: point.y / len };
}

export function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function distance(a, b) {
  return length(subtract(a, b));
}

export function rotatePoint(point, center, angleDeg) {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos
  };
}

export function rotatedBounds(width, height, angleDeg) {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  return {
    width: width * cos + height * sin,
    height: width * sin + height * cos
  };
}

export function laneGeometry(region) {
  const [topLeft, topRight, bottomRight, bottomLeft] = region.corners;
  const top = midpoint(topLeft, topRight);
  const bottom = midpoint(bottomLeft, bottomRight);
  const widthVector = subtract(topRight, topLeft);
  const axisVector = subtract(bottom, top);
  return {
    top,
    bottom,
    widthVector,
    axisVector,
    width: length(widthVector),
    height: length(axisVector),
    axis: normalize(axisVector),
    across: normalize(widthVector)
  };
}

export function rectToLaneCorners(x1, y1, x2, y2) {
  const left = Math.min(x1, x2);
  const right = Math.max(x1, x2);
  const top = Math.min(y1, y2);
  const bottom = Math.max(y1, y2);
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom }
  ];
}

export function pointOnLane(region, t) {
  const lane = laneGeometry(region);
  return add(lane.top, multiply(lane.axisVector, t));
}

export function projectOnLane(region, point) {
  const lane = laneGeometry(region);
  const relative = subtract(point, lane.top);
  const t = clamp(
    (relative.x * lane.axisVector.x + relative.y * lane.axisVector.y) /
      Math.max(1, lane.height * lane.height),
    0,
    1
  );
  return { point: add(lane.top, multiply(lane.axisVector, t)), t };
}

export function sideAnchorOnLane(region, t, side) {
  const lane = laneGeometry(region);
  const center = add(lane.top, multiply(lane.axisVector, t));
  return add(center, multiply(lane.across, (side === 'right' ? 1 : -1) * lane.width * 0.5));
}

export function defaultLabelPoint(region, anchor, side, fontSizePx) {
  const lane = laneGeometry(region);
  const direction = side === 'right' ? 1 : -1;
  return add(anchor, multiply(lane.across, direction * (fontSizePx * 1.55 + 5)));
}

export function defaultMarkerNamePoint(region, fontSizePx) {
  const [topLeft, topRight] = region.corners;
  const topCenter = midpoint(topLeft, topRight);
  const lane = laneGeometry(region);
  return add(topCenter, multiply(lane.axis, -(fontSizePx * 1.35 + 6)));
}

export function markerCentroid(region) {
  const sum = region.corners.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
  return { x: sum.x / 4, y: sum.y / 4 };
}

export function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersects =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function clampPointToImage(point, imageSize, margin = 0) {
  return {
    x: clamp(point.x, margin, imageSize.width - margin),
    y: clamp(point.y, margin, imageSize.height - margin)
  };
}

function orientedPoint(point, baseSize, settings) {
  const bounds = rotatedBounds(baseSize.width, baseSize.height, settings.rotation || 0);
  const center = { x: bounds.width / 2, y: bounds.height / 2 };
  const mirrored = {
    x: settings.mirrorX ? baseSize.width - point.x : point.x,
    y: settings.mirrorY ? baseSize.height - point.y : point.y
  };
  const rotated = rotatePoint(
    mirrored,
    { x: baseSize.width / 2, y: baseSize.height / 2 },
    settings.rotation || 0
  );
  return {
    x: rotated.x + center.x - baseSize.width / 2,
    y: rotated.y + center.y - baseSize.height / 2
  };
}

function basePoint(point, baseSize, settings) {
  const bounds = rotatedBounds(baseSize.width, baseSize.height, settings.rotation || 0);
  const center = { x: bounds.width / 2, y: bounds.height / 2 };
  const unrotated = rotatePoint(
    {
      x: point.x - center.x + baseSize.width / 2,
      y: point.y - center.y + baseSize.height / 2
    },
    { x: baseSize.width / 2, y: baseSize.height / 2 },
    -(settings.rotation || 0)
  );
  return {
    x: settings.mirrorX ? baseSize.width - unrotated.x : unrotated.x,
    y: settings.mirrorY ? baseSize.height - unrotated.y : unrotated.y
  };
}

function workingPoint(point, baseSize, settings) {
  const oriented = orientedPoint(point, baseSize, settings);
  return {
    x: oriented.x - (settings.crop?.x ?? 0),
    y: oriented.y - (settings.crop?.y ?? 0)
  };
}

export function hasGeometryChange(prevProc, nextProc) {
  const cropEq =
    (prevProc.crop === null && nextProc.crop === null) ||
    (prevProc.crop &&
      nextProc.crop &&
      prevProc.crop.x === nextProc.crop.x &&
      prevProc.crop.y === nextProc.crop.y &&
      prevProc.crop.width === nextProc.crop.width &&
      prevProc.crop.height === nextProc.crop.height);
  return !(
    (prevProc.rotation || 0) === (nextProc.rotation || 0) &&
    Boolean(prevProc.mirrorX) === Boolean(nextProc.mirrorX) &&
    Boolean(prevProc.mirrorY) === Boolean(nextProc.mirrorY) &&
    cropEq
  );
}

/**
 * Remaps markers & annotations across geometry transformations (rotation, mirror, crop).
 * Skips full traversal if only pixel tone/filter parameters changed!
 */
export function transformContentGeometry(content, baseSize, nextProcessing) {
  const oldProcessing = content.processing || {};
  if (!hasGeometryChange(oldProcessing, nextProcessing)) {
    return {
      ...content,
      processing: nextProcessing
    };
  }

  const map = (point) => {
    const oldWorking = {
      x: point.x + (oldProcessing.crop?.x ?? 0),
      y: point.y + (oldProcessing.crop?.y ?? 0)
    };
    const orig = basePoint(oldWorking, baseSize, oldProcessing);
    return workingPoint(orig, baseSize, nextProcessing);
  };

  return {
    ...content,
    processing: nextProcessing,
    markers: (content.markers || []).map((m) => ({
      ...m,
      corners: m.corners.map(map),
      bands: (m.bands || []).map((b) => ({
        ...b,
        point: map(b.point),
        labelPoint: map(b.labelPoint)
      })),
      namePoint: m.namePoint ? map(m.namePoint) : undefined
    })),
    annotations: (content.annotations || []).map((a) => ({
      ...a,
      start: map(a.start),
      end: a.end ? map(a.end) : undefined
    }))
  };
}

export function transformCropForRotation(crop, width, height, angle) {
  if (!crop) return null;
  const normalized = ((angle % 360) + 360) % 360;
  if (normalized === 90) {
    return { x: height - crop.y - crop.height, y: crop.x, width: crop.height, height: crop.width };
  }
  if (normalized === 270) {
    return { x: crop.y, y: width - crop.x - crop.width, width: crop.height, height: crop.width };
  }
  if (normalized === 180) {
    return { x: width - crop.x - crop.width, y: height - crop.y - crop.height, width: crop.width, height: crop.height };
  }
  return null;
}
