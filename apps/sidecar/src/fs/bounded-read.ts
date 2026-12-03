import { open } from 'node:fs/promises';

/** What a bounded read found: the text, or that the file is over the cap. */
export type BoundedRead = { readonly text: string } | { readonly tooLarge: true };

/**
 * Read a file as UTF-8, stopping as soon as more than `maxBytes` have been read, so the cap holds
 * even if the file grows between the size check and the read. The first buffer is sized from
 * `stat` (a manifest is about 1 KB), and grows only for a file that grew while being read.
 */
export async function readBounded(path: string, maxBytes: number): Promise<BoundedRead> {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    let buffer = Buffer.allocUnsafe(Math.min(size, maxBytes) + 1);
    let filled = 0;
    for (;;) {
      if (filled === buffer.length) {
        if (filled > maxBytes) return { tooLarge: true };
        const grown = Buffer.allocUnsafe(Math.min(buffer.length * 2, maxBytes + 1));
        buffer.copy(grown, 0, 0, filled);
        buffer = grown;
      }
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
