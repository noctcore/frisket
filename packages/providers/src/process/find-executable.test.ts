import { describe, expect, it } from 'vitest';

import { findExecutable } from './find-executable.ts';

describe('findExecutable and relative PATH entries', () => {
  const planted = (path: string) => path === 'git' || path === 'bin/git' || path === '/usr/bin/git';

  it('finds a tool in a relative entry by default', () => {
    expect(findExecutable('git', { env: { PATH: '.' }, platform: 'linux', isFile: planted })).toBe(
      'git',
    );
  });

  it('skips relative entries on request, and still finds the absolute one', () => {
    const options = { platform: 'linux', isFile: planted, skipRelative: true } as const;
    expect(findExecutable('git', { ...options, env: { PATH: '.:bin' } })).toBeNull();
    expect(findExecutable('git', { ...options, env: { PATH: '.:bin:/usr/bin' } })).toBe(
      '/usr/bin/git',
    );
  });
});
