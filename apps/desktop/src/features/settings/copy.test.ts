import { describe, expect, it } from 'vitest';

import { PATH_ISSUE_COPY, pathIssueCopy } from './copy.ts';

describe('pathIssueCopy', () => {
  it('names the Windows reasons a file is refused, not an executable bit', () => {
    const text = pathIssueCopy('not-executable', 'windows');
    expect(text).toContain('.exe, .cmd, .bat or .com');
    expect(text).toContain('percent sign');
    expect(text).not.toContain('executable');
  });

  it('keeps the executable wording on macOS and Linux', () => {
    expect(pathIssueCopy('not-executable', 'macos')).toBe(PATH_ISSUE_COPY['not-executable']);
    expect(pathIssueCopy('not-executable', 'linux')).toContain('Make it executable');
  });

  it('says the same everywhere for the other reasons', () => {
    expect(pathIssueCopy('not-found', 'windows')).toBe(PATH_ISSUE_COPY['not-found']);
  });
});
