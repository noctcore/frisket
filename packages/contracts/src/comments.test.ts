import { describe, expect, it } from 'vitest';

import { CommentTextSchema } from './comments.ts';
import { CommentRequestSchema } from './selection-request.ts';

const TAG = String.fromCodePoint(0xe0041);

describe('CommentTextSchema', () => {
  it('keeps line breaks and tabs and refuses hidden characters', () => {
    expect(CommentTextSchema.safeParse('a\nb\r\nc\td').success).toBe(true);
    for (const hidden of [TAG, '\u200b', '\u202e', '\u0000', '\u00a0']) {
      expect(CommentTextSchema.safeParse(`text${hidden}`).success).toBe(false);
    }
  });

  it('is refused in a session.send comment request too', () => {
    const request = (text: string) =>
      CommentRequestSchema.safeParse({
        comment: text,
        selection: {
          stamp: 'src/App.tsx:1:1',
          index: 0,
          tag: 'a',
          component: null,
          text: '',
          crop: null,
        },
      });
    // The selection shape is checked elsewhere; a hidden character fails on the comment itself.
    const issues = request(`x${TAG}`);
    expect(issues.success).toBe(false);
    expect(JSON.stringify(issues.error?.issues)).toContain('"comment"');
  });
});
