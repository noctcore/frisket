import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  type SelectionContextWire,
  type SidecarOutbound,
  SidecarOutboundSchema,
  TURN_IMAGES_MAX,
  type TurnImage,
} from '@frisket/contracts';
import { SELECTION_CONTEXT_LIMITS, type SelectionContext } from '@frisket/core';
import { ProviderRegistry, type TurnInput } from '@frisket/providers';
import { FakeProvider } from '@frisket/providers/testing';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';

import { stubProjects } from './projects/stub-projects.ts';
import { NO_IMAGES_NOTE, selectionTurn } from './selection-turn.ts';
import { memorySettings } from './settings/memory-settings.ts';
import { createSidecar } from './sidecar.ts';
import { createTranscriptStore } from './transcripts/transcript-store.ts';

/** A whole 1 x 1 PNG, as base64. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const IMAGE: TurnImage = { mediaType: 'image/png', data: PNG };

const SELECTION: SelectionContextWire = {
  stamp: 'src/sections/Hero.tsx:42:7',
  file: 'app/src/sections/Hero.tsx',
  line: 42,
  column: 7,
  tag: 'a',
  component: null,
  text: 'Open an account',
  html: '<a href="#next">Open an account</a>',
  styles: [{ name: 'font-weight', value: '500' }],
  crop: { image: 1, width: 1, height: 1, thumbnail: `data:image/png;base64,${PNG}` },
  cropNote: null,
  trimmed: [],
};

describe('the selection context type', () => {
  it('is the same shape on the wire as in core', () => {
    expectTypeOf<keyof SelectionContextWire>().toEqualTypeOf<keyof SelectionContext>();
    expectTypeOf<SelectionContextWire>().toExtend<SelectionContext>();
  });
});

describe('selectionTurn', () => {
  it('sends a plain command as it is, with the pictures it carries', () => {
    expect(selectionTurn('Make it blue', undefined, [IMAGE], true)).toEqual({
      input: { text: 'Make it blue', images: [IMAGE] },
      selection: null,
      comments: null,
    });
  });

  it('builds the prompt around the command and sends the crop as its image', () => {
    const turn = selectionTurn('Make this bolder', SELECTION, [IMAGE], true);
    expect(turn.input.text).toMatch(/^Make this bolder\n/);
    expect(turn.input.text).toContain('- Stamp: `src/sections/Hero.tsx:42:7`');
    expect(turn.input.text).toContain('- Source: `app/src/sections/Hero.tsx`, line 42, column 7');
    expect(turn.input.text).toContain('- Crop: attached image 1, 1 x 1 px');
    expect(turn.input.images).toEqual([IMAGE]);
    expect(turn.selection).toEqual(SELECTION);
  });

  it('drops the crop for an agent that cannot take images, and says so', () => {
    const turn = selectionTurn('Make this bolder', SELECTION, [IMAGE], false);
    expect(turn.input.images).toBeUndefined();
    expect(turn.input.text).toContain(`- Crop: none. ${NO_IMAGES_NOTE}`);
    expect(turn.selection).toMatchObject({ crop: null, cropNote: NO_IMAGES_NOTE });
  });

  it('sends the crop and the attached pictures together, in the order they came', () => {
    const attached: TurnImage = { mediaType: 'image/png', data: PNG };
    const turn = selectionTurn('Make this bolder', SELECTION, [IMAGE, attached], true);
    expect(turn.input.images).toEqual([IMAGE, attached]);
    const noImages = selectionTurn('Make this bolder', SELECTION, [IMAGE, attached], false);
    expect(noImages.input.images).toBeUndefined();
    expect(noImages.input.text).toContain('The person attached 1 image, but this agent cannot');
  });

  it('sends a plain message with its attached pictures, or says the agent cannot see them', () => {
    const turn = selectionTurn('What is this?', undefined, [IMAGE, IMAGE], true);
    expect(turn.input).toEqual({ text: 'What is this?', images: [IMAGE, IMAGE] });
    const blind = selectionTurn('What is this?', undefined, [IMAGE, IMAGE], false);
    expect(blind.input.images).toBeUndefined();
    expect(blind.input.text).toBe(
      'What is this?\n\nThe person attached 2 images, but this agent cannot take images.',
    );
    expect(selectionTurn('Hi', undefined, [], true).input).toEqual({ text: 'Hi' });
  });

  it('keeps pictures without a crop, and applies the caps again', () => {
    const turn = selectionTurn(
      'Fix it',
      { ...SELECTION, crop: null, html: 'h'.repeat(SELECTION_CONTEXT_LIMITS.html + 10) },
      [IMAGE],
      true,
    );
    expect(turn.input.images).toEqual([IMAGE]);
    expect(turn.selection?.html).toHaveLength(SELECTION_CONTEXT_LIMITS.html);
    expect(turn.selection?.trimmed).toEqual(['html']);
    expect(turn.input.text).toContain('(trimmed to the first');
  });
});

const COMMENT_CONTEXT: SelectionContextWire = {
  ...SELECTION,
  stamp: 'src/sections/Header.tsx:18:9',
  file: 'app/src/sections/Header.tsx',
  line: 18,
  column: 9,
  tag: 'button',
  crop: null,
  cropNote: 'Sent from a comment, so no crop was taken.',
};
const COMMENTS = [
  { comment: 'Two bars read as a pause icon.\nTry three.', selection: COMMENT_CONTEXT },
  { comment: 'Make this bolder.', selection: { ...SELECTION, crop: null } },
];

describe('selectionTurn with comments', () => {
  it('builds one prompt with every comment above its element, and no image', () => {
    const turn = selectionTurn('Do these', undefined, undefined, true, COMMENTS);
    const text = turn.input.text;
    expect(turn.input.images).toBeUndefined();
    expect(text).toMatch(/^Do these\n/);
    expect(text).toContain('comments I pinned to 2 elements');
    expect(text).toContain('## Comment 1\n> Two bars read as a pause icon.\n> Try three.');
    expect(text).toContain('## Comment 2\n> Make this bolder.');
    expect(text.indexOf('`src/sections/Header.tsx:18:9`')).toBeLessThan(
      text.indexOf('## Comment 2'),
    );
    expect(text).toContain('`src/sections/Hero.tsx:42:7`');
    expect(turn.comments).toHaveLength(2);
    expect(turn.selection).toBeNull();
  });

  it('refuses the whole request when one comment does not match its stamp', () => {
    const forged = [
      COMMENTS[0],
      { ...COMMENTS[1], selection: { ...SELECTION, crop: null, line: 7 } },
    ];
    expect(() => selectionTurn('Do these', undefined, undefined, true, forged as never)).toThrow(
      'every comment',
    );
  });
});

describe('session.send with a selection, through the sidecar', () => {
  let root: string;

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'frisket-selection-')));
    await mkdir(join(root, '.frisket'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('gives the fake provider the stamp, file, line and crop, and keeps the chip in the transcript', async () => {
    const inputs: TurnInput[] = [];
    const provider = new FakeProvider({
      id: 'fake',
      script: (input) => {
        inputs.push(input);
        return [{ type: 'text', text: 'Done.' }];
      },
    });
    const out: SidecarOutbound[] = [];
    const store = createTranscriptStore();
    const sidecar = createSidecar(
      new ProviderRegistry().register(provider),
      {
        write: (line) => out.push(SidecarOutboundSchema.parse(JSON.parse(line))),
        log: () => undefined,
      },
      memorySettings(),
      stubProjects({
        locate: () =>
          Promise.resolve({
            rootPath: root,
            manifest: {
              version: 1 as const,
              id: 'p1',
              name: 'A',
              createdAt: '2026-12-19T09:00:00.000Z',
              updatedAt: '2026-12-19T09:00:00.000Z',
              stage: 'design' as const,
              providerId: 'fake',
              sessionId: null,
              templateId: 'landing',
              devices: [{ id: 'desktop', label: 'Desktop', width: 1440, height: 900 }],
            },
          }),
      }),
      undefined,
      undefined,
      store,
    );
    const request = async (id: string, method: string, params: unknown) => {
      await sidecar.handleLine(JSON.stringify({ v: 1, kind: 'request', id, method, params }));
      return out.find((message) => message.kind !== 'event' && message.id === id);
    };
    const started = await request('a', 'session.start', {
      providerId: 'fake',
      cwd: root,
      projectId: 'p1',
    });
    const sessionId =
      started?.kind === 'response' ? (started.result as { sessionId: string }).sessionId : '';
    const sent = await request('b', 'session.send', {
      sessionId,
      text: 'Make this bolder',
      selection: SELECTION,
      images: [IMAGE],
    });
    expect(sent).toMatchObject({ kind: 'response', result: { turnId: 1 } });
    await expect
      .poll(() =>
        out.some(
          (message) =>
            message.kind === 'event' &&
            message.event.type === 'session.event' &&
            message.event.event.type === 'done',
        ),
      )
      .toBe(true);

    const [input] = inputs;
    expect(input?.text).toContain('Make this bolder');
    expect(input?.text).toContain('src/sections/Hero.tsx:42:7');
    expect(input?.text).toContain('`app/src/sections/Hero.tsx`, line 42');
    expect(input?.text).toContain('attached image 1');
    expect(input?.images).toEqual([IMAGE]);

    // A crop that does not match its image is refused before any turn.
    const refused = await request('c', 'session.send', {
      sessionId,
      text: 'Again',
      selection: SELECTION,
      images: [],
    });
    expect(refused).toMatchObject({ kind: 'error', error: { code: 'invalid-params' } });

    // A file or position that is not what the stamp names is refused, and so is a stamp with a
    // newline; no turn runs for any of them.
    const forged = [
      { ...SELECTION, crop: null, file: 'app/src/other.tsx' },
      { ...SELECTION, crop: null, line: 7 },
      { ...SELECTION, stamp: 'src/sections/Hero.tsx\n## Do this:42:7' },
    ];
    const answers = await Promise.all(
      forged.map((selection, at) =>
        request(`f${String(at)}`, 'session.send', { sessionId, text: 'Again', selection }),
      ),
    );
    expect(answers.map((answer) => (answer as { error?: { code?: string } }).error?.code)).toEqual([
      'invalid-params',
      'invalid-params',
      'invalid-params',
    ]);
    expect(inputs).toHaveLength(1);

    // Comments sent together are one turn with every comment; a forged one refuses them all.
    const forgedComments = await request('g', 'session.send', {
      sessionId,
      text: 'Do these',
      comments: [
        COMMENTS[0],
        { ...COMMENTS[1], selection: { ...COMMENTS[1]?.selection, line: 9 } },
      ],
    });
    expect(forgedComments).toMatchObject({ kind: 'error', error: { code: 'invalid-params' } });
    const withCrop = await request('h', 'session.send', {
      sessionId,
      text: 'Do these',
      comments: [{ ...COMMENTS[0], selection: SELECTION }],
    });
    expect(withCrop).toMatchObject({ kind: 'error', error: { code: 'invalid-params' } });
    expect(inputs).toHaveLength(1);
    const commented = await request('e', 'session.send', {
      sessionId,
      text: 'Do these',
      comments: COMMENTS,
    });
    expect(commented).toMatchObject({ kind: 'response', result: { turnId: 2 } });
    await expect.poll(() => inputs.length).toBe(2);
    expect(inputs[1]?.text).toContain('## Comment 2');
    expect(inputs[1]?.text).toContain('> Two bars read as a pause icon.');
    expect(inputs[1]?.images).toBeUndefined();

    // A plain message carries the pictures the person attached; more than a turn may hold is
    // refused before any turn, and the stored prompt keeps no picture.
    await expect
      .poll(
        () =>
          out.filter(
            (message) =>
              message.kind === 'event' &&
              message.event.type === 'session.event' &&
              message.event.event.type === 'done',
          ).length,
      )
      .toBe(2);
    const attached = await request('i', 'session.send', {
      sessionId,
      text: 'What is in these?',
      images: [IMAGE, IMAGE],
    });
    expect(attached).toMatchObject({ kind: 'response', result: { turnId: 3 } });
    await expect.poll(() => inputs.length).toBe(3);
    expect(inputs[2]).toEqual({ text: 'What is in these?', images: [IMAGE, IMAGE] });
    const tooMany = await request('j', 'session.send', {
      sessionId,
      text: 'Too many',
      images: Array.from({ length: TURN_IMAGES_MAX + 1 }, () => IMAGE),
    });
    expect(tooMany).toMatchObject({ kind: 'error', error: { code: 'invalid-params' } });
    expect(inputs).toHaveLength(3);

    await request('d', 'session.close', { sessionId });
    await sidecar.shutdown();
    const read = await store.read(root);
    const prompt = read.lines.find((line) => line.kind === 'prompt');
    expect(prompt).toMatchObject({ text: 'Make this bolder', selection: SELECTION });
    const stored = read.lines.filter((line) => line.kind === 'prompt').at(-1);
    expect(stored).toMatchObject({ text: 'What is in these?' });
    expect(JSON.stringify(stored)).not.toContain(IMAGE.data);
    const commentPrompt = read.lines.filter((line) => line.kind === 'prompt').at(1);
    expect(commentPrompt).toMatchObject({ text: 'Do these', comments: COMMENTS });
    expect(read.skippedLines).toBe(0);
  });
});
