import { describe, expect, it } from 'vitest';

import type { ToolBlock } from '../../lib/session-state.ts';
import { groupBlocks, stepTarget, touchedFiles } from './steps.ts';

const tool = (toolUseId: string): ToolBlock => ({
  kind: 'tool',
  toolUseId,
  toolName: 'Read',
  input: {},
  result: null,
});

describe('stepTarget', () => {
  it('names the file relative to the project folder', () => {
    expect(stepTarget({ file_path: '/p/site/src/Hero.tsx' }, '/p/site')).toBe('src/Hero.tsx');
    expect(stepTarget({ file_path: '/elsewhere/a.ts' }, '/p/site/')).toBe('/elsewhere/a.ts');
  });

  it('falls back to a command or pattern, first line only, shortened', () => {
    expect(stepTarget({ command: 'pnpm test\nmore' }, null)).toBe('pnpm test');
    expect(stepTarget({ pattern: 'x'.repeat(80) }, null)).toHaveLength(64);
    expect(stepTarget({ other: 1 }, null)).toBe('');
    expect(stepTarget(null, null)).toBe('');
  });
});

describe('groupBlocks', () => {
  it('groups consecutive tool calls and marks the last text', () => {
    const parts = groupBlocks([
      { kind: 'text', text: 'a' },
      tool('1'),
      tool('2'),
      { kind: 'text', text: 'b' },
      tool('3'),
    ]);
    expect(
      parts.map((part) =>
        part.kind === 'text'
          ? [part.text, part.last]
          : part.kind === 'steps'
            ? part.steps.length
            : 0,
      ),
    ).toEqual([['a', false], 2, ['b', true], 1]);
  });
});

describe('touchedFiles', () => {
  it('lists each file once with its latest operation', () => {
    expect(
      touchedFiles([
        { path: 'a', operation: 'create' },
        { path: 'b', operation: 'modify' },
        { path: 'a', operation: 'modify' },
      ]),
    ).toEqual([
      { path: 'b', operation: 'modify' },
      { path: 'a', operation: 'modify' },
    ]);
  });
});
