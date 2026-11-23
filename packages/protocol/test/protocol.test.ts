import { describe, it, expect } from 'vitest';
import {
  sha256,
  sha256Sync,
  encodeRgbaToPng,
  encodeRgbaToPngBase64,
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
    expect(getAspectRatioString(1000, 1000, '16:9')).toBe('16:9');
    expect(getAspectRatioString(1920, 1080, 'auto')).toBe('16:9');
  });

  it('encodes RGBA buffer to valid PNG signature and round-trips Base64 helpers', () => {
    const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
    const png = encodeRgbaToPng(2, 2, rgba);
    expect(png[0]).toBe(0x89);
    expect(png[1]).toBe(0x50);
    expect(png[2]).toBe(0x4e);
    expect(png[3]).toBe(0x47);

    const dataUrl = encodeRgbaToPngBase64(rgba, 2, 2);
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const decoded = base64ToBytes(dataUrl);
    expect(Array.from(decoded)).toEqual(Array.from(png));
    expect(bytesToBase64(decoded)).toBe(dataUrl.slice('data:image/png;base64,'.length));
  });
});
