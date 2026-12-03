import { open } from 'node:fs/promises';

/** What a bounded read found: the text, or that the file is over the cap. */
export type BoundedRead = { readonly text: string } | { readonly tooLarge: true };

/**
 * Read up to `maxBytes + 1` bytes and report a file over the cap without reading the rest, so
 * the limit holds even if the file grows between a size check and the read.
 */
export async function readBounded(path: string, maxBytes: number): Promise<BoundedRead> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(maxBytes + 1);
    let filled = 0;
    while (filled < buffer.length) {
      const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    if (filled > maxBytes) return { tooLarge: true };
    return { text: buffer.subarray(0, filled).toString('utf8') };
  } finally {
    await handle.close();
  }
}
