import { PROOF_MESSAGE_MAX_TEXT } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { acceptProofMessage, frameOrigin } from './proof-message-gate.ts';

const SRC = 'http://127.0.0.1:5199/';
const ORIGIN = 'http://127.0.0.1:5199';
const desktopWindow = { name: 'desktop' };
const mobileWindow = { name: 'mobile' };
const frames = new Map([
  ['desktop', { contentWindow: desktopWindow } as unknown as HTMLIFrameElement],
  ['mobile', { contentWindow: mobileWindow } as unknown as HTMLIFrameElement],
]);

const select = {
  frisket: 1,
  type: 'select',
  stamp: 'src/sections/Hero.tsx:42:7',
  index: 0,
  tag: 'a',
  component: null,
  rect: { x: 10, y: 20, width: 120, height: 40 },
  text: 'Open an account',
  styles: [],
};

const accept = (
  data: unknown,
  patch: { origin?: string; source?: unknown } = {},
  selecting = true,
  current: ReadonlySet<string> = new Set(['desktop', 'mobile']),
) =>
  acceptProofMessage(
    { origin: patch.origin ?? ORIGIN, source: patch.source ?? mobileWindow, data },
    SRC,
    frames,
    selecting,
    current,
  );

describe('acceptProofMessage', () => {
  it('accepts a well formed message from a proof frame on the proof origin', () => {
    expect(frameOrigin(SRC)).toBe(ORIGIN);
    expect(accept(select)).toEqual({ device: 'mobile', message: select });
    expect(accept({ frisket: 1, type: 'clear' }, { source: desktopWindow })?.device).toBe(
      'desktop',
    );
  });

  it('ignores a select while Select is off, and still hears every other message', () => {
    expect(accept(select, {}, false)).toBeNull();
    expect(accept(select, { source: desktopWindow }, false)).toBeNull();
    expect(accept(select, {}, true)).not.toBeNull();
    const heard = [
      { frisket: 1, type: 'clear' },
      { frisket: 1, type: 'rect', stamp: select.stamp, index: 0, rect: null, text: '' },
      { frisket: 1, type: 'pinRects', pins: [] },
    ].filter((data) => accept(data, {}, false) !== null);
    expect(heard).toHaveLength(3);
  });

  it('hears an older overlay, one that never said ready, even while Select is off', () => {
    expect(accept(select, {}, false, new Set())).not.toBeNull();
    expect(accept(select, {}, false, new Set(['desktop']))).not.toBeNull();
    expect(accept(select, {}, false, new Set(['mobile']))).toBeNull();
    expect(accept({ frisket: 1, type: 'ready', protocol: 2 })?.message.type).toBe('ready');
    expect(accept({ frisket: 1, type: 'ready', protocol: 'two' })).toBeNull();
  });

  it('ignores a message from another origin', () => {
    const refused = [
      'http://127.0.0.1:5200',
      'http://localhost:5199',
      'https://127.0.0.1:5199',
      'null',
      'tauri://localhost',
    ].filter((origin) => accept(select, { origin }) !== null);
    expect(refused).toEqual([]);
  });

  it('ignores a message from a window that is not a proof frame', () => {
    expect(accept(select, { source: { name: 'popup' } })).toBeNull();
    expect(
      acceptProofMessage(
        { origin: ORIGIN, source: null, data: select },
        SRC,
        frames,
        true,
        new Set(),
      ),
    ).toBe(null);
    expect(
      acceptProofMessage(
        { origin: ORIGIN, source: mobileWindow, data: select },
        null,
        frames,
        true,
        new Set(),
      ),
    ).toBeNull();
  });

  it('ignores a message of the wrong shape or version', () => {
    const refused = [
      'select',
      null,
      { ...select, frisket: 2 },
      { ...select, type: 'navigate' },
      { ...select, rect: { x: 1, y: 2 } },
      { ...select, extra: true },
      { frisket: 1, type: 'rect', stamp: select.stamp, index: 0 },
    ].filter((data) => accept(data) !== null);
    expect(refused).toEqual([]);
  });

  it('ignores an oversize message instead of cutting it', () => {
    const refused = [
      { ...select, text: 'x'.repeat(PROOF_MESSAGE_MAX_TEXT + 1) },
      { ...select, stamp: `src/${'a'.repeat(600)}.tsx:1:1` },
      { ...select, styles: Array.from({ length: 25 }, () => ({ name: 'color', value: 'red' })) },
    ].filter((data) => accept(data) !== null);
    expect(refused).toEqual([]);
  });

  it('ignores a stamp that is not a safe project path', () => {
    const refused = [
      '../../.ssh/id_rsa:1:1',
      '/etc/passwd:1:1',
      'C:\\Windows\\win.ini:1:1',
      'src/CON.tsx:1:1',
      'src/App.tsx',
      'src/App.tsx:0:1',
    ].filter(
      (stamp) =>
        accept({ ...select, stamp }) !== null ||
        accept({ frisket: 1, type: 'rect', stamp, index: 0, rect: null, text: '' }) !== null,
    );
    expect(refused).toEqual([]);
  });

  it('takes pin rects through the same checks, and drops the whole answer for one unsafe stamp', () => {
    const pins = {
      frisket: 1,
      type: 'pinRects',
      pins: [
        { stamp: select.stamp, index: 0, rect: select.rect },
        { stamp: 'src/Gone.tsx:1:1', index: 2, rect: null },
      ],
    };
    expect(accept(pins)).toEqual({ device: 'mobile', message: pins });
    const refused = [
      accept(pins, { origin: 'http://127.0.0.1:5200' }),
      accept(pins, { source: { name: 'popup' } }),
      accept({
        ...pins,
        pins: [...pins.pins, { stamp: '../../.ssh/id_rsa:1:1', index: 0, rect: null }],
      }),
      accept({ ...pins, pins: Array.from({ length: 201 }, () => pins.pins[1]) }),
      accept({ ...pins, pins: [{ stamp: select.stamp, index: 0 }] }),
    ].filter((answer) => answer !== null);
    expect(refused).toEqual([]);
  });
});
