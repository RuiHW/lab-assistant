/**
 * Pure Web-standard BGZF (Blocked GNU Zip Format) & gzip decompressor.
 * Zero Node-only dependencies; runs identically in Chrome, Tauri WebView,
 * Capacitor WebView, strict CSP sandboxes, and Node 22.
 */

export function isGzipBytes(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  return bytes.length >= 3 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08;
}

export async function decompressGzipBlock(blockInput) {
  const bytes = blockInput instanceof Uint8Array ? blockInput : new Uint8Array(blockInput || 0);
  if (bytes.length === 0) return new Uint8Array(0);
  if (typeof DecompressionStream !== 'function') {
    throw new Error('当前环境缺少原生 DecompressionStream("gzip")，无法本地解压测序文件');
  }

  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  const chunks = [];
  let totalLen = 0;

  const readPromise = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        totalLen += value.byteLength;
      }
    }
  })();

  await writer.write(bytes);
  await writer.close();
  await readPromise;

  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0];

  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function readBgzfBlockSize(bytes, view, offset) {
  if (offset + 12 > bytes.length) {
    throw new Error(`BGZF 块头在偏移 ${offset} 处截断`);
  }
  if (bytes[offset] !== 0x1f || bytes[offset + 1] !== 0x8b || bytes[offset + 2] !== 0x08) {
    throw new Error(`偏移 ${offset} 处非合法 gzip/BGZF 魔数`);
  }
  const flg = bytes[offset + 3];
  if ((flg & 0x04) === 0) {
    return null; // Plain single-member gzip (no FEXTRA)
  }
  const xlen = view.getUint16(offset + 10, true);
  const extraStart = offset + 12;
  const extraEnd = extraStart + xlen;
  if (extraEnd > bytes.length) {
    throw new Error(`BGZF FEXTRA 长度越界 (offset=${offset}, xlen=${xlen})`);
  }

  let pos = extraStart;
  while (pos + 4 <= extraEnd) {
    const si1 = bytes[pos];
    const si2 = bytes[pos + 1];
    const slen = view.getUint16(pos + 2, true);
    if (si1 === 66 && si2 === 67 && slen === 2) {
      if (pos + 6 > extraEnd) {
        throw new Error(`BGZF BC 子段在偏移 ${pos} 处截断`);
      }
      return view.getUint16(pos + 4, true); // BSIZE
    }
    pos += 4 + slen;
  }
  return null;
}

/**
 * Decompress concatenated BGZF members (or plain gzip if no BC subfield)
 * into a single contiguous Uint8Array.
 */
export async function decompressBgzf(input) {
  const bytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(input || 0);

  if (bytes.length === 0) return new Uint8Array(0);
  if (!isGzipBytes(bytes)) {
    throw new Error('文件不是有效的 BGZF / GZIP 压缩格式');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const blocks = [];
  let offset = 0;

  while (offset < bytes.length) {
    const bsize = readBgzfBlockSize(bytes, view, offset);
    if (bsize === null) {
      if (offset === 0) {
        return decompressGzipBlock(bytes);
      }
      throw new Error(`BGZF 块在偏移 ${offset} 处缺少 BC 子段`);
    }
    const blockEnd = offset + bsize + 1;
    if (blockEnd > bytes.length || bsize < 19) {
      throw new Error(`BGZF BSIZE=${bsize} 超出文件末尾 (offset=${offset}, len=${bytes.length})`);
    }
    blocks.push(bytes.subarray(offset, blockEnd));
    offset = blockEnd;
  }

  // Decompress BGZF blocks in small parallel waves to keep memory bounded
  const decompressedParts = [];
  let totalUncompressed = 0;
  const BATCH_SIZE = 8;
  for (let i = 0; i < blocks.length; i += BATCH_SIZE) {
    const slice = blocks.slice(i, i + BATCH_SIZE);
    const decoded = await Promise.all(slice.map((b) => decompressGzipBlock(b)));
    for (const part of decoded) {
      if (part.byteLength > 0) {
        decompressedParts.push(part);
        totalUncompressed += part.byteLength;
      }
    }
  }

  const merged = new Uint8Array(totalUncompressed);
  let writePos = 0;
  for (const part of decompressedParts) {
    merged.set(part, writePos);
    writePos += part.byteLength;
  }
  return merged;
}
