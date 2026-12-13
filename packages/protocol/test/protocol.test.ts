import { describe, it, expect } from 'vitest';
import {
  sha256,
  sha256Sync,
  encodeRgbaToPng,
  encodeRgbaToPngBase64,
  encodeRgba16ToPng,
  encodeRgba16ToPngBase64,
  normalizeToRgba8,
  normalizePhotoshop16ToRgba16,
  normalizePhotoshop16ToRgba8,
  convertFloat32ToRgba8,
  convertFloat32ToRgba16,
  detectImageExtension,
  isPlugaMessage,
  SUPPORTED_IMAGE_EXTENSIONS,
  base64ToBytes,
  bytesToBase64,
  chunkPayload,
  ChunkReassembler,
  calculateCropBounds,
  calculateUpscaleTiles,
  getTileSeamEdges,
  getAspectRatioString,
} from '../src/index.js';

describe('Upscale tiling', () => {
  it('auto mode keeps every tile 1120px by shifting the last tile back', () => {
    const { cols, rows, tiles } = calculateUpscaleTiles(3000, 2000, {
      gridMode: 'auto',
      cols: 1,
      rows: 1,
      overlap: 'normal',
    });
    expect(tiles).toHaveLength(cols * rows);
    for (const t of tiles) {
      expect(t.w).toBe(1120);
      expect(t.h).toBe(1120);
      expect(t.x + t.w).toBeLessThanOrEqual(3000);
      expect(t.y + t.h).toBeLessThanOrEqual(2000);
    }
    expect(Math.max(...tiles.map((t) => t.x + t.w))).toBe(3000);
    expect(Math.max(...tiles.map((t) => t.y + t.h))).toBe(2000);
  });

  it('auto mode uses one tile when the canvas is smaller than 1120px', () => {
    const { tiles } = calculateUpscaleTiles(800, 600, {
      gridMode: 'auto',
      cols: 1,
      rows: 1,
      overlap: 'normal',
    });
    expect(tiles).toEqual([{ index: 0, row: 0, col: 0, x: 0, y: 0, w: 800, h: 600 }]);
  });

  it('custom mode covers the canvas with overlapping interior edges only', () => {
    const { cols, rows, tiles } = calculateUpscaleTiles(2000, 1000, {
      gridMode: 'custom',
      cols: 2,
      rows: 1,
      overlap: 'wide',
    });
    expect([cols, rows]).toEqual([2, 1]);
    expect(tiles[0].x).toBe(0);
    expect(tiles[1].x + tiles[1].w).toBe(2000);
    expect(tiles[0].x + tiles[0].w).toBeGreaterThan(tiles[1].x);
  });

  it('ramps only toward earlier neighbours, unreturned neighbours and never on canvas borders', () => {
    const { tiles } = calculateUpscaleTiles(2000, 2000, {
      gridMode: 'custom',
      cols: 2,
      rows: 2,
      overlap: 'normal',
    });
    const all = new Set([0, 1, 2, 3]);
    expect(getTileSeamEdges(tiles, 0, all, 50)).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    expect(getTileSeamEdges(tiles, 3, all, 50)).toEqual({ left: 50, top: 50, right: 0, bottom: 0 });
    expect(getTileSeamEdges(tiles, 0, new Set([0]), 50)).toEqual({ left: 0, top: 0, right: 50, bottom: 50 });
  });
});

describe('Pluga Protocol Tests', () => {
  it('computes consistent SHA-256 hashes synchronously and asynchronously', async () => {
    const syncHash = sha256Sync('hello pluga');
    const asyncHash = await sha256('hello pluga');
    expect(syncHash).toHaveLength(64);
    expect(asyncHash).toBe(syncHash);
  });

  it('correctly chunks and reassembles payloads with verified SHA-256', async () => {
    const testData = 'A'.repeat(1024 * 64); // 64 KB
    const chunks = await chunkPayload(testData, {
      chunkSize: 16 * 1024,
      resourceType: 'input',
    });

    expect(chunks.length).toBe(4);

    const reassembler = new ChunkReassembler('input');
    for (const chunk of chunks) {
      const res = await reassembler.addChunk(chunk);
      expect(res.valid).toBe(true);
    }

    expect(reassembler.isComplete()).toBe(true);
    const assembled = await reassembler.assemble();
    expect(assembled.valid).toBe(true);
    expect(assembled.data).toBe(testData);
  });

  it('calculates crop bounds accurately and guards zero dimensions', () => {
    const selection = { x: 100, y: 100, w: 500, h: 500 };
    const doc = { width: 2000, height: 2000 };

    const result = calculateCropBounds(selection, doc, 'none', '1:1');
    expect(result.targetRatioName).toBe('1:1');
    expect(result.cropBox.w).toBe(result.cropBox.h);

    const restricted = calculateCropBounds(
      { x: 100, y: 100, w: 410, h: 500 },
      doc,
      'none',
      'auto',
      ['16:9', '4:5']
    );
    expect(restricted.targetRatioName).toBe('4:5');

    const wideCustom = calculateCropBounds(
      { x: 100, y: 100, w: 500, h: 400 },
      doc,
      'none',
      '5:4'
    );
    expect(wideCustom.targetRatioName).toBe('5:4');
    expect(wideCustom.cropBox.w).toBeGreaterThan(wideCustom.cropBox.h);

    const degenerate = calculateCropBounds({ x: 0, y: 0, w: 0, h: 0 }, { width: 0, height: 0 });
    expect(Number.isNaN(degenerate.cropBox.w)).toBe(false);
    expect(degenerate.cropBox.w).toBeGreaterThanOrEqual(1);
    expect(degenerate.cropBox.h).toBeGreaterThanOrEqual(1);
  });

  it('formats aspect ratio string properly with optional preferredRatio override', () => {
    expect(getAspectRatioString(1920, 1080)).toBe('16:9');
    expect(getAspectRatioString(1000, 1000)).toBe('1:1');
    expect(getAspectRatioString(1200, 1600)).toBe('3:4');
    expect(getAspectRatioString(1600, 400)).toBe('4:1');
    expect(getAspectRatioString(400, 1600)).toBe('1:4');
    expect(getAspectRatioString(2400, 300)).toBe('8:1');
    expect(getAspectRatioString(300, 2400)).toBe('1:8');
    expect(getAspectRatioString(1000, 1000, '16:9')).toBe('16:9');
    expect(getAspectRatioString(1920, 1080, 'auto')).toBe('16:9');
  });

  it('matches extreme banner and skyscraper aspect ratios in calculateCropBounds', () => {
    const doc = { width: 4000, height: 4000 };
    const wideBanner = calculateCropBounds({ x: 100, y: 100, w: 1600, h: 200 }, doc, 'none', 'auto');
    expect(wideBanner.targetRatioName).toBe('8:1');

    const skyscraper = calculateCropBounds({ x: 100, y: 100, w: 200, h: 1600 }, doc, 'none', 'auto');
    expect(skyscraper.targetRatioName).toBe('1:8');

    const panoramic = calculateCropBounds({ x: 100, y: 100, w: 1200, h: 300 }, doc, 'none', '4:1');
    expect(panoramic.targetRatioName).toBe('4:1');
    expect(panoramic.cropBox.w).toBe(1200);
    expect(panoramic.cropBox.h).toBe(300);

    const tallBanner = calculateCropBounds({ x: 100, y: 100, w: 300, h: 1200 }, doc, 'none', '1:4');
    expect(tallBanner.targetRatioName).toBe('1:4');
    expect(tallBanner.cropBox.w).toBe(300);
    expect(tallBanner.cropBox.h).toBe(1200);
  });

  it('encodes RGBA buffer to valid 8-bit and 16-bit PNGs with sRGB chunk', () => {
    const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
    const png = encodeRgbaToPng(2, 2, rgba);
    expect(png[0]).toBe(0x89);
    expect(png[1]).toBe(0x50);
    expect(png[2]).toBe(0x4e);
    expect(png[3]).toBe(0x47);
    // IHDR bit depth at offset 8 (sig) + 8 (len+type) + 8 (w+h) = 24
    expect(png[24]).toBe(8);
    // sRGB chunk type starts immediately after IHDR (8 + 25 = 33; type at 37..40)
    expect(String.fromCharCode(png[37], png[38], png[39], png[40])).toBe('sRGB');

    const dataUrl = encodeRgbaToPngBase64(rgba, 2, 2);
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const decoded = base64ToBytes(dataUrl);
    expect(Array.from(decoded)).toEqual(Array.from(png));
    expect(bytesToBase64(decoded)).toBe(dataUrl.slice('data:image/png;base64,'.length));

    const rgba16 = new Uint16Array([0x1234, 0x5678, 0x9abc, 0xffff]);
    const png16 = encodeRgba16ToPng(1, 1, rgba16);
    expect(png16[24]).toBe(16);
    expect(String.fromCharCode(png16[37], png16[38], png16[39], png16[40])).toBe('sRGB');
    const dataUrl16 = encodeRgba16ToPngBase64(rgba16, 1, 1);
    expect(dataUrl16.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('normalizes 3-channel RGB, Photoshop 16-bit half-range, and 32-bit HDR float buffers', () => {
    const rgb8 = new Uint8Array([10, 20, 30, 40, 50, 60]);
    expect(Array.from(normalizeToRgba8(rgb8, 2, 1, 3))).toEqual([10, 20, 30, 255, 40, 50, 60, 255]);

    const ps16Rgb = new Uint16Array([0, 16384, 32768]);
    const rgba16 = normalizePhotoshop16ToRgba16(ps16Rgb, 1, 1, 3, true);
    expect(Array.from(rgba16)).toEqual([0, 32768, 65535, 65535]);

    // Auto-detects full-range 0..65535 vs Photoshop half-range 0..32768
    const fullRange16 = new Uint16Array([0, 32768, 65535, 65535]);
    expect(Array.from(normalizePhotoshop16ToRgba16(fullRange16, 1, 1, 4))).toEqual([
      0, 32768, 65535, 65535,
    ]);
    expect(Array.from(normalizePhotoshop16ToRgba8(ps16Rgb, 1, 1, 3))).toEqual([0, 128, 255, 255]);
    expect(Array.from(normalizePhotoshop16ToRgba8(fullRange16, 1, 1, 4))).toEqual([
      0, 128, 255, 255,
    ]);
    // 1-channel and 2-channel 16-bit buffers
    expect(Array.from(normalizePhotoshop16ToRgba8(new Uint16Array([16384]), 1, 1, 1, true))).toEqual([
      128, 128, 128, 255,
    ]);
    expect(
      Array.from(normalizePhotoshop16ToRgba8(new Uint16Array([32768, 16384]), 1, 1, 2, true))
    ).toEqual([255, 255, 255, 128]);

    // 32-bit linear: 0.18 mid-gray, 1.0 SDR white, 4.0 HDR super-white
    const f32 = new Float32Array([0.18, 0.18, 0.18, 1.0, 1.0, 1.0, 1.0, 1.0, 4.0, 3.0, 2.0, 0.5]);
    const std8 = convertFloat32ToRgba8(f32, 3, 1, 4, 'standard');
    expect(std8[0]).toBeGreaterThanOrEqual(116);
    expect(std8[0]).toBeLessThanOrEqual(119);
    expect(std8[4]).toBe(255);
    expect(std8[8]).toBe(255);
    expect(std8[11]).toBe(128);

    const tm8 = convertFloat32ToRgba8(f32, 3, 1, 4, 'tonemap');
    // Mid-gray (0.18 <= 0.8 knee) matches standard 1:1
    expect(tm8[0]).toBe(std8[0]);
    // 1.0 SDR white rolls off softly below 255, while 4.0 HDR stays brighter than 1.0 and preserves warm R > G > B ratio
    expect(tm8[4]).toBeLessThan(255);
    expect(tm8[4]).toBeGreaterThan(235);
    expect(tm8[8]).toBeGreaterThan(tm8[4]);
    expect(tm8[8]).toBeGreaterThan(tm8[9]);
    expect(tm8[9]).toBeGreaterThan(tm8[10]);

    const tm16 = convertFloat32ToRgba16(f32, 3, 1, 4, 'tonemap');
    expect(tm16[8]).toBeGreaterThan(tm16[4]);
    expect(tm16[11]).toBe(32768);
  });

  it('detects image extensions from magic bytes including TIFF, OpenEXR, and AVIF', () => {
    expect(detectImageExtension(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(detectImageExtension(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe('png');
    expect(detectImageExtension(new Uint8Array([0x49, 0x49, 0x2a, 0x00]))).toBe('tif');
    expect(detectImageExtension(new Uint8Array([0x4d, 0x4d, 0x00, 0x2a]))).toBe('tif');
    expect(detectImageExtension(new Uint8Array([0x76, 0x2f, 0x31, 0x01]))).toBe('exr');
    expect(
      detectImageExtension(
        new Uint8Array([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66])
      )
    ).toBe('avif');
    expect(
      detectImageExtension(
        new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])
      )
    ).toBe('webp');
  });

  it('validates PlugaMessage payloads and exports supported image extensions', () => {
    expect(isPlugaMessage({ type: 'PING', id: '1', timestamp: 1, sender: 'panel' })).toBe(true);
    expect(isPlugaMessage({ type: 'PAIRING_OFFER' })).toBe(false);
    expect(isPlugaMessage(null)).toBe(false);
    expect(isPlugaMessage('PING')).toBe(false);
    expect(SUPPORTED_IMAGE_EXTENSIONS).toContain('.exr');
    expect(SUPPORTED_IMAGE_EXTENSIONS).toContain('.tif');
  });
});
