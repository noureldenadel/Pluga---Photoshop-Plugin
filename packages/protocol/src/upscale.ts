import type { UpscaleOutput, UpscaleTile } from './types.js';

export const UPSCALE_AUTO_TILE_SIZE = 1120;
export const UPSCALE_MAX_GRID = 6;

export const UPSCALE_OVERLAP_RATIOS = {
  tight: 0.1,
  normal: 0.15,
  wide: 0.25,
} as const;

export type UpscaleOverlap = keyof typeof UPSCALE_OVERLAP_RATIOS;
export type UpscaleGridMode = 'auto' | 'custom';

export interface UpscaleSettings {
  gridMode: UpscaleGridMode;
  cols: number;
  rows: number;
  overlap: UpscaleOverlap;
  feather: number;
  output: UpscaleOutput;
}

export const DEFAULT_UPSCALE_SETTINGS: UpscaleSettings = {
  gridMode: 'auto',
  cols: 2,
  rows: 2,
  overlap: 'normal',
  feather: 64,
  output: 'new',
};

export interface UpscaleGrid {
  cols: number;
  rows: number;
  tiles: UpscaleTile[];
}

type Span = readonly [start: number, length: number];

/**
 * Fixed-size tiles stepping by (tile - overlap). The last tile is shifted back
 * so it stays full size, borrowing extra area from its neighbour.
 */
function autoSpans(total: number, overlap: number): Span[] {
  const tile = Math.min(UPSCALE_AUTO_TILE_SIZE, total);
  if (total <= tile) return [[0, total]];
  const stride = Math.max(1, tile - overlap);
  const count = Math.ceil((total - tile) / stride) + 1;
  return Array.from({ length: count }, (_, i) => [Math.min(i * stride, total - tile), tile] as const);
}

/** `count` equal cells, each padded by half the overlap on interior sides. */
function customSpans(total: number, count: number, ratio: number): Span[] {
  const base = total / count;
  const bleed = Math.round((base * ratio) / 2);
  return Array.from({ length: count }, (_, i) => {
    const start = Math.max(0, Math.round(i * base) - (i > 0 ? bleed : 0));
    const end = Math.min(total, Math.round((i + 1) * base) + (i < count - 1 ? bleed : 0));
    return [start, end - start] as const;
  });
}

export function calculateUpscaleTiles(
  docWidth: number,
  docHeight: number,
  settings: Pick<UpscaleSettings, 'gridMode' | 'cols' | 'rows' | 'overlap'>
): UpscaleGrid {
  const width = Math.max(1, Math.round(docWidth));
  const height = Math.max(1, Math.round(docHeight));
  const ratio = UPSCALE_OVERLAP_RATIOS[settings.overlap];

  let colSpans: Span[];
  let rowSpans: Span[];
  if (settings.gridMode === 'auto') {
    const overlap = Math.round(UPSCALE_AUTO_TILE_SIZE * ratio);
    colSpans = autoSpans(width, overlap);
    rowSpans = autoSpans(height, overlap);
  } else {
    const clampCount = (n: number, total: number): number =>
      Math.min(UPSCALE_MAX_GRID, total, Math.max(1, Math.floor(n)));
    colSpans = customSpans(width, clampCount(settings.cols, width), ratio);
    rowSpans = customSpans(height, clampCount(settings.rows, height), ratio);
  }

  const tiles: UpscaleTile[] = [];
  rowSpans.forEach(([y, h], row) => {
    colSpans.forEach(([x, w], col) => {
      tiles.push({ index: row * colSpans.length + col, row, col, x, y, w, h });
    });
  });
  return { cols: colSpans.length, rows: rowSpans.length, tiles };
}

export interface SeamEdges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Ramp width (px) for each tile edge; 0 means a hard edge.
 * Tiles are stacked in index order, so a returned later neighbour (right or
 * bottom) ramps over this tile and this tile stays solid underneath. Edges on
 * the document border never ramp. Edges facing a missing neighbour ramp so the
 * tile blends into whatever lies beneath.
 */
export function getTileSeamEdges(
  tiles: readonly UpscaleTile[],
  tileIndex: number,
  returned: ReadonlySet<number>,
  feather: number
): SeamEdges {
  const tile = tiles[tileIndex];
  const at = (row: number, col: number): UpscaleTile | undefined =>
    tiles.find((t) => t.row === row && t.col === col);

  const ramp = (neighbor: UpscaleTile | undefined, overlap: number, earlier: boolean): number => {
    if (!neighbor || overlap <= 0) return 0;
    if (!earlier && returned.has(neighbor.index)) return 0;
    return Math.max(0, Math.min(feather, overlap));
  };

  const left = at(tile.row, tile.col - 1);
  const top = at(tile.row - 1, tile.col);
  const right = at(tile.row, tile.col + 1);
  const bottom = at(tile.row + 1, tile.col);

  return {
    left: ramp(left, left ? left.x + left.w - tile.x : 0, true),
    top: ramp(top, top ? top.y + top.h - tile.y : 0, true),
    right: ramp(right, right ? tile.x + tile.w - right.x : 0, false),
    bottom: ramp(bottom, bottom ? tile.y + tile.h - bottom.y : 0, false),
  };
}

