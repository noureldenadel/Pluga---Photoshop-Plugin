import type { ManualSession, ManualVariation } from './session-types.js';

export function isUpscaleSession(session: ManualSession | null | undefined): boolean {
  return Boolean(session?.job?.upscale);
}

export function getTileCount(session: ManualSession): number {
  return session.job?.upscale?.tiles.length ?? 0;
}

export function getTileResult(session: ManualSession, tileIndex: number): ManualVariation | undefined {
  return session.variations.find((v) => v.tileIndex === tileIndex);
}

/**
 * Stores a returned image in the armed tile (or the first empty one), replacing any
 * earlier result for that tile, then arms the next empty tile.
 */
export function placeVariationInTile(session: ManualSession, variation: ManualVariation): void {
  const total = getTileCount(session);
  if (total === 0) return;

  const isEmpty = (i: number): boolean => !getTileResult(session, i);
  let target = session.armedTile ?? -1;
  if (target < 0 || target >= total) {
    target = Array.from({ length: total }, (_, i) => i).find(isEmpty) ?? 0;
  }

  session.variations = session.variations.filter((v) => v.tileIndex !== target);
  session.variations.push({ ...variation, tileIndex: target });

  for (let step = 1; step <= total; step++) {
    const next = (target + step) % total;
    if (isEmpty(next)) {
      session.armedTile = next;
      return;
    }
  }
  session.armedTile = target;
}

