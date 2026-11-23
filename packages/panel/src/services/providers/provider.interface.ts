import type {
  Job,
  JobError,
  JobProgressStage,
  JobResultVariant,
  ConnectionState,
} from '@pluga/protocol';

export interface ProviderProgressCallback {
  (stage: JobProgressStage, progressPercent: number, message?: string): void;
}

export interface ProviderResultCallback {
  (results: JobResultVariant[]): void;
}

export interface ProviderErrorCallback {
  (error: JobError): void;
}

export interface ProviderStatusCallback {
  (state: ConnectionState, pairingCode?: string, details?: string): void;
}

export interface IPlugaProvider {
  name: string;
  connect(): Promise<void>;
  disconnect(): void;
  onStatusChange(cb: ProviderStatusCallback): void;
  onExternalResult?(cb: (jobId: string, variants: JobResultVariant[]) => void): void;
  submitJob(
    job: Job,
    inputBase64: string,
    onProgress: ProviderProgressCallback,
    onResult: ProviderResultCallback,
    onError: ProviderErrorCallback
  ): Promise<void>;
  cancelJob(jobId: string): void;
}
