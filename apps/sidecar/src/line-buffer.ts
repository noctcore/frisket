/**
 * The longest inbound line accepted. Real requests are tiny; the cap only stops a runaway writer
 * from growing the buffer without bound.
 */
export const MAX_LINE_CHARS = 4 * 1024 * 1024;

/**
 * Splits a byte stream into complete lines. A line split across chunks still arrives whole, a
 * multibyte character split across chunks is decoded correctly, and a line over the cap is
 * dropped and reported once, after which reading resumes at the next newline.
 */
export class LineBuffer {
  private readonly decoder = new TextDecoder();
  private readonly maxChars: number;
  private buffer = '';
  private skipping = false;

  constructor(maxChars: number = MAX_LINE_CHARS) {
    this.maxChars = maxChars;
  }

  push(chunk: Uint8Array | string): { lines: string[]; dropped: number } {
    this.buffer += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true });
    const lines: string[] = [];
    let dropped = 0;
    let newline = this.buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).replace(/\r$/, '');
      this.buffer = this.buffer.slice(newline + 1);
      if (this.skipping) {
        this.skipping = false;
      } else if (line.trim().length > 0) {
        lines.push(line);
      }
      newline = this.buffer.indexOf('\n');
    }
    if (!this.skipping && this.buffer.length > this.maxChars) {
      this.buffer = '';
      this.skipping = true;
      dropped = 1;
    } else if (this.skipping) {
      this.buffer = '';
    }
    return { lines, dropped };
  }
}
