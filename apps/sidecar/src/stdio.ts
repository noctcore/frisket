import type { Readable, Writable } from 'node:stream';

import { LineBuffer } from './line-buffer.ts';
import type { Sidecar } from './sidecar.ts';

export interface LineWriterOptions {
  /** Characters that may wait for a stalled reader before new lines are dropped. Default 64M. */
  readonly maxQueuedChars?: number;
  /** Called with the size of each dropped line. */
  readonly onDrop?: (chars: number) => void;
}

const DEFAULT_MAX_QUEUED_CHARS = 64 * 1024 * 1024;

/**
 * Writes lines in order and honours backpressure: when the pipe is full, later lines queue until
 * the stream drains, instead of piling up inside the stream. The queue is bounded: if the reader
 * stops reading, lines beyond `maxQueuedChars` are dropped and reported rather than held until
 * the process runs out of memory.
 */
export function createLineWriter(
  stream: Writable,
  options: LineWriterOptions = {},
): (line: string) => void {
  const maxQueuedChars = options.maxQueuedChars ?? DEFAULT_MAX_QUEUED_CHARS;
  const queue: string[] = [];
  let queuedChars = 0;
  let waiting = false;
  const flush = (): void => {
    while (queue.length > 0 && !waiting) {
      const next = queue.shift() ?? '';
      queuedChars -= next.length;
      if (!stream.write(next)) {
        waiting = true;
        stream.once('drain', () => {
          waiting = false;
          flush();
        });
      }
    }
  };
  return (line) => {
    if (queuedChars + line.length > maxQueuedChars) {
      options.onDrop?.(line.length);
      return;
    }
    queue.push(line);
    queuedChars += line.length;
    flush();
  };
}

/**
 * Feed stdin to the sidecar until it closes and every request read so far has been answered.
 * Shutting down is the caller's job (see `installShutdown`), so it can be bounded.
 */
export async function pumpStdin(
  stdin: Readable,
  sidecar: Sidecar,
  log: (message: string) => void,
): Promise<void> {
  const buffer = new LineBuffer();
  const inFlight = new Set<Promise<void>>();
  for await (const chunk of stdin) {
    const { lines, dropped } = buffer.push(chunk as Uint8Array | string);
    if (dropped > 0) log('sidecar: dropped an oversized input line');
    for (const line of lines) {
      const task = sidecar.handleLine(line).finally(() => inFlight.delete(task));
      inFlight.add(task);
    }
  }
  await Promise.allSettled(inFlight);
}
