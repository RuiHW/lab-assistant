/**
 * Shared zero-dependency low-level utilities reused across shared, gelnote-core,
 * crispr-qc-core, and web packages.
 */

export function clamp(val, lo, hi) {
  const num = Number(val);
  const safe = Number.isFinite(num) ? num : 0;
  return Math.min(hi, Math.max(lo, safe));
}

export function roundNum(val, digits = 4) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  const factor = 10 ** digits;
  return Math.round(num * factor) / factor;
}

export function calcMean(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += Number(values[i]) || 0;
  }
  return sum / values.length;
}

export function calcSampleSd(values, mean = calcMean(values)) {
  if (!Array.isArray(values) || values.length < 2) return 0;
  let sqSum = 0;
  for (let i = 0; i < values.length; i += 1) {
    const d = (Number(values[i]) || 0) - mean;
    sqSum += d * d;
  }
  return Math.sqrt(Math.max(0, sqSum / (values.length - 1)));
}

export function escXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function csvCell(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function deepClone(val) {
  if (typeof structuredClone === 'function') {
    return structuredClone(val);
  }
  return JSON.parse(JSON.stringify(val));
}

export function inferGroupName(rawName, fallback = 'Unassigned') {
  const s = String(rawName || '').trim();
  if (!s) return fallback;
  const stripped = s.replace(/(?:[\s_\-#]*|\(\s*)(\d+)\s*\)?$/, '').trim();
  return stripped || s;
}
