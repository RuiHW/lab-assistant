import { makeImageData } from './processing.js';

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function readPngDpi(bytesInput) {
  const bytes = bytesInput instanceof Uint8Array ? bytesInput : new Uint8Array(bytesInput);
  if (bytes.length < 24 || PNG_SIG.some((v, idx) => bytes[idx] !== v)) {
    return undefined;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    if (type === 'pHYs' && length >= 9 && offset + 17 <= bytes.length) {
      const ppuX = view.getUint32(offset + 8);
      const ppuY = view.getUint32(offset + 12);
      const unit = bytes[offset + 16];
      if (unit === 1) {
        return {
          dpiX: Math.round(ppuX * 0.0254),
          dpiY: Math.round(ppuY * 0.0254)
        };
      }
    }
    if (type === 'IEND') break;
    offset += 12 + length;
  }
  return undefined;
}

export function addPngDpiBytes(bytesInput, dpiX, dpiY) {
  const source = bytesInput instanceof Uint8Array ? bytesInput : new Uint8Array(bytesInput);
  if (source.length < 8 || PNG_SIG.some((v, idx) => source[idx] !== v)) {
    return source;
  }
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  const chunks = [source.slice(0, 8)];

  const makeChunk = (type, data) => {
    const chunk = new Uint8Array(12 + data.length);
    const cv = new DataView(chunk.buffer);
    cv.setUint32(0, data.length);
    for (let i = 0; i < 4; i += 1) chunk[4 + i] = type.charCodeAt(i);
    chunk.set(data, 8);
    cv.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
    return chunk;
  };

  const physics = new Uint8Array(9);
  const pv = new DataView(physics.buffer);
  pv.setUint32(0, Math.max(1, Math.round(dpiX / 0.0254)));
  pv.setUint32(4, Math.max(1, Math.round(dpiY / 0.0254)));
  physics[8] = 1;

  let offset = 8;
  let inserted = false;
  while (offset + 12 <= source.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(
      source[offset + 4],
      source[offset + 5],
      source[offset + 6],
      source[offset + 7]
    );
    const end = offset + 12 + length;
    if (type === 'pHYs') {
      offset = end;
      continue;
    }
    chunks.push(source.slice(offset, end));
    if (type === 'IHDR' && !inserted) {
      chunks.push(makeChunk('pHYs', physics));
      inserted = true;
    }
    if (type === 'IEND') break;
    offset = end;
  }

  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export async function addPngDpiBlob(blob, dpiX, dpiY) {
  const buf = await blob.arrayBuffer();
  const outBytes = addPngDpiBytes(new Uint8Array(buf), dpiX, dpiY);
  return new Blob([outBytes], { type: 'image/png' });
}

export function inspectImageHeader(bytesInput) {
  const bytes = bytesInput instanceof Uint8Array ? bytesInput : new Uint8Array(bytesInput);
  if (bytes.length < 12) {
    throw new Error('图像数据过短或已损坏');
  }

  // PNG
  if (PNG_SIG.every((v, i) => bytes[i] === v) && bytes.length >= 24) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    const bitDepth = bytes[24];
    const colorType = bytes[25];
    const dpi = readPngDpi(bytes);
    return {
      format: 'png',
      width,
      height,
      bitDepth,
      colorType,
      dpiX: dpi?.dpiX,
      dpiY: dpi?.dpiY
    };
  }

  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 2;
    while (pos + 9 < bytes.length) {
      if (bytes[pos] !== 0xff) break;
      const marker = bytes[pos + 1];
      const len = view.getUint16(pos + 2);
      if (marker >= 0xc0 && marker <= 0xc3) {
        const height = view.getUint16(pos + 5);
        const width = view.getUint16(pos + 7);
        return { format: 'jpeg', width, height };
      }
      pos += 2 + len;
    }
    return { format: 'jpeg', width: 0, height: 0 };
  }

  // TIFF
  const isTiffLE = bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 42;
  const isTiffBE = bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[3] === 42;
  if (isTiffLE || isTiffBE) {
    const le = isTiffLE;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const ifdOff = view.getUint32(4, le);
    if (ifdOff + 2 <= bytes.length) {
      const entries = view.getUint16(ifdOff, le);
      let width = 0;
      let height = 0;
      for (let i = 0; i < entries; i += 1) {
        const off = ifdOff + 2 + i * 12;
        if (off + 12 > bytes.length) break;
        const tag = view.getUint16(off, le);
        const type = view.getUint16(off + 2, le);
        const val = type === 3 ? view.getUint16(off + 8, le) : view.getUint32(off + 8, le);
        if (tag === 256) width = val;
        if (tag === 257) height = val;
      }
      return { format: 'tiff', width, height };
    }
  }

  throw new Error('不支持的图像格式（仅支持 PNG / JPEG / TIFF）');
}

/**
 * Deterministic synthetic gel generator (bright bands on dark UV background) for testing & demo mode.
 */
export function createSyntheticGelImageData({
  width = 840,
  height = 560,
  ladderBands = [2000, 1500, 1000, 750, 500, 250, 100],
  sampleLanes = [
    [420],
    [420, 260],
    [260],
    [420, 260],
    [420],
    [260],
    []
  ],
  closeBands = null
} = {}) {
  const data = new Uint8ClampedArray(width * height * 4);
  // Subtle uneven background gradient (bright gel edges / dark chamber)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const bg = 24 + Math.round(6 * Math.sin((x / width) * Math.PI) + 4 * (y / height));
      const idx = (y * width + x) * 4;
      data[idx] = bg;
      data[idx + 1] = bg + 4;
      data[idx + 2] = bg + 3;
      data[idx + 3] = 255;
    }
  }

  const allBps = [...ladderBands, ...sampleLanes.flat()];
  const maxBp = Math.max(...allBps, 2000) * 1.15;
  const minBp = Math.max(40, Math.min(...allBps, 100) * 0.8);
  const logMax = Math.log10(maxBp);
  const logMin = Math.log10(minBp);

  const bpToY = (bp) => {
    const ratio = (logMax - Math.log10(Math.max(minBp, Math.min(maxBp, bp)))) / (logMax - logMin);
    return Math.round(height * (0.14 + ratio * 0.72));
  };

  const paintBand = (cx, laneW, cy, intensity = 215, sigmaY = 3.2) => {
    const x0 = Math.max(0, Math.round(cx - laneW * 0.36));
    const x1 = Math.min(width - 1, Math.round(cx + laneW * 0.36));
    const y0 = Math.max(0, Math.round(cy - sigmaY * 3));
    const y1 = Math.min(height - 1, Math.round(cy + sigmaY * 3));
    for (let y = y0; y <= y1; y += 1) {
      const dy = (y - cy) / sigmaY;
      const gY = Math.exp(-0.5 * dy * dy);
      for (let x = x0; x <= x1; x += 1) {
        const edgeFade = 1 - Math.pow(Math.abs(x - cx) / (laneW * 0.42), 4);
        const addVal = Math.max(0, gY * edgeFade * intensity);
        const idx = (y * width + x) * 4;
        data[idx] = Math.min(255, data[idx] + Math.round(addVal * 0.82));
        data[idx + 1] = Math.min(255, data[idx + 1] + Math.round(addVal));
        data[idx + 2] = Math.min(255, data[idx + 2] + Math.round(addVal * 0.86));
      }
    }
  };

  const totalLanes = 1 + sampleLanes.length;
  const padX = Math.round(width * 0.08);
  const usableW = width - padX * 2;
  const laneSpacing = usableW / totalLanes;
  const laneW = Math.round(laneSpacing * 0.65);

  // Lane 0: Ladder
  const ladderCx = Math.round(padX + laneSpacing * 0.5);
  const ladderYs = closeBands
    ? closeBands
    : ladderBands.map((bp) => bpToY(bp));

  ladderYs.forEach((cy, idx) => {
    const bright = idx === 2 || idx === 4 ? 230 : 205;
    paintBand(ladderCx, laneW, cy, bright, closeBands ? 2.1 : 3.0);
  });

  // Sample lanes
  sampleLanes.forEach((bands, lIdx) => {
    const cx = Math.round(padX + laneSpacing * (lIdx + 1.5));
    bands.forEach((bp) => paintBand(cx, laneW, bpToY(bp), 210, 3.3));
  });

  return {
    imageData: makeImageData(data, width, height),
    ladderRect: {
      x1: Math.round(ladderCx - laneW * 0.52),
      y1: Math.round(height * 0.08),
      x2: Math.round(ladderCx + laneW * 0.52),
      y2: Math.round(height * 0.92)
    },
    laneCentersX: Array.from({ length: totalLanes }, (_, i) => Math.round(padX + laneSpacing * (i + 0.5)))
  };
}
