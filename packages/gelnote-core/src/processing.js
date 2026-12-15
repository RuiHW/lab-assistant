import { boxBlurFloat32, boxBlurRgba, clamp, median } from './math.js';
import { rotatedBounds } from './geometry.js';

export const DEFAULT_PROCESSING = {
  rotation: 0,
  mirrorX: false,
  mirrorY: false,
  crop: null,
  brightness: 1,
  contrast: 1,
  gamma: 1,
  grayscale: false,
  invert: false,
  autoContrast: false,
  sharpen: 0,
  denoise: 0,
  backgroundEqualization: false
};

export function makeImageData(data, width, height) {
  const clamped = data instanceof Uint8ClampedArray ? data : new Uint8ClampedArray(data);
  if (typeof ImageData !== 'undefined') {
    return new ImageData(clamped, width, height);
  }
  return { width, height, data: clamped };
}

export function createProcessingSettings(backgroundEqualization = false) {
  return {
    ...DEFAULT_PROCESSING,
    backgroundEqualization: Boolean(backgroundEqualization)
  };
}

/**
 * 256-entry precomputed Tone Lookup Table (LUT) replacing W*H*3 Math.pow() calls.
 */
export function buildToneLut({ brightness = 1, contrast = 1, gamma = 1, invert = false } = {}) {
  const lut = new Uint8Array(256);
  const gammaPower = 1 / Math.max(0.1, Number(gamma) || 1);
  const b = Number(brightness) || 1;
  const c = Number(contrast) || 1;
  for (let i = 0; i < 256; i += 1) {
    let val = ((i - 128) * c + 128) * b;
    val = 255 * Math.pow(clamp(val, 0, 255) / 255, gammaPower);
    let out = Math.round(clamp(val, 0, 255));
    if (invert) out = 255 - out;
    lut[i] = out;
  }
  return lut;
}

export function computeEdgeBackground(imageData) {
  const { data, width, height } = imageData;
  const values = [];
  const step = Math.max(1, Math.round(Math.min(width, height) / 120));
  const ySamples = [0, 1, 2, height - 3, height - 2, height - 1].filter((y) => y >= 0 && y < height);
  const xSamples = [0, 1, 2, width - 3, width - 2, width - 1].filter((x) => x >= 0 && x < width);

  for (let x = 0; x < width; x += step) {
    for (const y of ySamples) {
      const idx = (y * width + x) * 4;
      values.push(data[idx] * 0.2126 + data[idx + 1] * 0.7152 + data[idx + 2] * 0.0722);
    }
  }
  for (let y = 0; y < height; y += step) {
    for (const x of xSamples) {
      const idx = (y * width + x) * 4;
      values.push(data[idx] * 0.2126 + data[idx + 1] * 0.7152 + data[idx + 2] * 0.0722);
    }
  }
  return values.length ? Math.round(median(values)) : 128;
}

/**
 * Pure pixel processing pipeline (works identically in Browser & Node.js).
 */
export function applyPixelPipeline(srcImageData, settings = DEFAULT_PROCESSING) {
  const { width, height } = srcImageData;
  const data = new Uint8ClampedArray(srcImageData.data);
  const length = width * height;

  if (settings.autoContrast) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < data.length; i += 4) {
      const lum = Math.round(data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722);
      hist[lum] += 1;
    }
    const lowTarget = length * 0.01;
    const highTarget = length * 0.99;
    let cum = 0;
    let low = 0;
    let high = 255;
    for (let v = 0; v < 256; v += 1) {
      cum += hist[v];
      if (cum >= lowTarget) {
        low = v;
        break;
      }
    }
    cum = 0;
    for (let v = 0; v < 256; v += 1) {
      cum += hist[v];
      if (cum >= highTarget) {
        high = v;
        break;
      }
    }
    const span = Math.max(1, high - low);
    const scale = 255 / span;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = clamp((data[i] - low) * scale, 0, 255);
      data[i + 1] = clamp((data[i + 1] - low) * scale, 0, 255);
      data[i + 2] = clamp((data[i + 2] - low) * scale, 0, 255);
    }
  }

  if (settings.backgroundEqualization) {
    const lum = new Float32Array(length);
    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      lum[p] = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
    }
    const bg = boxBlurFloat32(lum, width, height, Math.max(8, Math.round(Math.min(width, height) / 28)));
    let bgSum = 0;
    for (let p = 0; p < bg.length; p += 1) bgSum += bg[p];
    const mean = bgSum / Math.max(1, bg.length);
    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      const delta = (bg[p] - mean) * 0.72;
      data[i] = clamp(data[i] - delta, 0, 255);
      data[i + 1] = clamp(data[i + 1] - delta, 0, 255);
      data[i + 2] = clamp(data[i + 2] - delta, 0, 255);
    }
  }

  if ((settings.denoise || 0) > 0 || (settings.sharpen || 0) > 0) {
    const blurred = boxBlurRgba(data, width, height, 1);
    const denoise = clamp(Number(settings.denoise) || 0, 0, 1);
    const sharpenAmt = (Number(settings.sharpen) || 0) * 1.8;

    for (let i = 0; i < data.length; i += 4) {
      if (denoise > 0) {
        data[i] = data[i] * (1 - denoise) + blurred[i] * denoise;
        data[i + 1] = data[i + 1] * (1 - denoise) + blurred[i + 1] * denoise;
        data[i + 2] = data[i + 2] * (1 - denoise) + blurred[i + 2] * denoise;
      }
      if (sharpenAmt > 0) {
        data[i] = clamp(data[i] + (data[i] - blurred[i]) * sharpenAmt, 0, 255);
        data[i + 1] = clamp(data[i + 1] + (data[i + 1] - blurred[i + 1]) * sharpenAmt, 0, 255);
        data[i + 2] = clamp(data[i + 2] + (data[i + 2] - blurred[i + 2]) * sharpenAmt, 0, 255);
      }
    }
  }

  const isIdentityTone =
    (settings.brightness ?? 1) === 1 &&
    (settings.contrast ?? 1) === 1 &&
    (settings.gamma ?? 1) === 1 &&
    !settings.invert;

  if (!isIdentityTone || settings.grayscale) {
    const lut = buildToneLut(settings);
    if (settings.grayscale) {
      for (let i = 0; i < data.length; i += 4) {
        const g = Math.round(data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722);
        const mapped = lut[g];
        data[i] = mapped;
        data[i + 1] = mapped;
        data[i + 2] = mapped;
      }
    } else {
      for (let i = 0; i < data.length; i += 4) {
        data[i] = lut[data[i]];
        data[i + 1] = lut[data[i + 1]];
        data[i + 2] = lut[data[i + 2]];
      }
    }
  }

  return makeImageData(data, width, height);
}

export function autoCropRect(imageData) {
  const { data, width, height } = imageData;
  const sampleStep = Math.max(1, Math.round(Math.min(width, height) / 220));
  const border = [];
  const ySamples = [0, 1, 2, height - 3, height - 2, height - 1].filter((y) => y >= 0 && y < height);
  for (let x = 0; x < width; x += sampleStep) {
    for (const y of ySamples) {
      const idx = (y * width + x) * 4;
      border.push(data[idx] * 0.2126 + data[idx + 1] * 0.7152 + data[idx + 2] * 0.0722);
    }
  }
  const bg = border.length ? median(border) : 128;
  let left = width;
  let right = 0;
  let top = height;
  let bottom = 0;
  for (let y = 0; y < height; y += sampleStep) {
    for (let x = 0; x < width; x += sampleStep) {
      const idx = (y * width + x) * 4;
      const lum = data[idx] * 0.2126 + data[idx + 1] * 0.7152 + data[idx + 2] * 0.0722;
      if (Math.abs(lum - bg) > 14) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  if (right <= left || bottom <= top) return null;
  const margin = Math.round(Math.min(width, height) * 0.015);
  const x = Math.max(0, left - margin);
  const y = Math.max(0, top - margin);
  return {
    x,
    y,
    width: Math.min(width - x, right - left + margin * 2),
    height: Math.min(height - y, bottom - top + margin * 2)
  };
}

function clampCrop(crop, width, height) {
  if (!crop) return { x: 0, y: 0, width, height };
  const x = clamp(Math.round(crop.x), 0, Math.max(0, width - 1));
  const y = clamp(Math.round(crop.y), 0, Math.max(0, height - 1));
  return {
    x,
    y,
    width: clamp(Math.round(crop.width), 1, width - x),
    height: clamp(Math.round(crop.height), 1, height - y)
  };
}

/**
 * Browser 2-stage cached image pipeline:
 * Stage 1 (Geometry): rotates, mirrors, crops ONLY when geometry changes.
 * Stage 2 (Pixel LUT): executes fast typed-array pipeline with ZERO toDataURL().
 */
export class GelImagePipeline {
  constructor() {
    this.baseImageData = null;
    this.baseCanvas = null;
    this.edgeBg = 128;
    this.lastGeomKey = null;
    this.geomImageData = null;
    this.lastProcKey = null;
    this.processedImageData = null;
  }

  setBaseImage(imageData) {
    this.baseImageData = imageData;
    this.edgeBg = computeEdgeBackground(imageData);
    this.lastGeomKey = null;
    this.geomImageData = null;
    this.lastProcKey = null;
    this.processedImageData = null;

    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = imageData.width;
      c.height = imageData.height;
      const ctx = c.getContext('2d');
      ctx.putImageData(imageData, 0, 0);
      this.baseCanvas = c;
    }
  }

  getGeometryImageData(settings) {
    if (!this.baseImageData) return null;
    const geomKey = JSON.stringify({
      r: settings.rotation || 0,
      mx: Boolean(settings.mirrorX),
      my: Boolean(settings.mirrorY),
      crop: settings.crop || null
    });
    if (geomKey === this.lastGeomKey && this.geomImageData) {
      return this.geomImageData;
    }

    const isIdentityGeom =
      (settings.rotation || 0) === 0 &&
      !settings.mirrorX &&
      !settings.mirrorY &&
      !settings.crop;

    if (isIdentityGeom) {
      this.lastGeomKey = geomKey;
      this.geomImageData = this.baseImageData;
      return this.geomImageData;
    }

    if (typeof document === 'undefined' || !this.baseCanvas) {
      this.lastGeomKey = geomKey;
      this.geomImageData = this.baseImageData;
      return this.geomImageData;
    }

    const bounds = rotatedBounds(this.baseImageData.width, this.baseImageData.height, settings.rotation || 0);
    const ow = Math.max(1, Math.ceil(bounds.width));
    const oh = Math.max(1, Math.ceil(bounds.height));
    const oc = document.createElement('canvas');
    oc.width = ow;
    oc.height = oh;
    const octx = oc.getContext('2d', { willReadFrequently: true });
    octx.fillStyle = `rgb(${this.edgeBg}, ${this.edgeBg}, ${this.edgeBg})`;
    octx.fillRect(0, 0, ow, oh);
    octx.save();
    octx.translate(ow / 2, oh / 2);
    octx.rotate(((settings.rotation || 0) * Math.PI) / 180);
    octx.scale(settings.mirrorX ? -1 : 1, settings.mirrorY ? -1 : 1);
    octx.drawImage(this.baseCanvas, -this.baseImageData.width / 2, -this.baseImageData.height / 2);
    octx.restore();

    const rect = clampCrop(settings.crop, ow, oh);
    this.geomImageData = octx.getImageData(rect.x, rect.y, rect.width, rect.height);
    this.lastGeomKey = geomKey;
    this.lastProcKey = null;
    return this.geomImageData;
  }

  getProcessedImageData(settings) {
    const geom = this.getGeometryImageData(settings);
    if (!geom) return null;
    const procKey = JSON.stringify(settings);
    if (procKey === this.lastProcKey && this.processedImageData) {
      return this.processedImageData;
    }
    this.processedImageData = applyPixelPipeline(geom, settings);
    this.lastProcKey = procKey;
    return this.processedImageData;
  }
}
