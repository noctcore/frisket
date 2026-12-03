import { describe, expect, it } from 'vitest';

import { hostTriple, sidecarFileName } from './compile.ts';

describe('compile naming', () => {
  it('reads the host triple from rustc -vV', () => {
    expect(hostTriple('rustc 1.94.1\nhost: aarch64-apple-darwin\nrelease: 1.94.1\n')).toBe(
      'aarch64-apple-darwin',
    );
  });

  it('names the binary the way Tauri externalBin expects', () => {
    expect(sidecarFileName('aarch64-apple-darwin')).toBe('frisket-sidecar-aarch64-apple-darwin');
    expect(sidecarFileName('x86_64-pc-windows-msvc')).toBe(
      'frisket-sidecar-x86_64-pc-windows-msvc.exe',
    );
  });
});
