import type { ElementComment } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { arrangeComments, pinsOf } from './Comments.hooks.ts';
import {
  COMMENT_NO_CROP,
  commentSelection,
  commentsCommand,
  commentsRequest,
  commentWhere,
} from './comment-request.ts';
import { pinKey } from '../selection/pin-rects.ts';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const comment = (
  id: string,
  stamp: string,
  patch: Partial<ElementComment> = {},
): ElementComment => ({
  id,
  element: { stamp, index: 0, device: 'tablet', tag: 'button', component: null, text: 'Menu' },
  text: `Comment ${id}`,
  createdAt: '2026-12-19T10:00:00.000Z',
  sentAt: null,
  resolvedAt: null,
  ...patch,
});

const ONE = comment('comment-1', 'src/sections/Header.tsx:18:9');
const TWO = comment('comment-2', 'src/sections/Hero.tsx:42:7');

describe('comments as a request', () => {
  it('builds one request with every comment, its words and its element, without crops', () => {
    const one = commentSelection(ONE);
    const two = commentSelection(TWO);
    if (one === null || two === null) throw new Error('fixture');
    const request = commentsRequest([
      {
        comment: ONE,
        selection: one,
        outcome: {
          kind: 'captured',
          message: {
            frisket: 1,
            type: 'captured',
            id: 'capture-1',
            stamp: ONE.element.stamp,
            index: 0,
            element: {
              text: 'Menu',
              textCut: false,
              html: '<button>Menu</button>',
              htmlCut: false,
              styles: [],
            },
            crop: {
              png: `data:image/png;base64,${PNG}`,
              width: 1,
              height: 1,
              thumbnail: `data:image/png;base64,${PNG}`,
            },
            cropFailure: null,
          },
        },
      },
      { comment: TWO, selection: two, outcome: { kind: 'none', note: 'No shown proof had it.' } },
    ]);
    expect(request.images).toEqual([]);
    expect(request.comments.map((item) => item.comment)).toEqual([
      'Comment comment-1',
      'Comment comment-2',
    ]);
    expect(request.comments[0]?.selection).toMatchObject({
      file: 'app/src/sections/Header.tsx',
      line: 18,
      column: 9,
      html: '<button>Menu</button>',
      crop: null,
      cropNote: COMMENT_NO_CROP,
    });
    expect(request.comments[1]?.selection).toMatchObject({
      crop: null,
      cropNote: 'No shown proof had it.',
    });
    expect(commentsCommand(2)).toBe('Make the changes these 2 comments ask for.');
    expect(commentWhere(ONE)).toBe('app/src/sections/Header.tsx:18');
  });

  it('numbers open comments, keeps resolved and orphaned ones listed, and pins each element once', () => {
    const resolved = comment('comment-3', 'src/A.tsx:1:1', {
      resolvedAt: '2026-12-19T11:00:00.000Z',
    });
    const twin = comment('comment-4', ONE.element.stamp);
    const rects = new Map([['tablet', new Map([[pinKey(ONE.element.stamp, 0), null]])]]);
    const { open, resolved: done } = arrangeComments([ONE, resolved, TWO, twin], rects);
    expect(open.map((shown) => [shown.number, shown.place])).toEqual([
      [1, 'orphaned'],
      [2, 'unknown'],
      [3, 'orphaned'],
    ]);
    expect(done.map((shown) => shown.comment.id)).toEqual(['comment-3']);
    expect(pinsOf([ONE, resolved, TWO, twin])).toEqual([
      { stamp: ONE.element.stamp, index: 0 },
      { stamp: TWO.element.stamp, index: 0 },
    ]);
  });
});
