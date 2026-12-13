/**
 * Pure TypeScript PNG encoder (8-bit & 16-bit RGBA with sRGB chunk),
 * pixel normalization/HDR transfer helpers, magic-byte detection, and Base64 codecs.
 * Conforms to PNG (ISO/IEC 15948:2004) and DEFLATE (RFC 1951) specifications.
 * Zero external dependencies. Works in browser, Node, and Adobe UXP.
 */

import type { HdrExportMode } from './types.js';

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
const SRGB_INTENT_PERCEPTUAL = new Uint8Array([0]);
const HDR_TONEMAP_KNEE = 0.8;
const HDR_TONEMAP_HEADROOM = 1 - HDR_TONEMAP_KNEE;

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

function packZlibStored(filtered: Uint8Array): Uint8Array {
  const filteredLength = filtered.length;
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

  return zlibData.subarray(0, zIdx);
}

function assembleRgbaPng(
  width: number,
  height: number,
  bitDepth: 8 | 16,
  filtered: Uint8Array
): Uint8Array {
  const actualZlib = packZlibStored(filtered);

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = bitDepth;
  ihdr[9] = 6; // Color type: RGBA (6)
  ihdr[10] = 0; // Compression: Deflate
  ihdr[11] = 0; // Filter: Adaptive
  ihdr[12] = 0; // Interlace: None

  // Signature (8) + IHDR (25) + sRGB (13) + IDAT (12 + zlib) + IEND (12)
  const totalLength = 8 + (12 + 13) + (12 + 1) + (12 + actualZlib.length) + 12;
  const png = new Uint8Array(totalLength);

  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);

  let offset = 8;
  offset = writeChunk(png, offset, 'IHDR', ihdr);
  offset = writeChunk(png, offset, 'sRGB', SRGB_INTENT_PERCEPTUAL);
  offset = writeChunk(png, offset, 'IDAT', actualZlib);
  writeChunk(png, offset, 'IEND', new Uint8Array(0));

  return png;
}

export function encodeRgbaToPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const bytesPerPixel = 4;
  const rowBytes = width * bytesPerPixel;
  const filtered = new Uint8Array(height * (1 + rowBytes));

  for (let y = 0; y < height; y++) {
    filtered[y * (1 + rowBytes)] = 0; // Filter: None
    filtered.set(
      rgba.subarray(y * rowBytes, (y + 1) * rowBytes),
      y * (1 + rowBytes) + 1
    );
  }

  return assembleRgbaPng(width, height, 8, filtered);
}

/**
 * Encodes 16-bit RGBA samples (`0..65535` per channel) to a standard 16-bit PNG
 * with big-endian network byte order and an `sRGB` chunk.
 */
export function encodeRgba16ToPng(width: number, height: number, rgba16: Uint16Array): Uint8Array {
  const samplesPerRow = width * 4;
  const rowBytes = samplesPerRow * 2;
  const filtered = new Uint8Array(height * (1 + rowBytes));

  for (let y = 0; y < height; y++) {
    let dst = y * (1 + rowBytes);
    filtered[dst++] = 0; // Filter: None
    const srcStart = y * samplesPerRow;
    const srcEnd = srcStart + samplesPerRow;
    for (let i = srcStart; i < srcEnd; i++) {
      const sample = rgba16[i];
      filtered[dst++] = (sample >>> 8) & 0xff;
      filtered[dst++] = sample & 0xff;
    }
  }

  return assembleRgbaPng(width, height, 16, filtered);
}

export function normalizeToRgba8(
  raw: Uint8Array,
  width: number,
  height: number,
  components: number
): Uint8Array {
  const pixelCount = width * height;
  const expected = pixelCount * 4;
  if (components === 4 && raw.length >= expected) {
    return raw.length === expected ? raw : raw.subarray(0, expected);
  }

  const out = new Uint8Array(expected);
  if (components === 3) {
    for (let i = 0, s = 0, d = 0; i < pixelCount; i++, s += 3, d += 4) {
      out[d] = raw[s];
      out[d + 1] = raw[s + 1];
      out[d + 2] = raw[s + 2];
      out[d + 3] = 255;
    }
    return out;
  }
  if (components === 2) {
    for (let i = 0, s = 0, d = 0; i < pixelCount; i++, s += 2, d += 4) {
      const g = raw[s];
      out[d] = g;
      out[d + 1] = g;
      out[d + 2] = g;
      out[d + 3] = raw[s + 1];
    }
    return out;
  }
  if (components === 1) {
    for (let i = 0, d = 0; i < pixelCount; i++, d += 4) {
      const g = raw[i];
      out[d] = g;
      out[d + 1] = g;
      out[d + 2] = g;
      out[d + 3] = 255;
    }
    return out;
  }
  return out;
}

function detectPhotoshopHalfRange16(raw: Uint16Array): boolean {
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] > 32768) return false;
  }
  return true;
}

function scalePs16(v: number, photoshopHalfRange: boolean): number {
  if (!photoshopHalfRange) return v > 65535 ? 65535 : v;
  const scaled = Math.round((v * 65535) / 32768);
  return scaled > 65535 ? 65535 : scaled;
}

function scalePs16To8(v: number, photoshopHalfRange: boolean): number {
  const denom = photoshopHalfRange ? 32768 : 65535;
  const scaled = Math.round((v * 255) / denom);
  return scaled > 255 ? 255 : scaled;
}

function mapPs16Components(
  raw: Uint16Array,
  out: Uint16Array | Uint8Array,
  pixelCount: number,
  components: number,
  opaqueAlpha: number,
  scaleFn: (v: number) => number
): void {
  if (components === 4) {
    for (let i = 0, idx = 0; i < pixelCount; i++, idx += 4) {
      out[idx] = scaleFn(raw[idx]);
      out[idx + 1] = scaleFn(raw[idx + 1]);
      out[idx + 2] = scaleFn(raw[idx + 2]);
      out[idx + 3] = scaleFn(raw[idx + 3]);
    }
  } else if (components === 3) {
    for (let i = 0, s = 0, d = 0; i < pixelCount; i++, s += 3, d += 4) {
      out[d] = scaleFn(raw[s]);
      out[d + 1] = scaleFn(raw[s + 1]);
      out[d + 2] = scaleFn(raw[s + 2]);
      out[d + 3] = opaqueAlpha;
    }
  } else if (components === 2) {
    for (let i = 0, s = 0, d = 0; i < pixelCount; i++, s += 2, d += 4) {
      const g = scaleFn(raw[s]);
      out[d] = g;
      out[d + 1] = g;
      out[d + 2] = g;
      out[d + 3] = scaleFn(raw[s + 1]);
    }
  } else if (components === 1) {
    for (let i = 0, d = 0; i < pixelCount; i++, d += 4) {
      const g = scaleFn(raw[i]);
      out[d] = g;
      out[d + 1] = g;
      out[d + 2] = g;
      out[d + 3] = opaqueAlpha;
    }
  }
}

/**
 * Normalizes a 16-bit Photoshop buffer (1–4 components, auto-detecting `0..32768`
 * vs `0..65535` range unless specified) into a standard full-range `0..65535` RGBA `Uint16Array`.
 */
export function normalizePhotoshop16ToRgba16(
  raw: Uint16Array,
  width: number,
  height: number,
  components: number,
  photoshopHalfRange?: boolean
): Uint16Array {
  const halfRange = photoshopHalfRange ?? detectPhotoshopHalfRange16(raw);
  const pixelCount = width * height;
  const out = new Uint16Array(pixelCount * 4);
  mapPs16Components(raw, out, pixelCount, components, 65535, (v) => scalePs16(v, halfRange));
  return out;
}

/**
 * Downsamples a 16-bit Photoshop buffer (1–4 components, auto-detecting `0..32768`
 * vs `0..65535` range unless specified) into standard 8-bit `0..255` RGBA.
 */
export function normalizePhotoshop16ToRgba8(
  raw: Uint16Array,
  width: number,
  height: number,
  components: number,
  photoshopHalfRange?: boolean
): Uint8Array {
  const halfRange = photoshopHalfRange ?? detectPhotoshopHalfRange16(raw);
  const pixelCount = width * height;
  const out = new Uint8Array(pixelCount * 4);
  mapPs16Components(raw, out, pixelCount, components, 255, (v) => scalePs16To8(v, halfRange));
  return out;
}

export function linearToSrgbNormalized(linear: number): number {
  const c = linear <= 0 ? 0 : linear >= 1 ? 1 : linear;
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

function mapHdrLinearRgb(
  rIn: number,
  gIn: number,
  bIn: number,
  mode: HdrExportMode
): [number, number, number] {
  let r = rIn > 0 ? rIn : 0;
  let g = gIn > 0 ? gIn : 0;
  let b = bIn > 0 ? bIn : 0;

  if (mode === 'tonemap') {
    const peak = Math.max(r, g, b);
    if (peak > HDR_TONEMAP_KNEE) {
      const t = peak - HDR_TONEMAP_KNEE;
      const mappedPeak =
        HDR_TONEMAP_KNEE + (HDR_TONEMAP_HEADROOM * t) / (HDR_TONEMAP_HEADROOM + t);
      const scale = mappedPeak / peak;
      r *= scale;
      g *= scale;
      b *= scale;
    }
  }

  return [linearToSrgbNormalized(r), linearToSrgbNormalized(g), linearToSrgbNormalized(b)];
}

/**
 * Converts 32-bit linear float pixels (1–4 components) into 8-bit sRGB RGBA.
 * `standard` clamps `0..1` linear to match Photoshop's 0-exposure preview;
 * `tonemap` applies a hue-preserving C1 highlight shoulder above `0.8` linear.
 */
export function convertFloat32ToRgba8(
  raw: Float32Array,
  width: number,
  height: number,
  components: number,
  mode: HdrExportMode = 'standard'
): Uint8Array {
  const pixelCount = width * height;
  const out = new Uint8Array(pixelCount * 4);

  for (let i = 0, s = 0, d = 0; i < pixelCount; i++, s += components, d += 4) {
    const rIn = raw[s];
    const gIn = components >= 3 ? raw[s + 1] : rIn;
    const bIn = components >= 3 ? raw[s + 2] : rIn;
    const aIn = components === 4 ? raw[s + 3] : components === 2 ? raw[s + 1] : 1;

    const [sr, sg, sb] = mapHdrLinearRgb(rIn, gIn, bIn, mode);
    out[d] = Math.round(sr * 255);
    out[d + 1] = Math.round(sg * 255);
    out[d + 2] = Math.round(sb * 255);
    out[d + 3] = Math.round((aIn <= 0 ? 0 : aIn >= 1 ? 1 : aIn) * 255);
  }

  return out;
}

/**
 * Converts 32-bit linear float pixels (1–4 components) into 16-bit sRGB RGBA (`0..65535`).
 */
export function convertFloat32ToRgba16(
  raw: Float32Array,
  width: number,
  height: number,
  components: number,
  mode: HdrExportMode = 'standard'
): Uint16Array {
  const pixelCount = width * height;
  const out = new Uint16Array(pixelCount * 4);

  for (let i = 0, s = 0, d = 0; i < pixelCount; i++, s += components, d += 4) {
    const rIn = raw[s];
    const gIn = components >= 3 ? raw[s + 1] : rIn;
    const bIn = components >= 3 ? raw[s + 2] : rIn;
    const aIn = components === 4 ? raw[s + 3] : components === 2 ? raw[s + 1] : 1;

    const [sr, sg, sb] = mapHdrLinearRgb(rIn, gIn, bIn, mode);
    out[d] = Math.round(sr * 65535);
    out[d + 1] = Math.round(sg * 65535);
    out[d + 2] = Math.round(sb * 65535);
    out[d + 3] = Math.round((aIn <= 0 ? 0 : aIn >= 1 ? 1 : aIn) * 65535);
  }

  return out;
}

/**
 * Detects file extension from image magic bytes for safe Photoshop `placeEvent` temp writes.
 */
export function detectImageExtension(bytes: Uint8Array): string {
  if (bytes.byteLength >= 4) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'jpg';
    }
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return 'png';
    }
    if (
      bytes.byteLength >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'webp';
    }
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
      return 'gif';
    }
    if (
      (bytes[0] === 0x49 && bytes[1] === 0x49 && (bytes[2] === 0x2a || bytes[2] === 0x2b) && bytes[3] === 0x00) ||
      (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && (bytes[3] === 0x2a || bytes[3] === 0x2b))
    ) {
      return 'tif';
    }
    if (bytes[0] === 0x76 && bytes[1] === 0x2f && bytes[2] === 0x31 && bytes[3] === 0x01) {
      return 'exr';
    }
    if (
      bytes.byteLength >= 12 &&
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    ) {
      const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
      if (brand === 'avif' || brand === 'avis') {
        return 'avif';
      }
    }
  }
  return 'png';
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

export function encodeRgba16ToPngBase64(rgba16: Uint16Array, width: number, height: number): string {
  const png = encodeRgba16ToPng(width, height, rgba16);
  return ensurePngDataUrl(bytesToBase64(png));
}
