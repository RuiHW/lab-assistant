export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function median(values) {
  if (!values || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function standardDeviation(values) {
  if (!values || values.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) sum += values[i];
  const mean = sum / values.length;
  let sq = 0;
  for (let i = 0; i < values.length; i += 1) {
    const d = values[i] - mean;
    sq += d * d;
  }
  return Math.sqrt(sq / values.length);
}

export function luminanceAt(imageData, xOrPoint, yMaybe) {
  const x = typeof xOrPoint === 'object' ? xOrPoint.x : xOrPoint;
  const y = typeof xOrPoint === 'object' ? xOrPoint.y : yMaybe;
  const px = clamp(Math.round(x), 0, imageData.width - 1);
  const py = clamp(Math.round(y), 0, imageData.height - 1);
  const idx = (py * imageData.width + px) * 4;
  const d = imageData.data;
  return d[idx] * 0.2126 + d[idx + 1] * 0.7152 + d[idx + 2] * 0.0722;
}

export function movingAverage(values, radius) {
  if (!values.length) return [];
  const res = new Array(values.length);
  let sum = 0;
  let count = 0;
  let left = 0;
  let right = -1;
  for (let i = 0; i < values.length; i += 1) {
    const tLeft = Math.max(0, i - radius);
    const tRight = Math.min(values.length - 1, i + radius);
    while (right < tRight) {
      right += 1;
      sum += values[right];
      count += 1;
    }
    while (left < tLeft) {
      sum -= values[left];
      count -= 1;
      left += 1;
    }
    res[i] = sum / Math.max(1, count);
  }
  return res;
}

/**
 * O(W*H) separable box blur on Float32Array luminance map.
 */
export function boxBlurFloat32(values, width, height, radius) {
  const horizontal = new Float32Array(values.length);
  const output = new Float32Array(values.length);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width;
    let sum = 0;
    let count = 0;
    let left = 0;
    let right = -1;
    for (let x = 0; x < width; x += 1) {
      const tRight = Math.min(width - 1, x + radius);
      const tLeft = Math.max(0, x - radius);
      while (right < tRight) {
        right += 1;
        sum += values[rowOff + right];
        count += 1;
      }
      while (left < tLeft) {
        sum -= values[rowOff + left];
        count -= 1;
        left += 1;
      }
      horizontal[rowOff + x] = sum / Math.max(1, count);
    }
  }
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    let count = 0;
    let top = 0;
    let bottom = -1;
    for (let y = 0; y < height; y += 1) {
      const tBottom = Math.min(height - 1, y + radius);
      const tTop = Math.max(0, y - radius);
      while (bottom < tBottom) {
        bottom += 1;
        sum += horizontal[bottom * width + x];
        count += 1;
      }
      while (top < tTop) {
        sum -= horizontal[top * width + x];
        count -= 1;
        top += 1;
      }
      output[y * width + x] = sum / Math.max(1, count);
    }
  }
  return output;
}

/**
 * O(W*H) separable box blur on RGBA Uint8ClampedArray for fast denoise/sharpen.
 */
export function boxBlurRgba(srcData, width, height, radius = 1) {
  const len = width * height * 4;
  const horiz = new Float32Array(len);
  const out = new Uint8ClampedArray(len);

  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width;
    let sr = 0, sg = 0, sb = 0, count = 0;
    let left = 0, right = -1;
    for (let x = 0; x < width; x += 1) {
      const tRight = Math.min(width - 1, x + radius);
      const tLeft = Math.max(0, x - radius);
      while (right < tRight) {
        right += 1;
        const idx = (rowOff + right) * 4;
        sr += srcData[idx];
        sg += srcData[idx + 1];
        sb += srcData[idx + 2];
        count += 1;
      }
      while (left < tLeft) {
        const idx = (rowOff + left) * 4;
        sr -= srcData[idx];
        sg -= srcData[idx + 1];
        sb -= srcData[idx + 2];
        count -= 1;
        left += 1;
      }
      const o = (rowOff + x) * 4;
      const inv = 1 / Math.max(1, count);
      horiz[o] = sr * inv;
      horiz[o + 1] = sg * inv;
      horiz[o + 2] = sb * inv;
      horiz[o + 3] = srcData[o + 3];
    }
  }

  for (let x = 0; x < width; x += 1) {
    let sr = 0, sg = 0, sb = 0, count = 0;
    let top = 0, bottom = -1;
    for (let y = 0; y < height; y += 1) {
      const tBottom = Math.min(height - 1, y + radius);
      const tTop = Math.max(0, y - radius);
      while (bottom < tBottom) {
        bottom += 1;
        const idx = (bottom * width + x) * 4;
        sr += horiz[idx];
        sg += horiz[idx + 1];
        sb += horiz[idx + 2];
        count += 1;
      }
      while (top < tTop) {
        const idx = (top * width + x) * 4;
        sr -= horiz[idx];
        sg -= horiz[idx + 1];
        sb -= horiz[idx + 2];
        count -= 1;
        top += 1;
      }
      const o = (y * width + x) * 4;
      const inv = 1 / Math.max(1, count);
      out[o] = Math.round(sr * inv);
      out[o + 1] = Math.round(sg * inv);
      out[o + 2] = Math.round(sb * inv);
      out[o + 3] = srcData[o + 3];
    }
  }
  return out;
}
