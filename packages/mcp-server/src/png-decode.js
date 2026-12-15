import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';
import { addPngDpiBytes, crc32, readPngDpi } from '../../gelnote-core/src/index.js';

const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Zero-dependency 8-bit PNG decoder (Gray/RGB/Indexed/Gray+Alpha/RGBA) using Node's built-in zlib.
 */
export function decodePngBuffer(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 33 || PNG_SIGNATURE.some((b, idx) => bytes[idx] !== b)) {
    throw new Error('仅支持标准 PNG 图片文件解码（当前文件非合法 PNG 头）');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let plte = null;
  let trns = null;
  const idatChunks = [];

  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) {
      throw new Error(`PNG 块 ${type} 长度越界`);
    }
    const chunkData = bytes.subarray(dataStart, dataEnd);

    if (type === 'IHDR') {
      width = view.getUint32(dataStart);
      height = view.getUint32(dataStart + 4);
      bitDepth = chunkData[8];
      colorType = chunkData[9];
      interlace = chunkData[12];
    } else if (type === 'PLTE') {
      plte = chunkData;
    } else if (type === 'tRNS') {
      trns = chunkData;
    } else if (type === 'IDAT') {
      idatChunks.push(chunkData);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!width || !height) throw new Error('PNG 缺少有效 IHDR 尺寸');
  if (bitDepth !== 8) {
    throw new Error(`当前零依赖 PNG 解码器仅支持 8-bit 通道深度（此文件为 ${bitDepth}-bit）`);
  }
  if (interlace !== 0) {
    throw new Error('暂不支持 Adam7 隔行扫描 (interlace) PNG');
  }

  const channelMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = channelMap[colorType];
  if (!channels) {
    throw new Error(`不支持的 PNG colorType=${colorType}`);
  }

  const compressed = Buffer.concat(idatChunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
  const raw = inflateSync(compressed);
  const stride = width * channels;
  const expectedLen = (stride + 1) * height;
  if (raw.length < expectedLen) {
    throw new Error(`PNG IDAT 解压字节不足: expected=${expectedLen}, actual=${raw.length}`);
  }

  const unfiltered = new Uint8Array(width * height * channels);
  const bpp = channels;

  for (let y = 0; y < height; y += 1) {
    const rowStartIn = y * (stride + 1);
    const filterType = raw[rowStartIn];
    const rowStartOut = y * stride;
    const prevRowStart = (y - 1) * stride;

    for (let i = 0; i < stride; i += 1) {
      const xByte = raw[rowStartIn + 1 + i];
      const a = i >= bpp ? unfiltered[rowStartOut + i - bpp] : 0;
      const b = y > 0 ? unfiltered[prevRowStart + i] : 0;
      const c = y > 0 && i >= bpp ? unfiltered[prevRowStart + i - bpp] : 0;

      let recon = 0;
      if (filterType === 0) recon = xByte;
      else if (filterType === 1) recon = (xByte + a) & 0xff;
      else if (filterType === 2) recon = (xByte + b) & 0xff;
      else if (filterType === 3) recon = (xByte + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) recon = (xByte + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`未知 PNG 滤波器类型: ${filterType}`);

      unfiltered[rowStartOut + i] = recon;
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  const pxCount = width * height;
  if (colorType === 6) {
    rgba.set(unfiltered);
  } else if (colorType === 2) {
    for (let i = 0; i < pxCount; i += 1) {
      rgba[i * 4] = unfiltered[i * 3];
      rgba[i * 4 + 1] = unfiltered[i * 3 + 1];
      rgba[i * 4 + 2] = unfiltered[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    }
  } else if (colorType === 0) {
    for (let i = 0; i < pxCount; i += 1) {
      const g = unfiltered[i];
      rgba[i * 4] = g;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = g;
      rgba[i * 4 + 3] = 255;
    }
  } else if (colorType === 4) {
    for (let i = 0; i < pxCount; i += 1) {
      const g = unfiltered[i * 2];
      rgba[i * 4] = g;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = g;
      rgba[i * 4 + 3] = unfiltered[i * 2 + 1];
    }
  } else if (colorType === 3) {
    if (!plte) throw new Error('索引色 PNG 缺少 PLTE 调色板');
    for (let i = 0; i < pxCount; i += 1) {
      const idx = unfiltered[i];
      const pi = idx * 3;
      rgba[i * 4] = plte[pi] ?? 0;
      rgba[i * 4 + 1] = plte[pi + 1] ?? 0;
      rgba[i * 4 + 2] = plte[pi + 2] ?? 0;
      rgba[i * 4 + 3] = trns && idx < trns.length ? trns[idx] : 255;
    }
  }

  const dpi = readPngDpi(bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  return {
    width,
    height,
    data: rgba,
    channels,
    colorType,
    dpiX: dpi?.dpiX || 300,
    dpiY: dpi?.dpiY || 300,
    sha256
  };
}

/**
 * Pure Node 22 RGBA ImageData -> PNG encoder (useful for headless analysis/tests without Canvas).
 */
export function encodeRgbaToPng(imageData, dpiX = 300, dpiY = 300) {
  const { width, height, data } = imageData;
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const outRow = y * (stride + 1);
    raw[outRow] = 0; // None filter
    raw.set(data.subarray(y * stride, (y + 1) * stride), outRow + 1);
  }
  const compressed = deflateSync(raw);

  const makeChunk = (type, payload) => {
    const buf = new Uint8Array(12 + payload.length);
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, payload.length);
    for (let i = 0; i < 4; i += 1) buf[4 + i] = type.charCodeAt(i);
    buf.set(payload, 8);
    dv.setUint32(8 + payload.length, crc32(buf.subarray(4, 8 + payload.length)));
    return buf;
  };

  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width);
  iv.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const chunks = [
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', new Uint8Array(compressed.buffer, compressed.byteOffset, compressed.byteLength)),
    makeChunk('IEND', new Uint8Array(0))
  ];
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const rawPng = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    rawPng.set(c, pos);
    pos += c.length;
  }

  return Buffer.from(addPngDpiBytes(rawPng, dpiX, dpiY));
}
