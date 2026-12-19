import { describe, expect, it } from 'vitest';

import type { PermissionBlock } from '../../lib/session-state.ts';
import {
  clock,
  inProject,
  permissionAnnouncement,
  requestQuestion,
  requestTarget,
  spokenDuration,
} from './permission-copy.ts';

const block = (over: Partial<PermissionBlock> = {}): PermissionBlock => ({
  kind: 'permission',
  requestId: 'p1',
  toolName: 'Write',
  inputSummary: '{}',
  projectPath: '/work/site',
  preview: { kind: 'file-write', path: '/work/site/about.html', after: 'x', truncated: false },
  timeoutMs: 90_000,
  deadline: null,
  status: 'open',
  ...over,
});

describe('permission copy', () => {
  it('names the action and the file relative to the project', () => {
    expect(requestQuestion(block())).toBe('Write about.html?');
    expect(requestQuestion(block({ toolName: 'Edit' }))).toBe('Change about.html?');
    expect(requestQuestion(block({ toolName: 'Bash', preview: null }))).toBe('Run this command?');
    expect(requestQuestion(block({ toolName: 'WebFetch', preview: null }))).toBe('Use WebFetch?');
    expect(inProject('/elsewhere/a', '/work/site')).toBe('/elsewhere/a');
    expect(requestTarget(block())).toBe('Write about.html');
    expect(
      requestTarget(
        block({
          toolName: 'Bash',
          preview: { kind: 'command', command: 'pnpm i\npnpm build', truncated: false },
        }),
      ),
    ).toBe('Bash pnpm i');
    expect(requestTarget(block({ toolName: 'Glob', preview: null }))).toBe('Glob');
  });

  it('says durations and clocks plainly', () => {
    expect(spokenDuration(120_000)).toBe('2 minutes');
    expect(spokenDuration(60_000)).toBe('1 minute');
    expect(spokenDuration(90_000)).toBe('90 seconds');
    expect(clock(102)).toBe('1:42');
    expect(clock(5)).toBe('0:05');
  });

  it('announces the ask, one reminder, then the answer', () => {
    expect(permissionAnnouncement(block(), false)).toBe(
      'The agent asks to write about.html. It is denied if you do not answer within 90 seconds.',
    );
    expect(permissionAnnouncement(block(), true)).toBe(
      'The agent asks to write about.html. 30 seconds left to answer.',
    );
    expect(permissionAnnouncement(block({ status: 'timed-out' }), false)).toBe(
      'Denied, no answer in 90 seconds: write about.html.',
    );
  });
});
