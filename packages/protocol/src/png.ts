/**
 * Pure TypeScript PNG encoder and Base64 binary helpers for raw RGBA buffers.
 * Conforms to PNG (ISO/IEC 15948:2004) and DEFLATE (RFC 1951) specifications.
 * Zero external dependencies. Works in browser, Node, and Adobe UXP.
 */

function createCrcTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
}

const CRC_TABLE = createCrcTable();
const ADLER_MOD = 65521;
const ADLER_NMAX = 5552;
const BASE64_CHUNK_BYTES = 8192;

function crc32(buf: Uint8Array, offset: number, length: number): number {
  let c = 0xffffffff;
  const end = offset + length;
  for (let i = offset; i < end; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(buf: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  let i = 0;
  const len = buf.length;

  while (i < len) {
    const blockEnd = Math.min(i + ADLER_NMAX, len);
    while (i < blockEnd) {
      s1 += buf[i++];
      s2 += s1;
    }
    s1 %= ADLER_MOD;
    s2 %= ADLER_MOD;
  }

  return ((s2 << 16) | s1) >>> 0;
}

function writeChunk(out: Uint8Array, offset: number, type: string, data: Uint8Array): number {
  const len = data.length;
  out[offset++] = (len >>> 24) & 0xff;
  out[offset++] = (len >>> 16) & 0xff;
  out[offset++] = (len >>> 8) & 0xff;
  out[offset++] = len & 0xff;

  const typeStart = offset;
  for (let i = 0; i < 4; i++) {
    out[offset++] = type.charCodeAt(i);
  }

  out.set(data, offset);
  offset += len;

  const crc = crc32(out, typeStart, 4 + len);
  out[offset++] = (crc >>> 24) & 0xff;
  out[offset++] = (crc >>> 16) & 0xff;
  out[offset++] = (crc >>> 8) & 0xff;
  out[offset++] = crc & 0xff;

  return offset;
}

export function encodeRgbaToPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const bytesPerPixel = 4;
  const rowBytes = width * bytesPerPixel;
  const filteredLength = height * (1 + rowBytes);
  const filtered = new Uint8Array(filteredLength);

  for (let y = 0; y < height; y++) {
    filtered[y * (1 + rowBytes)] = 0; // Filter: None
    filtered.set(
      rgba.subarray(y * rowBytes, (y + 1) * rowBytes),
      y * (1 + rowBytes) + 1
    );
  }

  const maxBlockSize = 65535;
  const numBlocks = Math.ceil(filteredLength / maxBlockSize) || 1;
  const zlibOverhead = 2 + numBlocks * 5 + 4;
  const zlibData = new Uint8Array(filteredLength + zlibOverhead);

  let zIdx = 0;
  zlibData[zIdx++] = 0x78; // CMF: Deflate, 32K window
  zlibData[zIdx++] = 0x01; // FLG: FCHECK=1 (0x7801 % 31 === 0)

  let remaining = filteredLength;
  let srcOffset = 0;

  for (let b = 0; b < numBlocks; b++) {
    const isLast = b === numBlocks - 1;
    const blockSize = Math.min(remaining, maxBlockSize);

    zlibData[zIdx++] = isLast ? 0x01 : 0x00;
    zlibData[zIdx++] = blockSize & 0xff;
    zlibData[zIdx++] = (blockSize >>> 8) & 0xff;
    zlibData[zIdx++] = ~blockSize & 0xff;
    zlibData[zIdx++] = (~blockSize >>> 8) & 0xff;

    zlibData.set(filtered.subarray(srcOffset, srcOffset + blockSize), zIdx);
    zIdx += blockSize;
    srcOffset += blockSize;
    remaining -= blockSize;
  }

  const adler = adler32(filtered);
  zlibData[zIdx++] = (adler >>> 24) & 0xff;
  zlibData[zIdx++] = (adler >>> 16) & 0xff;
  zlibData[zIdx++] = (adler >>> 8) & 0xff;
  zlibData[zIdx++] = adler & 0xff;

  const actualZlib = zlibData.subarray(0, zIdx);

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // Bit depth: 8
  ihdr[9] = 6; // Color type: RGBA (6)
  ihdr[10] = 0; // Compression: Deflate
  ihdr[11] = 0; // Filter: Adaptive
  ihdr[12] = 0; // Interlace: None

  const totalLength = 8 + (12 + 13) + (12 + actualZlib.length) + 12;
  const png = new Uint8Array(totalLength);

  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);

  let offset = 8;
  offset = writeChunk(png, offset, 'IHDR', ihdr);
  offset = writeChunk(png, offset, 'IDAT', actualZlib);
  writeChunk(png, offset, 'IEND', new Uint8Array(0));

  return png;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += BASE64_CHUNK_BYTES) {
    const slice = bytes.subarray(i, Math.min(i + BASE64_CHUNK_BYTES, bytes.byteLength));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

export function base64ToBytes(base64OrDataUrl: string): Uint8Array {
  const clean = base64OrDataUrl
    .replace(/^data:image\/[\w+.-]+;base64,/, '')
    .replace(/\s+/g, '');
  const binaryStr = atob(clean);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}

export function ensurePngDataUrl(base64OrDataUrl: string): string {
  if (!base64OrDataUrl) return '';
  return base64OrDataUrl.startsWith('data:')
    ? base64OrDataUrl
    : `data:image/png;base64,${base64OrDataUrl}`;
}

export function rgbaToBase64Png(width: number, height: number, rgba: Uint8Array): string {
  const png = encodeRgbaToPng(width, height, rgba);
  return bytesToBase64(png);
}

export function encodeRgbaToPngBase64(rgba: Uint8Array, width: number, height: number): string {
  return ensurePngDataUrl(rgbaToBase64Png(width, height, rgba));
}
