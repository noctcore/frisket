import type { Readable, Writable } from 'node:stream';

import { LineBuffer } from './line-buffer.ts';
import type { Sidecar } from './sidecar.ts';

/**
 * Writes lines in order and honours backpressure: when the pipe is full, later lines queue until
 * the stream drains, instead of piling up inside the stream.
 */
export function createLineWriter(stream: Writable): (line: string) => void {
  const queue: string[] = [];
  let waiting = false;
  const flush = (): void => {
    while (queue.length > 0 && !waiting) {
      const next = queue.shift() ?? '';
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
    queue.push(line);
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
