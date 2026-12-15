import {
  add,
  defaultLabelPoint,
  laneGeometry,
  markerCentroid,
  multiply,
  projectOnLane,
  sideAnchorOnLane,
  subtract
} from './geometry.js';
import { clamp, luminanceAt, median, movingAverage, standardDeviation } from './math.js';

let seqCounter = 1;
function nextBandId(prefix = 'band') {
  seqCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${seqCounter}`;
}

export function sampleLaneProfile(imageData, region, sampleCount = 760, crossSamples = 11) {
  const lane = laneGeometry(region);
  const values = new Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    const t = sampleCount > 1 ? i / (sampleCount - 1) : 0;
    const center = add(lane.top, multiply(lane.axisVector, t));
    let sum = 0;
    for (let j = 0; j < crossSamples; j += 1) {
      const acrossT = crossSamples > 1 ? -0.42 + (0.84 * j) / (crossSamples - 1) : 0;
      sum += luminanceAt(imageData, add(center, multiply(lane.across, lane.width * acrossT)));
    }
    values[i] = sum / crossSamples;
  }
  return values;
}

function resolvePolarity(raw, polarity) {
  if (polarity === 'dark' || polarity === 'bright') return polarity;
  return median(raw) >= 128 ? 'dark' : 'bright';
}

function findPeaks(values, threshold, minDistance) {
  const candidates = [];
  const prominenceRadius = Math.max(6, Math.round(values.length / 90));
  for (let i = 2; i < values.length - 2; i += 1) {
    const left = Math.max(values[i - 2], values[i - 1]);
    const right = Math.max(values[i + 1], values[i + 2]);
    if (values[i] >= threshold && values[i] > left && values[i] > right) {
      let localMin = values[i];
      for (
        let j = Math.max(0, i - prominenceRadius);
        j <= Math.min(values.length - 1, i + prominenceRadius);
        j += 1
      ) {
        if (values[j] < localMin) localMin = values[j];
      }
      if (values[i] - localMin >= threshold * 0.55) {
        candidates.push(i);
      }
    }
  }
  candidates.sort((a, b) => values[b] - values[a]);
  const selected = [];
  for (const cand of candidates) {
    if (selected.every((other) => Math.abs(other - cand) >= minDistance)) {
      selected.push(cand);
    }
  }
  return selected.sort((a, b) => a - b);
}

function splitBroadPeaks(values, peaks, needed) {
  if (!peaks.length || needed <= 0) return peaks;
  const widths = peaks.map((peak) => {
    const half = values[peak] * 0.5;
    let left = peak;
    let right = peak;
    while (left > 0 && values[left - 1] > half) left -= 1;
    while (right < values.length - 1 && values[right + 1] > half) right += 1;
    return { peak, left, right, width: right - left + 1 };
  });
  const medianWidth = median(widths.map((w) => w.width));
  const result = new Set(peaks);
  const candidates = [...widths].sort((a, b) => b.width - a.width);
  for (const cand of candidates) {
    if (needed <= 0) break;
    if (cand.width < Math.max(8, medianWidth * 1.42)) continue;
    const offset = Math.max(2, Math.round(cand.width * 0.18));
    const left = cand.peak - offset;
    const right = cand.peak + offset;
    if (left <= 1 || right >= values.length - 2) continue;
    if (result.has(left) || result.has(right)) continue;
    result.delete(cand.peak);
    result.add(left);
    result.add(right);
    needed -= 1;
  }
  return [...result].sort((a, b) => a - b);
}

export function analyzeLane(imageData, region, sampleCount, expectedCount) {
  const lane = laneGeometry(region);
  const count = sampleCount || clamp(Math.round(lane.height), 900, 2400);
  const raw = sampleLaneProfile(imageData, region, count);
  const resolved = resolvePolarity(raw, region.polarity || 'auto');
  const signal = raw.map((v) => (resolved === 'dark' ? 255 - v : v));
  const smooth = movingAverage(signal, 2);
  const baseline = movingAverage(smooth, Math.max(19, Math.round(count / 20)));
  const residual = smooth.map((v, i) => Math.max(0, v - baseline[i]));
  const center = median(residual);
  const mad = median(residual.map((v) => Math.abs(v - center))) * 1.4826;
  const std = Math.max(mad, standardDeviation(residual) * 0.35, 0.001);
  const sensitivity = clamp(region.sensitivity ?? 60, 0, 100);
  const minDistance = Math.max(2, Math.round(count / 360));
  const factor = 4.2 - sensitivity * 0.031;
  let threshold = center + std * factor;
  let peaks = findPeaks(residual, threshold, minDistance);

  const target = expectedCount && expectedCount > 0 ? expectedCount : 0;
  for (let attempt = 0; target > 0 && peaks.length < target && attempt < 3; attempt += 1) {
    threshold *= 0.68;
    peaks = findPeaks(residual, threshold, minDistance);
  }
  if (target > 0 && peaks.length < target) {
    peaks = splitBroadPeaks(residual, peaks, target - peaks.length);
  }
  if (peaks.length === 0) {
    peaks = findPeaks(residual, Math.max(center + std * 0.65, 0.15), minDistance);
  }
  if (target > 0 && peaks.length > target) {
    peaks = peaks
      .sort((a, b) => residual[b] - residual[a])
      .slice(0, target)
      .sort((a, b) => a - b);
  }
  if (peaks.length > 40) {
    peaks = peaks
      .sort((a, b) => residual[b] - residual[a])
      .slice(0, 40)
      .sort((a, b) => a - b);
  }

  const peakScores = peaks.map((idx) => residual[idx] / std);
  const confidence =
    peakScores.length > 0
      ? clamp(
          peakScores.slice(0, Math.min(6, peakScores.length)).reduce((a, b) => a + b, 0) /
            Math.min(6, peakScores.length) /
            5,
          0,
          1
        )
      : 0;

  return { raw, residual, peaks, scores: peakScores, polarity: resolved, confidence };
}

export function createBands(region, tPositions, profile, fontSizePx, scores = []) {
  const side = region.labelSide || profile?.labelSide || 'right';
  return tPositions.map((t, idx) => {
    const point = sideAnchorOnLane(region, t, side);
    const bp = profile && profile.bands.length === tPositions.length ? profile.bands[idx] : undefined;
    return {
      id: nextBandId('band'),
      t,
      point,
      labelPoint: defaultLabelPoint(region, point, side, fontSizePx),
      bp,
      manual: false,
      confidence: scores[idx],
      labelVisible: true
    };
  });
}

/**
 * Conservative rule: NEVER silently mis-assign bp if detected band count != profile.bands.length.
 */
export function relabelBands(region, profile, fontSizePx = 18) {
  const exactMatch = Boolean(profile && profile.bands.length === (region.bands || []).length);
  const side = region.labelSide || profile?.labelSide || 'right';
  const bands = (region.bands || []).map((band, idx) => ({
    ...band,
    bp: exactMatch ? profile.bands[idx] : undefined,
    labelPoint: band.labelPoint ?? defaultLabelPoint(region, band.point, side, fontSizePx)
  }));
  return {
    ...region,
    bands,
    needsReview: !exactMatch || (region.confidence !== undefined && region.confidence < 0.35),
    warning: profile
      ? exactMatch
        ? undefined
        : `应为 ${profile.bands.length} 条，当前检测到 ${bands.length} 条。请补点、删点或拆分邻近带，数量一致后才会标注 bp。`
      : '尚未选择 Marker 型号。'
  };
}

export function detectMarkerRegion(region, imageData, profile, fontSizePx = 18) {
  const lane = laneGeometry(region);
  const sampleCount = clamp(Math.round(lane.height), 900, 2400);
  const analysis = analyzeLane(imageData, region, sampleCount, profile?.bands?.length);
  const tPositions = analysis.peaks.map((idx) => idx / (analysis.raw.length - 1));
  const next = {
    ...region,
    detectedPolarity: analysis.polarity,
    bands: createBands(region, tPositions, profile, fontSizePx, analysis.scores),
    confidence: analysis.confidence
  };
  return relabelBands(next, profile, fontSizePx);
}

export function splitMarkerBand(marker, imageData, bandId, profile, fontSizePx = 18) {
  const band = (marker.bands || []).find((b) => b.id === bandId);
  if (!band) return marker;
  const lane = laneGeometry(marker);
  const projected = projectOnLane(marker, band.point);
  const sampleCount = clamp(Math.round(lane.height), 900, 2400);
  const analysis = analyzeLane(imageData, marker, sampleCount, undefined);
  const targetIdx = projected.t * (analysis.raw.length - 1);
  const searchRadius = Math.max(8, Math.round(analysis.raw.length * 0.045));
  const localPeaks = analysis.peaks
    .filter((idx) => Math.abs(idx - targetIdx) <= searchRadius)
    .sort((a, b) => analysis.residual[b] - analysis.residual[a]);

  let t1 = projected.t;
  let t2 = projected.t;
  if (localPeaks.length >= 2) {
    [t1, t2] = localPeaks
      .slice(0, 2)
      .map((idx) => idx / (analysis.raw.length - 1))
      .sort((a, b) => a - b);
  } else {
    const offset = clamp(7 / Math.max(1, lane.height), 0.006, 0.018);
    t1 = clamp(projected.t - offset, 0, 1);
    t2 = clamp(projected.t + offset, 0, 1);
  }

  const side = marker.labelSide || 'right';
  const replacement = [t1, t2].map((t, idx) => {
    const point = sideAnchorOnLane(marker, t, side);
    return {
      id: nextBandId('band'),
      t,
      point,
      labelPoint: defaultLabelPoint(marker, point, side, fontSizePx),
      manual: true,
      confidence: localPeaks[idx] !== undefined ? 0.45 : 0.25,
      labelVisible: true
    };
  });

  const bands = marker.bands
    .flatMap((item) => (item.id === bandId ? replacement : [item]))
    .sort((a, b) => projectOnLane(marker, a.point).t - projectOnLane(marker, b.point).t);

  return relabelBands({ ...marker, bands }, profile, fontSizePx);
}

function cornersInsideImage(corners, image) {
  return corners.every(
    (p) => p.x >= 1 && p.y >= 1 && p.x <= image.width - 1 && p.y <= image.height - 1
  );
}

function regionsOverlap(a, b) {
  const aC = markerCentroid(a);
  const bC = markerCentroid(b);
  const lane = laneGeometry(a);
  const sep = subtract(bC, aC);
  const along = Math.abs(sep.x * lane.across.x + sep.y * lane.across.y);
  return along < lane.width * 1.1;
}

export function proposeMarkerRegions(source, imageData, existing = []) {
  const lane = laneGeometry(source);
  const diag = Math.hypot(imageData.width, imageData.height);
  const step = Math.max(8, lane.width * 0.45);
  const sourceAnalysis = analyzeLane(imageData, source, 260);
  const sourceScore =
    standardDeviation(sourceAnalysis.residual) * (1 + Math.min(sourceAnalysis.peaks.length, 8) * 0.09);
  const candidates = [];

  for (let offset = -diag; offset <= diag; offset += step) {
    if (Math.abs(offset) < lane.width * 1.35) continue;
    const shift = multiply(lane.across, offset);
    const corners = source.corners.map((p) => add(p, shift));
    if (!cornersInsideImage(corners, imageData)) continue;
    const cand = {
      ...source,
      id: nextBandId('marker-cand'),
      corners,
      profileId: null,
      status: 'candidate',
      bands: [],
      warning: undefined,
      confidence: undefined,
      visible: true,
      locked: false
    };
    if (existing.some((reg) => regionsOverlap(reg, cand))) continue;
    const analysis = analyzeLane(imageData, cand, 260);
    if (analysis.peaks.length < 2) continue;
    const score =
      standardDeviation(analysis.residual) * (1 + Math.min(analysis.peaks.length, 8) * 0.09);
    if (sourceScore > 0 && score < sourceScore * 0.35) continue;
    candidates.push({ region: cand, score });
  }

  candidates.sort((a, b) => b.score - a.score);
  const accepted = [];
  for (const cand of candidates) {
    if (accepted.every((o) => !regionsOverlap(o.region, cand.region))) {
      accepted.push(cand);
    }
    if (accepted.length === 4) break;
  }

  return accepted.map(({ region, score }) => ({
    ...region,
    confidence: sourceScore > 0 ? clamp(score / (sourceScore * 1.6), 0.2, 1) : undefined
  }));
}
