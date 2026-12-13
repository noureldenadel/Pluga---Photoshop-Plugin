export type JobMode = 'inpaint' | 'upscale';

export type UpscaleOutput = 'new' | 'current';

export interface UpscaleTile {
  index: number;
  row: number;
  col: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface UpscaleJobData {
  docWidth: number;
  docHeight: number;
  cols: number;
  rows: number;
  output: UpscaleOutput;
  feather: number;
  tiles: UpscaleTile[];
}

export type PlatformType = 'manual';

export type ExportAlphaMode = 'alpha' | 'white_matte';

export type HdrExportMode = 'standard' | 'tonemap';

export type DocumentBitDepth = 8 | 16 | 32;

export type AspectRatioType =
  | 'auto'
  | '16:9'
  | '4:3'
  | '1:1'
  | '3:4'
  | '9:16'
  | '21:9'
  | '3:2'
  | '2:3'
  | '4:5'
  | '5:4'
  | '4:1'
  | '1:4'
  | '8:1'
  | '1:8';

export type StandardRatio = Exclude<AspectRatioType, 'auto'>;

export type SourceType = 'visible' | 'activeLayer' | 'selectedLayers';

export type ContextPreset = 'none' | 'tight' | 'normal' | 'wide';

export type JobStatus =
  | 'queued'
  | 'running'
  | 'done'
  | 'error'
  | 'applied'
  | 'discarded';

export type ConnectionState =
  | 'bridge_offline'
  | 'waiting_browser'
  | 'connected';

export interface BoundingBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DocumentDimensions {
  width: number;
  height: number;
}

export interface CropResult {
  cropBox: BoundingBox;
  targetRatio: number;
  targetRatioName: Exclude<AspectRatioType, 'auto'>;
  scaleFactor: number;
  finalWidth: number;
  finalHeight: number;
}

export interface JobMaskSettings {
  feather: number;
  expand: number;
}

export interface JobResultVariant {
  mediaId: string;
  previewPath?: string;
  previewBase64?: string;
  fullPath?: string;
  fullBase64?: string;
  variantIndex?: number;
  tileIndex?: number;
  width?: number;
  height?: number;
}

export interface JobError {
  type:
  | 'SESSION_EXPIRED'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'NO_SELECTION'
  | 'EXPORT_FAILED'
  | 'UNKNOWN';
  message: string;
  details?: string;
}

export interface ReferenceLayer {
  id: string;
  layerId?: number;
  layerName: string;
  base64: string;
  thumbnailBase64?: string;
  order: number;
  ratio?: string;
}

export interface Job {
  id: string;
  mode: JobMode;
  ratio: AspectRatioType;
  variants?: number;
  source: SourceType;
  context: ContextPreset;
  references: (ReferenceLayer | string)[];
  mask: JobMaskSettings;
  docId: number;
  selectionBounds: BoundingBox;
  cropBounds?: BoundingBox;
  platform: 'manual';
  status: JobStatus;
  error?: JobError;
  results: JobResultVariant[];
  createdAt: number;
  completedAt?: number;
  inputChecksum?: string;
  upscale?: UpscaleJobData;
}

// ================= WebSocket Message Protocol ================= //

export type MessageType =
  | 'PANEL_HELLO'
  | 'EXTENSION_HELLO'
  | 'PAIRING_SUCCESS'
  | 'STATUS_UPDATE'
  | 'PING'
  | 'PONG'
  | 'JOB_SUBMIT'
  | 'JOB_CHUNK'
  | 'JOB_PROGRESS'
  | 'JOB_RESULT'
  | 'JOB_CANCEL'
  | 'JOB_ERROR';

export interface BaseMessage {
  id: string;
  type: MessageType;
  timestamp: number;
  sender: 'panel' | 'bridge' | 'extension';
}

export interface PanelHelloMessage extends BaseMessage {
  type: 'PANEL_HELLO';
  version: string;
  sessionId?: string;
}

export interface ExtensionHelloMessage extends BaseMessage {
  type: 'EXTENSION_HELLO';
  version: string;
  extensionId?: string;
}

export interface PairingSuccessMessage extends BaseMessage {
  type: 'PAIRING_SUCCESS';
  sessionToken: string;
}

export interface StatusUpdateMessage extends BaseMessage {
  type: 'STATUS_UPDATE';
  state: ConnectionState;
  details?: string;
  extensionConnected: boolean;
  panelConnected: boolean;
}

export interface PingMessage extends BaseMessage {
  type: 'PING';
}

export interface PongMessage extends BaseMessage {
  type: 'PONG';
}

export interface JobSubmitMessage extends BaseMessage {
  type: 'JOB_SUBMIT';
  jobId: string;
  job: Job;
  hasInputChunked: boolean;
  referenceCount: number;
}

export interface ChunkPayload {
  resourceType: 'input' | 'reference' | 'result_preview' | 'result_full';
  resourceIndex?: number;
  chunkIndex: number;
  totalChunks: number;
  chunkData: string;
  chunkChecksum: string;
  fullChecksum: string;
}

export interface JobChunkMessage extends BaseMessage {
  type: 'JOB_CHUNK';
  jobId: string;
  payload: ChunkPayload;
}

export type JobProgressStage = 'uploading' | 'generating' | 'downloading' | 'inserting' | 'done';

export interface JobProgressMessage extends BaseMessage {
  type: 'JOB_PROGRESS';
  jobId: string;
  stage: JobProgressStage;
  progressPercent: number;
  message?: string;
}

export interface JobResultMessage extends BaseMessage {
  type: 'JOB_RESULT';
  jobId: string;
  variants: Array<{
    mediaId: string;
    previewBase64?: string;
    previewChecksum?: string;
    tileIndex?: number;
    width?: number;
    height?: number;
  }>;
}

export interface JobCancelMessage extends BaseMessage {
  type: 'JOB_CANCEL';
  jobId: string;
}

export interface JobErrorMessage extends BaseMessage {
  type: 'JOB_ERROR';
  jobId: string;
  error: JobError;
}

export type PlugaMessage =
  | PanelHelloMessage
  | ExtensionHelloMessage
  | PairingSuccessMessage
  | StatusUpdateMessage
  | PingMessage
  | PongMessage
  | JobSubmitMessage
  | JobChunkMessage
  | JobProgressMessage
  | JobResultMessage
  | JobCancelMessage
  | JobErrorMessage;

const VALID_MESSAGE_TYPES = new Set<string>([
  'PANEL_HELLO',
  'EXTENSION_HELLO',
  'PAIRING_SUCCESS',
  'STATUS_UPDATE',
  'PING',
  'PONG',
  'JOB_SUBMIT',
  'JOB_CHUNK',
  'JOB_PROGRESS',
  'JOB_RESULT',
  'JOB_CANCEL',
  'JOB_ERROR',
]);

export function isPlugaMessage(value: unknown): value is PlugaMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>).type === 'string' &&
    VALID_MESSAGE_TYPES.has((value as Record<string, unknown>).type as string)
  );
}
