import { describe, expect, it } from 'vitest';

import { safeNext } from './boot-gate.ts';

describe('safeNext', () => {
  it('keeps an in-app path', () => {
    expect(safeNext('/projects/p1/design?panel=layers')).toBe('/projects/p1/design?panel=layers');
  });

  it('drops the start route and anything that is not a string', () => {
    expect(safeNext('/')).toBeUndefined();
    expect(safeNext(undefined)).toBeUndefined();
    expect(safeNext(['/home'])).toBeUndefined();
  });

  it.each(['//evil.com', '/\\evil.com', 'https://evil.com', 'evil.com', ''])(
    'refuses %j, which leaves the app',
    (next) => {
      expect(safeNext(next)).toBeUndefined();
    },
  );

  // URL parsers drop tab and newline characters, so `/\t/evil.com` would become `//evil.com`.
  it.each(['/\t/evil.com', '/\n/evil.com', '/\r/evil.com', '\t//evil.com', '/\r\n\\evil.com'])(
    'refuses %j, which a URL parser reads as another host',
    (next) => {
      expect(safeNext(next)).toBeUndefined();
    },
  );

  it('returns the path as a URL parser reads it, without tabs or newlines', () => {
    expect(safeNext('/ho\tme')).toBe('/home');
  });
});
