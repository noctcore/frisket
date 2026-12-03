import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readBounded } from './bounded-read.ts';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'frisket-bounded-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('readBounded', () => {
  it.each([
    ['an empty file', '', 10, { text: '' }],
    ['a file under the cap', 'hello', 10, { text: 'hello' }],
    ['a file exactly at the cap', '0123456789', 10, { text: '0123456789' }],
    ['a file one byte over the cap', '0123456789a', 10, { tooLarge: true }],
    ['multi byte text', 'zażółć', 20, { text: 'zażółć' }],
  ])('reads %s', async (_label, text, max, expected) => {
    const path = join(dir, 'f.txt');
    await writeFile(path, text);
    expect(await readBounded(path, max)).toEqual(expected);
  });
});
