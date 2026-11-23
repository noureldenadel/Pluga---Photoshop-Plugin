import { sha256 } from './crypto.js';
import type { ChunkPayload } from './types.js';

export const DEFAULT_CHUNK_SIZE = 512 * 1024; // 512 KB

export interface ChunkOptions {
  chunkSize?: number;
  resourceType: ChunkPayload['resourceType'];
  resourceIndex?: number;
}

export async function chunkPayload(
  data: string,
  options: ChunkOptions
): Promise<ChunkPayload[]> {
  const chunkSize = options.chunkSize || DEFAULT_CHUNK_SIZE;
  const fullChecksum = await sha256(data);
  const totalLength = data.length;
  const totalChunks = Math.max(1, Math.ceil(totalLength / chunkSize));

  const chunks: ChunkPayload[] = [];

  for (let i = 0; i < totalChunks; i++) {
    const start = i * chunkSize;
    const end = Math.min(start + chunkSize, totalLength);
    const chunkData = data.substring(start, end);
    const chunkChecksum = await sha256(chunkData);

    chunks.push({
      resourceType: options.resourceType,
      resourceIndex: options.resourceIndex,
      chunkIndex: i,
      totalChunks,
      chunkData,
      chunkChecksum,
      fullChecksum,
    });
  }

  return chunks;
}

export class ChunkReassembler {
  private receivedChunks: Map<number, string> = new Map();
  private expectedTotalChunks = 0;
  private expectedFullChecksum = '';
  public readonly resourceType: ChunkPayload['resourceType'];
  public readonly resourceIndex?: number;

  constructor(resourceType: ChunkPayload['resourceType'], resourceIndex?: number) {
    this.resourceType = resourceType;
    this.resourceIndex = resourceIndex;
  }

  public async addChunk(chunk: ChunkPayload): Promise<{
    valid: boolean;
    complete: boolean;
    missingChunks: number[];
    error?: string;
  }> {
    const computedChunkChecksum = await sha256(chunk.chunkData);
    if (computedChunkChecksum !== chunk.chunkChecksum) {
      return {
        valid: false,
        complete: false,
        missingChunks: this.getMissingChunkIndices(),
        error: `Chunk ${chunk.chunkIndex} checksum mismatch. Expected ${chunk.chunkChecksum}, got ${computedChunkChecksum}`,
      };
    }

    this.expectedTotalChunks = chunk.totalChunks;
    this.expectedFullChecksum = chunk.fullChecksum;
    this.receivedChunks.set(chunk.chunkIndex, chunk.chunkData);

    const complete = this.receivedChunks.size === this.expectedTotalChunks;
    const missing = this.getMissingChunkIndices();

    return {
      valid: true,
      complete,
      missingChunks: missing,
    };
  }

  public isComplete(): boolean {
    return (
      this.expectedTotalChunks > 0 &&
      this.receivedChunks.size === this.expectedTotalChunks
    );
  }

  public getMissingChunkIndices(): number[] {
    if (this.expectedTotalChunks === 0) return [];
    const missing: number[] = [];
    for (let i = 0; i < this.expectedTotalChunks; i++) {
      if (!this.receivedChunks.has(i)) {
        missing.push(i);
      }
    }
    return missing;
  }

  public getProgress(): number {
    if (this.expectedTotalChunks === 0) return 0;
    return Math.round((this.receivedChunks.size / this.expectedTotalChunks) * 100);
  }

  public async assemble(): Promise<{ data: string; valid: boolean; error?: string }> {
    if (!this.isComplete()) {
      return {
        data: '',
        valid: false,
        error: `Cannot assemble: missing chunks ${this.getMissingChunkIndices().join(', ')}`,
      };
    }

    const parts: string[] = new Array(this.expectedTotalChunks);
    for (let i = 0; i < this.expectedTotalChunks; i++) {
      parts[i] = this.receivedChunks.get(i) ?? '';
    }
    const fullData = parts.join('');

    const computedFullChecksum = await sha256(fullData);
    if (this.expectedFullChecksum && computedFullChecksum !== this.expectedFullChecksum) {
      return {
        data: fullData,
        valid: false,
        error: `Reassembled payload checksum mismatch. Expected ${this.expectedFullChecksum}, got ${computedFullChecksum}`,
      };
    }

    return {
      data: fullData,
      valid: true,
    };
  }

  public reset(): void {
    this.receivedChunks.clear();
    this.expectedTotalChunks = 0;
    this.expectedFullChecksum = '';
  }
}
