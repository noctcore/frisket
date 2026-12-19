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
import { revealText } from './reveal.ts';

const block = (over: Partial<PermissionBlock> = {}): PermissionBlock => ({
  kind: 'permission',
  requestId: 'p1',
  toolName: 'Write',
  inputSummary: '{}',
  projectPath: '/work/site',
  preview: { kind: 'file-write', path: '/work/site/about.html', after: 'x', truncated: false },
  inputSummaryFullLength: null,
  grantScope: 'project-files',
  canAllowSession: true,
  live: true,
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

  it('finds a Windows path inside its project folder, either separator, any case', () => {
    expect(inProject('C:\\Users\\ada\\site\\pages\\a.html', 'C:\\Users\\ada\\site')).toBe(
      'pages/a.html',
    );
    expect(inProject('c:/users/ada/site/a.html', 'C:\\Users\\ada\\site\\')).toBe('a.html');
    expect(inProject('D:\\other\\a.html', 'C:\\Users\\ada\\site')).toBe('D:\\other\\a.html');
    // On a case-sensitive system a different case is a different folder.
    expect(inProject('/Work/site/a', '/work/site')).toBe('/Work/site/a');
  });

  it('shows hidden characters in what the transcript names', () => {
    expect(
      requestTarget(
        block({
          toolName: 'Bash',
          preview: { kind: 'command', command: `echo\u202Ex${' '.repeat(12)}y`, truncated: false },
        }),
      ),
    ).toBe('Bash echo⟨U+202E⟩x⟨12 spaces⟩y');
    expect(revealText('a\u001b[2Kb\tc\nd')).toBe('a⟨U+001B⟩[2Kb\tc\nd');
    expect(revealText(`x${'\t'.repeat(9)}y`)).toBe('x⟨9 tabs⟩y');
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
    expect(permissionAnnouncement(block(), false, 1)).not.toContain('waiting');
    expect(permissionAnnouncement(block(), false, 3)).toContain('3 requests waiting.');
    expect(permissionAnnouncement(block({ status: 'deny' }), false, 1)).toBe(
      'Denied: write about.html. 1 request waiting.',
    );
  });
});
