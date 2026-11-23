import type { Job } from '@pluga/protocol';

export interface ManualVariation {
  id: string;
  url?: string;
  base64?: string;
  thumbnail?: string;
  timestamp: number;
  tileIndex?: number;
  width?: number;
  height?: number;
}

export interface ManualReferenceItem {
  id: string;
  layerName: string;
  order: number;
  base64?: string;
  ratio?: string;
}

export interface ManualSession {
  jobId: string;
  job?: Job;
  mode: 'inpaint' | 'upscale';
  ratio?: string;
  inputBase64?: string;
  references?: ManualReferenceItem[];
  variations: ManualVariation[];
  armedTile?: number;
  startTime: number;
}

