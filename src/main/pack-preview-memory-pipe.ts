import {
  packPreviewProcessLimitsV1,
  type PackPreviewProcessPipeV1,
} from "../shared/pack-preview-process.js";

const queueByteLimit = packPreviewProcessLimitsV1.resourcesBytes + packPreviewProcessLimitsV1.frameBytes;
const queueFrameLimit = 2048;

class ByteQueue {
  private readonly items: Uint8Array[] = [];
  private bytes = 0;
  private ended = false;
  private failure: Error | undefined;
  private reader: {
    resolve(value: Uint8Array | null): void;
    reject(error: Error): void;
    signal: AbortSignal;
    abort(): void;
  } | undefined;

  write(value: Uint8Array): void {
    if (this.failure) throw this.failure;
    if (this.ended) throw new Error("The Pack preview pipe is closed.");
    if (!(value instanceof Uint8Array) || value.byteLength === 0 ||
        value.byteLength > packPreviewProcessLimitsV1.frameBytes) {
      throw new Error("The Pack preview pipe frame exceeds its limit.");
    }
    if (this.items.length >= queueFrameLimit || this.bytes + value.byteLength > queueByteLimit) {
      const error = new Error("The Pack preview pipe queue exceeds its limit.");
      this.end(error);
      throw error;
    }
    const bytes = new Uint8Array(value);
    if (this.reader) {
      this.reader.resolve(bytes);
      this.clearReader();
    } else {
      this.items.push(bytes);
      this.bytes += bytes.byteLength;
    }
  }

  read(signal: AbortSignal): Promise<Uint8Array | null> {
    if (signal.aborted) return Promise.reject(new Error("The Pack preview pipe read was cancelled."));
    if (this.failure) return Promise.reject(this.failure);
    const bytes = this.items.shift();
    if (bytes) {
      this.bytes -= bytes.byteLength;
      return Promise.resolve(bytes);
    }
    if (this.ended) return Promise.resolve(null);
    if (this.reader) return Promise.reject(new Error("The Pack preview pipe already has a pending read."));
    return new Promise((resolve, reject) => {
      const reader = {
        resolve,
        reject,
        signal,
        abort: () => {
          reader.reject(new Error("The Pack preview pipe read was cancelled."));
          this.clearReader();
        },
      };
      this.reader = reader;
      signal.addEventListener("abort", reader.abort, { once: true });
      if (signal.aborted) reader.abort();
    });
  }

  end(error?: Error): void {
    if (this.ended || this.failure) return;
    if (error) {
      this.failure = error;
      for (const item of this.items) item.fill(0);
      this.items.length = 0;
      this.bytes = 0;
      this.reader?.reject(error);
    } else {
      this.ended = true;
      for (const item of this.items) item.fill(0);
      this.items.length = 0;
      this.bytes = 0;
      this.reader?.resolve(null);
    }
    this.clearReader();
  }

  private clearReader(): void {
    if (!this.reader) return;
    this.reader.signal.removeEventListener("abort", this.reader.abort);
    this.reader = undefined;
  }
}

class MemoryPipe implements PackPreviewProcessPipeV1 {
  private closed = false;

  constructor(
    private readonly incoming: ByteQueue,
    private readonly outgoing: ByteQueue,
    private readonly closeBoth: () => void,
  ) {}

  read(signal: AbortSignal): Promise<Uint8Array | null> {
    return this.incoming.read(signal);
  }

  async write(bytes: Uint8Array, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw new Error("The Pack preview pipe write was cancelled.");
    if (this.closed) throw new Error("The Pack preview pipe is closed.");
    this.outgoing.write(bytes);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.closeBoth();
  }
}

export function createPackPreviewProcessPipePairV1(): [
  PackPreviewProcessPipeV1,
  PackPreviewProcessPipeV1,
] {
  const leftToRight = new ByteQueue();
  const rightToLeft = new ByteQueue();
  let closed = false;
  const closeBoth = () => {
    if (closed) return;
    closed = true;
    leftToRight.end();
    rightToLeft.end();
  };
  return [
    new MemoryPipe(rightToLeft, leftToRight, closeBoth),
    new MemoryPipe(leftToRight, rightToLeft, closeBoth),
  ];
}
