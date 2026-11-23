import type {
  AspectRatioType,
  BoundingBox,
  ContextPreset,
  CropResult,
  DocumentDimensions,
} from './types.js';

export const CONTEXT_PERCENTAGES: Record<ContextPreset, number> = {
  none: 0,
  tight: 0.15,
  normal: 0.3,
  wide: 0.5,
};

export const MIN_PADDING_PX = 64;
export const MAX_INPUT_DIMENSION = 2048; // 2K cap

export const RATIO_VALUES: Record<Exclude<AspectRatioType, 'auto'>, number> = {
  '16:9': 16 / 9,
  '4:3': 4 / 3,
  '1:1': 1 / 1,
  '3:4': 3 / 4,
  '9:16': 9 / 16,
  '21:9': 21 / 9,
  '3:2': 3 / 2,
  '2:3': 2 / 3,
  '4:5': 4 / 5,
  '5:4': 5 / 4,
};

export const STANDARD_RATIOS: Exclude<AspectRatioType, 'auto'>[] = [
  '1:1',
  '16:9',
  '4:3',
  '3:4',
  '9:16',
  '21:9',
  '3:2',
  '2:3',
  '4:5',
  '5:4',
];

export function findClosestRatio(
  width: number,
  height: number,
  allowedRatios?: Exclude<AspectRatioType, 'auto'>[]
): {
  ratioName: Exclude<AspectRatioType, 'auto'>;
  ratioValue: number;
} {
  const currentRatio = width / height;
  let closestName: Exclude<AspectRatioType, 'auto'> = allowedRatios ? allowedRatios[0] : '1:1';
  let minDiff = Infinity;

  const entries = allowedRatios
    ? Object.entries(RATIO_VALUES).filter(([name]) => allowedRatios.includes(name as Exclude<AspectRatioType, 'auto'>))
    : Object.entries(RATIO_VALUES);

  for (const [name, val] of entries) {
    const diff = Math.abs(currentRatio - val);
    if (diff < minDiff) {
      minDiff = diff;
      closestName = name as Exclude<AspectRatioType, 'auto'>;
    }
  }

  return {
    ratioName: closestName,
    ratioValue: RATIO_VALUES[closestName],
  };
}

export function calculateCropBounds(
  selection: BoundingBox,
  doc: DocumentDimensions,
  context: ContextPreset = 'none',
  ratio: AspectRatioType = 'auto',
  allowedRatios?: Exclude<AspectRatioType, 'auto'>[]
): CropResult {
  const safeSelW = Math.max(1, selection.w);
  const safeSelH = Math.max(1, selection.h);
  const safeDocW = Math.max(1, doc.width);
  const safeDocH = Math.max(1, doc.height);

  const longestSide = Math.max(safeSelW, safeSelH);
  const paddingPercent = CONTEXT_PERCENTAGES[context] ?? CONTEXT_PERCENTAGES.none;
  const padding = paddingPercent === 0 ? 0 : Math.max(MIN_PADDING_PX, Math.round(longestSide * paddingPercent));

  const paddedW = safeSelW + padding * 2;
  const paddedH = safeSelH + padding * 2;

  let targetRatioName: Exclude<AspectRatioType, 'auto'>;
  let targetRatio: number;

  if (ratio === 'auto') {
    const closest = findClosestRatio(paddedW, paddedH, allowedRatios);
    targetRatioName = closest.ratioName;
    targetRatio = closest.ratioValue;
  } else {
    targetRatioName = ratio;
    targetRatio = RATIO_VALUES[ratio];
  }

  let finalW = paddedW;
  let finalH = paddedH;
  const currentAspect = paddedW / paddedH;

  if (currentAspect < targetRatio) {
    finalW = Math.round(paddedH * targetRatio);
  } else {
    finalH = Math.round(paddedW / targetRatio);
  }

  const selectionCenterX = selection.x + safeSelW / 2;
  const selectionCenterY = selection.y + safeSelH / 2;

  if (finalW > safeDocW) {
    const scale = safeDocW / finalW;
    finalW = safeDocW;
    finalH = Math.max(1, Math.round(finalH * scale));
  }
  if (finalH > safeDocH) {
    const scale = safeDocH / finalH;
    finalH = safeDocH;
    finalW = Math.max(1, Math.round(finalW * scale));
  }

  let cropX = Math.round(selectionCenterX - finalW / 2);
  let cropY = Math.round(selectionCenterY - finalH / 2);

  if (cropX < 0) cropX = 0;
  if (cropY < 0) cropY = 0;
  if (cropX + finalW > safeDocW) cropX = Math.max(0, safeDocW - finalW);
  if (cropY + finalH > safeDocH) cropY = Math.max(0, safeDocH - finalH);

  let scaleFactor = 1.0;
  let renderW = finalW;
  let renderH = finalH;

  const maxDim = Math.max(finalW, finalH);
  if (maxDim > MAX_INPUT_DIMENSION) {
    scaleFactor = MAX_INPUT_DIMENSION / maxDim;
    renderW = Math.max(1, Math.round(finalW * scaleFactor));
    renderH = Math.max(1, Math.round(finalH * scaleFactor));
  }

  return {
    cropBox: {
      x: cropX,
      y: cropY,
      w: finalW,
      h: finalH,
    },
    targetRatio,
    targetRatioName,
    scaleFactor,
    finalWidth: renderW,
    finalHeight: renderH,
  };
}

export function getAspectRatioString(width: number, height: number, preferredRatio?: string): string {
  if (preferredRatio && preferredRatio !== 'auto') return preferredRatio;
  if (!width || !height || width <= 0 || height <= 0) return '1:1';
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const divisor = gcd(Math.round(width), Math.round(height));
  const w = Math.round(width) / divisor;
  const h = Math.round(height) / divisor;

  const knownStandard: Record<string, string> = {
    '16/9': '16:9',
    '9/16': '9:16',
    '4/3': '4:3',
    '3/4': '3:4',
    '1/1': '1:1',
    '21/9': '21:9',
    '3/2': '3:2',
    '2/3': '2:3',
    '4/5': '4:5',
    '5/4': '5:4',
  };

  const key = `${w}/${h}`;
  if (knownStandard[key]) return knownStandard[key];

  const ratio = width / height;
  const standardRatios: [number, string][] = [
    [16 / 9, '16:9'],
    [9 / 16, '9:16'],
    [4 / 3, '4:3'],
    [3 / 4, '3:4'],
    [1, '1:1'],
    [21 / 9, '21:9'],
    [3 / 2, '3:2'],
    [2 / 3, '2:3'],
    [4 / 5, '4:5'],
    [5 / 4, '5:4'],
  ];

  for (const [val, label] of standardRatios) {
    if (Math.abs(ratio - val) < 0.02) {
      return label;
    }
  }

  return `${w}:${h}`;
}

export function generateLayerName(variantIndex: number): string {
  return `Pluga Inpaint ${variantIndex + 1}`;
}

