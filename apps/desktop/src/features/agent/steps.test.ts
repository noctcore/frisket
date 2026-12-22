import { describe, expect, it } from 'vitest';

import type { ToolBlock } from '../../lib/session-state.ts';
import {
  groupBlocks,
  MAX_STEP_DETAIL,
  MAX_STEP_ERROR,
  stepError,
  stepHasDetails,
  stepInput,
  stepOutput,
  stepTarget,
  touchedFiles,
} from './steps.ts';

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

describe('stepError', () => {
  const failed = (content: string): ToolBlock => ({
    ...tool('f'),
    result: { isError: true, content },
  });

  it('strips bidi controls and cuts on a character boundary', () => {
    const emoji = '\u{1F600}'.repeat(MAX_STEP_ERROR + 5);
    expect([
      stepError(failed('a\u202Eb\u2066c\u0007d')),
      Array.from(stepError(failed(emoji)) ?? '').length,
      (stepError(failed(emoji)) ?? '').includes('\uFFFD'),
    ]).toEqual(['abcd', MAX_STEP_ERROR + Array.from('\n[more not shown]').length, false]);
  });

  it('gives the error text of a failed step, trimmed and cut to 2048 characters, and nothing else', () => {
    const long = 'x'.repeat(MAX_STEP_ERROR + 500);
    expect([
      stepError(failed('  Unknown skill: taste\n')),
      stepError(failed('   ')),
      stepError({ ...tool('ok'), result: { isError: false, content: 'fine' } }),
      stepError(tool('open')),
      stepError(failed(long))?.length,
    ]).toEqual([
      'Unknown skill: taste',
      null,
      null,
      null,
      MAX_STEP_ERROR + '\n[more not shown]'.length,
    ]);
  });
});

describe('stepInput and stepOutput', () => {
  const step = (toolName: string, input: unknown, result: ToolBlock['result']): ToolBlock => ({
    kind: 'tool',
    toolUseId: 'd1',
    toolName,
    input,
    result,
  });

  it('shows a shell command as itself and any other input as indented JSON', () => {
    expect([
      stepInput(step('Bash', { command: 'ls\u202E -la' }, null)),
      stepInput(step('Read', { file_path: 'a.txt' }, null)),
      stepInput(step('Read', {}, null)),
      stepInput(step('Read', 'odd', null)),
    ]).toEqual(['ls -la', '{\n  "file_path": "a.txt"\n}', '', '']);
  });

  it('gives back only what a finished step returned, cut to the detail limit', () => {
    const long = 'y'.repeat(MAX_STEP_DETAIL + 10);
    expect([
      stepOutput(step('Read', {}, null)),
      stepOutput(step('Read', {}, { isError: true, content: 'no' })),
      stepOutput(step('Read', {}, { isError: false, content: '  ' })),
      stepOutput(step('Read', {}, { isError: false, content: long }))?.endsWith('[more not shown]'),
    ]).toEqual([null, null, null, true]);
  });

  it('knows whether a step has details without reading them', () => {
    expect([
      stepHasDetails(step('Read', {}, null)),
      stepHasDetails(step('Read', 'odd', { isError: true, content: 'no' })),
      stepHasDetails(step('Bash', { command: ' ' }, null)),
      stepHasDetails(step('Bash', { command: 'ls' }, null)),
      stepHasDetails(step('Read', {}, { isError: false, content: 'ok' })),
      stepHasDetails(step('Read', {}, { isError: false, content: '\u202E\u200F \u0007\u2066' })),
      stepHasDetails(step('Bash', { command: '\u202E\u0000' }, null)),
    ]).toEqual([false, false, false, true, true, false, false]);
  });

  it('reads only the head of a very long result', () => {
    const huge = 'z'.repeat(20_000_000);
    const started = performance.now();
    const shown = stepOutput(step('Read', {}, { isError: false, content: huge }));
    expect([shown?.length, performance.now() - started < 200]).toEqual([
      MAX_STEP_DETAIL + '\n[more not shown]'.length,
      true,
    ]);
  });
});
