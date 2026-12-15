import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeRgbaToPng } from '../packages/mcp-server/src/png-decode.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function pointToSegmentDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy || 1;
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq));
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  return Math.hypot(px - cx, py - cy);
}

function roundedRectSdf(x, y, cx, cy, halfW, halfH, radius) {
  const dx = Math.abs(x - cx) - (halfW - radius);
  const dy = Math.abs(y - cy) - (halfH - radius);
  const qx = Math.max(dx, 0);
  const qy = Math.max(dy, 0);
  return Math.hypot(qx, qy) + Math.min(Math.max(dx, dy), 0) - radius;
}

function drawMasterIcon(size = 512) {
  const data = new Uint8ClampedArray(size * size * 4);

  const sampleColor = (u, v) => {
    // Background rounded tile (#3F6F58 gradient to #2E5744)
    const tileDist = roundedRectSdf(u, v, 0.5, 0.5, 0.46, 0.46, 0.11);
    if (tileDist > 0) return [0, 0, 0, 0];

    const grad = 0.5 * u + 0.5 * v;
    let r = 63 - grad * 17;
    let g = 111 - grad * 24;
    let b = 88 - grad * 20;

    // Subtle cream lab flask icon centered inside tile
    const neck =
      pointToSegmentDist(u, v, 0.43, 0.25, 0.43, 0.42) <= 0.024 ||
      pointToSegmentDist(u, v, 0.57, 0.25, 0.57, 0.42) <= 0.024 ||
      pointToSegmentDist(u, v, 0.40, 0.25, 0.60, 0.25) <= 0.024;
    const bodyLeft = pointToSegmentDist(u, v, 0.43, 0.42, 0.28, 0.72) <= 0.025;
    const bodyRight = pointToSegmentDist(u, v, 0.57, 0.42, 0.72, 0.72) <= 0.025;
    const base = pointToSegmentDist(u, v, 0.30, 0.74, 0.70, 0.74) <= 0.025;

    // Translucent liquid fill inside bottom trapezoid
    const liquidTop = 0.57;
    const inLiquidY = v >= liquidTop && v <= 0.725;
    const slopeHalfW = 0.07 + ((v - 0.42) / 0.30) * 0.14;
    const inLiquid = inLiquidY && Math.abs(u - 0.5) <= slopeHalfW;

    if (inLiquid) {
      r = r * 0.38 + 185 * 0.62;
      g = g * 0.38 + 225 * 0.62;
      b = b * 0.38 + 204 * 0.62;
    }

    if (neck || bodyLeft || bodyRight || base) {
      r = 247;
      g = 246;
      b = 241;
    }

    // Smooth tile border anti-aliasing
    const alpha = tileDist > -0.006 ? Math.round(((-tileDist) / 0.006) * 255) : 255;
    return [Math.round(r), Math.round(g), Math.round(b), Math.max(0, Math.min(255, alpha))];
  };

  // 2x2 supersampling per pixel for crisp edges
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (const oy of [0.25, 0.75]) {
        for (const ox of [0.25, 0.75]) {
          const [r, g, b, a] = sampleColor((x + ox) / size, (y + oy) / size);
          sr += r * a;
          sg += g * a;
          sb += b * a;
          sa += a;
        }
      }
      const idx = (y * size + x) * 4;
      if (sa > 0) {
        data[idx] = Math.round(sr / sa);
        data[idx + 1] = Math.round(sg / sa);
        data[idx + 2] = Math.round(sb / sa);
        data[idx + 3] = Math.round(sa / 4);
      }
    }
  }

  return { width: size, height: size, data };
}

function downsampleRgba(src, targetSize) {
  const out = new Uint8ClampedArray(targetSize * targetSize * 4);
  const scale = src.width / targetSize;
  for (let y = 0; y < targetSize; y += 1) {
    const sy0 = Math.floor(y * scale);
    const sy1 = Math.max(sy0 + 1, Math.min(src.height, Math.floor((y + 1) * scale)));
    for (let x = 0; x < targetSize; x += 1) {
      const sx0 = Math.floor(x * scale);
      const sx1 = Math.max(sx0 + 1, Math.min(src.width, Math.floor((x + 1) * scale)));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        for (let sx = sx0; sx < sx1; sx += 1) {
          const si = (sy * src.width + sx) * 4;
          r += src.data[si];
          g += src.data[si + 1];
          b += src.data[si + 2];
          a += src.data[si + 3];
          count += 1;
        }
      }
      const di = (y * targetSize + x) * 4;
      out[di] = Math.round(r / count);
      out[di + 1] = Math.round(g / count);
      out[di + 2] = Math.round(b / count);
      out[di + 3] = Math.round(a / count);
    }
  }
  return { width: targetSize, height: targetSize, data: out };
}

export async function generateAllAppIcons(outRoot = rootDir) {
  const master = drawMasterIcon(512);
  const png512 = encodeRgbaToPng(master, 144, 144);
  const png256 = encodeRgbaToPng(downsampleRgba(master, 256), 144, 144);
  const png128 = encodeRgbaToPng(downsampleRgba(master, 128), 72, 72);
  const png32 = encodeRgbaToPng(downsampleRgba(master, 32), 72, 72);

  const outputs = [
    [path.join(outRoot, 'assets/icon-512.png'), png512],
    [path.join(outRoot, 'apps/desktop/src-tauri/icons/32x32.png'), png32],
    [path.join(outRoot, 'apps/desktop/src-tauri/icons/128x128.png'), png128],
    [path.join(outRoot, 'apps/desktop/src-tauri/icons/128x128@2x.png'), png256],
    [path.join(outRoot, 'apps/desktop/src-tauri/icons/icon.png'), png512],
    [path.join(outRoot, 'apps/mobile/resources/icon.png'), png512]
  ];

  for (const [target, buf] of outputs) {
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, buf);
  }
  return outputs.map(([target]) => target);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  generateAllAppIcons()
    .then((files) => {
      console.log(`Generated ${files.length} app icon PNG files.`);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
