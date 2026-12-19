import { delimiter } from 'node:path';

import { describe, expect, it } from 'vitest';

import { findExecutable } from './find-executable.ts';

/** Paths as written on any system: the host's `join` may use backslashes. */
const slashed = (path: string) => path.replaceAll('\\', '/');

describe('findExecutable and relative PATH entries', () => {
  const planted = (path: string) => ['git', 'bin/git', '/usr/bin/git'].includes(slashed(path));

  it('finds a tool in a relative entry by default', () => {
    const found = findExecutable('git', { env: { PATH: '.' }, platform: 'linux', isFile: planted });
    expect(slashed(found ?? '')).toBe('git');
  });

  it('skips relative entries on request, and still finds the absolute one', () => {
    const options = { platform: 'linux', isFile: planted, skipRelative: true } as const;
    expect(
      findExecutable('git', { ...options, env: { PATH: ['.', 'bin'].join(delimiter) } }),
    ).toBeNull();
    const found = findExecutable('git', {
      ...options,
      env: { PATH: ['.', 'bin', '/usr/bin'].join(delimiter) },
    });
    expect(slashed(found ?? '')).toBe('/usr/bin/git');
  });
});
