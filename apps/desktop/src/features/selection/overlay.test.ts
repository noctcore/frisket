// @vitest-environment happy-dom
/**
 * The landing template's selection overlay, run in a test DOM with a stand-in parent window. Every
 * message it posts must parse with the shell's schema (`@frisket/contracts`), so the two cannot
 * drift apart.
 */
import {
  PROOF_CROP_FAILURES,
  PROOF_OVERLAY_PROTOCOL,
  ProofFrameMessageSchema,
} from '@frisket/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installOverlay } from 'landing-template-overlay';

const STUDIO = 'http://studio.test';

interface Posted {
  readonly message: unknown;
  readonly origin: string;
}

let posted: Posted[] = [];
const noop = (): void => undefined;
let uninstall: () => void = noop;
const parent = {
  postMessage: (message: unknown, origin: string) => {
    posted.push({ message, origin });
  },
};

function frame(): void {
  Object.defineProperty(window, 'parent', { value: parent, configurable: true });
  uninstall = installOverlay(window, [STUDIO]);
}

function fromParent(data: unknown, origin = STUDIO, source: unknown = parent): void {
  window.dispatchEvent(new MessageEvent('message', { data, origin, source: source as Window }));
}

/** The studio says hello and turns Select on, as it does for a proof with Select on. */
function ready(select = true): void {
  fromParent({ frisket: 1, type: 'hello' });
  fromParent({ frisket: 1, type: 'mode', select });
  // The `ready` answer to the hello is covered by its own test; the others read what follows.
  posted = posted.filter(({ message }) => (message as { type?: string }).type !== 'ready');
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      resolve();
    });
  });
}
/** Lets the mutation observer run, then the frame the overlay reports in. */
const flush = async () => {
  await nextFrame();
  await nextFrame();
};

function page(): HTMLElement {
  document.body.innerHTML = `
    <main data-src="src/App.tsx:3:5" data-component="App">
      <a data-src="src/sections/Hero.tsx:42:7" href="#next"><span>Open an account</span></a>
      <a data-src="src/sections/Hero.tsx:42:7" href="#other">Second</a>
      <p data-src="bad stamp">unstamped</p>
    </main>`;
  return document.body;
}

/** Clicks the element; false when a listener cancelled the click. */
function click(element: Element): boolean {
  return element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

beforeEach(() => {
  posted = [];
});
afterEach(() => {
  uninstall();
  uninstall = noop;
  Reflect.deleteProperty(window, 'parent');
  document.body.innerHTML = '';
});

describe('selection overlay', () => {
  it('does nothing outside a frame', () => {
    uninstall = installOverlay(window, [STUDIO]);
    expect(document.querySelector('frisket-overlay')).toBeNull();
  });

  it('stays silent and leaves clicks alone until the parent says hello', () => {
    frame();
    const body = page();
    const link = body.querySelector('a');
    expect(link).not.toBeNull();
    if (link === null) return;
    expect(click(link)).toBe(true);
    // A hello from the page itself (not the parent window) does not count.
    fromParent({ frisket: 1, type: 'hello' }, STUDIO, window);
    expect(click(link)).toBe(true);
    expect(posted).toEqual([]);
  });

  it('is plain until Select is on: clicks and hover reach the page and nothing is posted', async () => {
    frame();
    const body = page();
    const link = body.querySelector('a');
    if (link === null) throw new Error('fixture');
    ready(false);
    // Default and explicit off: the page's own handler sees the click and nothing cancels it.
    const seen = vi.fn();
    link.addEventListener('click', seen);
    expect(click(link)).toBe(true);
    expect(seen).toHaveBeenCalledTimes(1);
    // A click the page's own script dispatches is no selection either.
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    link.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
    const outline = document.querySelector('frisket-overlay');
    expect(outline).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flush();
    expect(posted).toEqual([]);
  });

  it('answers a hello from the studio with its protocol, and nobody else', () => {
    frame();
    page();
    fromParent({ frisket: 1, type: 'hello' }, 'https://elsewhere.test');
    fromParent({ frisket: 1, type: 'hello' }, STUDIO, window);
    expect(posted).toEqual([]);
    fromParent({ frisket: 1, type: 'hello' });
    expect(posted).toHaveLength(1);
    expect(posted[0]?.origin).toBe(STUDIO);
    expect(ProofFrameMessageSchema.parse(posted[0]?.message)).toEqual({
      frisket: 1,
      type: 'ready',
      protocol: PROOF_OVERLAY_PROTOCOL,
    });
  });

  it('starts off even after a hello, and takes the mode only from the studio', () => {
    frame();
    const body = page();
    const link = body.querySelector('a');
    if (link === null) throw new Error('fixture');
    fromParent({ frisket: 1, type: 'hello' });
    posted = [];
    expect(click(link)).toBe(true);
    // Another origin, another window and a non boolean cannot turn it on.
    fromParent({ frisket: 1, type: 'mode', select: true }, 'https://elsewhere.test');
    fromParent({ frisket: 1, type: 'mode', select: true }, STUDIO, window);
    fromParent({ frisket: 1, type: 'mode', select: 'true' });
    expect(click(link)).toBe(true);
    expect(posted).toEqual([]);
  });

  it('stops selecting and drops its selection when Select goes off again', async () => {
    frame();
    const body = page();
    const link = body.querySelector('a');
    if (link === null) throw new Error('fixture');
    ready();
    expect(click(link)).toBe(false);
    expect(posted).toHaveLength(1);
    fromParent({ frisket: 1, type: 'mode', select: false });
    expect(click(link)).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flush();
    expect(posted).toHaveLength(1);
  });

  it('ignores a hello from the parent when its origin is not a studio origin', async () => {
    frame();
    const body = page();
    // Any site can frame the dev server and say hello: it gets no reply, not even for a stamp
    // that does not exist, and its clicks are left alone.
    fromParent({ frisket: 1, type: 'hello' }, 'https://elsewhere.test');
    fromParent(
      { frisket: 1, type: 'show', stamp: 'src/sections/Hero.tsx:42:7', index: 0 },
      'https://elsewhere.test',
    );
    fromParent(
      { frisket: 1, type: 'show', stamp: 'src/Missing.tsx:1:1', index: 0 },
      'https://elsewhere.test',
    );
    await flush();
    const link = body.querySelector('a');
    if (link === null) throw new Error('fixture');
    expect(click(link)).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(posted).toEqual([]);
  });

  it('reports where pinned elements are, again after a hot reload, and only to the studio', async () => {
    frame();
    const body = page();
    const pins = {
      frisket: 1,
      type: 'pins',
      pins: [
        { stamp: 'src/sections/Hero.tsx:42:7', index: 1 },
        { stamp: 'src/Missing.tsx:1:1', index: 0 },
      ],
    };
    // Before hello, and from another origin, a pins list gets no answer.
    fromParent(pins);
    ready();
    fromParent(pins, 'https://elsewhere.test');
    await flush();
    expect(posted).toEqual([]);
    fromParent(pins);
    await flush();
    const first = ProofFrameMessageSchema.parse(posted.at(-1)?.message);
    expect(first).toMatchObject({
      type: 'pinRects',
      pins: [
        { stamp: 'src/sections/Hero.tsx:42:7', index: 1, rect: expect.any(Object) as unknown },
        { stamp: 'src/Missing.tsx:1:1', index: 0, rect: null },
      ],
    });
    // A hot reload that removes the element reports it gone; nothing changed sends nothing.
    const count = posted.length;
    await flush();
    expect(posted).toHaveLength(count);
    body.querySelectorAll('a')[1]?.remove();
    await flush();
    const after = ProofFrameMessageSchema.parse(posted.at(-1)?.message);
    expect(after).toMatchObject({ type: 'pinRects', pins: [{ rect: null }, { rect: null }] });
    // An empty list stops the reports; a malformed list is ignored.
    fromParent({ frisket: 1, type: 'pins', pins: [] });
    expect(ProofFrameMessageSchema.parse(posted.at(-1)?.message)).toEqual({
      frisket: 1,
      type: 'pinRects',
      pins: [],
    });
    fromParent({ frisket: 1, type: 'pins', pins: [{ stamp: 7, index: 0 }] });
    await flush();
    expect(posted.at(-1)?.message).toEqual({ frisket: 1, type: 'pinRects', pins: [] });
  });

  it('sends an SVG element tag in lower case so the studio can read it', () => {
    frame();
    document.body.innerHTML = `<svg data-src="src/A.tsx:1:1"><foreignObject data-src="src/A.tsx:2:3"><p>Hi</p></foreignObject></svg>`;
    ready();
    const inner = document.querySelector('p');
    if (inner === null) throw new Error('fixture');
    expect(click(inner)).toBe(false);
    const message = ProofFrameMessageSchema.parse(posted[0]?.message);
    expect(message).toMatchObject({ type: 'select', tag: 'foreignobject' });
  });

  it('selects the nearest stamped element on click and posts it to the studio origin only', () => {
    frame();
    const body = page();
    ready();
    // A later hello from another origin does not move the studio.
    fromParent({ frisket: 1, type: 'hello' }, 'http://elsewhere.test');
    const second = body.querySelectorAll('a')[1];
    const inner = body.querySelector('a span');
    if (second === undefined || inner === null) throw new Error('fixture');
    expect(click(inner)).toBe(false);
    expect(click(second)).toBe(false);
    const messages = posted.map(({ message }) => ProofFrameMessageSchema.parse(message));
    expect(posted.map(({ origin }) => origin)).toEqual([STUDIO, STUDIO]);
    expect(messages[0]).toMatchObject({
      type: 'select',
      stamp: 'src/sections/Hero.tsx:42:7',
      index: 0,
      tag: 'a',
      component: null,
      text: 'Open an account',
    });
    expect(messages[1]).toMatchObject({ type: 'select', index: 1, text: 'Second' });
  });

  it('cuts long text so the message stays inside the bounds', () => {
    frame();
    document.body.innerHTML = `<p data-src="src/A.tsx:1:1">${'word '.repeat(400)}</p>`;
    ready();
    const paragraph = document.querySelector('p');
    if (paragraph === null) throw new Error('fixture');
    click(paragraph);
    expect(ProofFrameMessageSchema.safeParse(posted[0]?.message).success).toBe(true);
  });

  it('shows what the studio asks for, follows a hot reload and reports a missing stamp', async () => {
    frame();
    page();
    ready();
    // A show from another origin is ignored.
    fromParent(
      { frisket: 1, type: 'show', stamp: 'src/App.tsx:3:5', index: 0 },
      'http://elsewhere.test',
    );
    await flush();
    expect(posted).toEqual([]);
    fromParent({ frisket: 1, type: 'show', stamp: 'src/sections/Hero.tsx:42:7', index: 1 });
    await flush();
    expect(posted.at(-1)?.message).toMatchObject({
      type: 'rect',
      index: 1,
      rect: { x: 0 },
      text: 'Second',
    });
    // A hot reload that changes only the text is measured again.
    const second = document.querySelectorAll('a')[1]?.firstChild;
    if (second === null || second === undefined) throw new Error('fixture');
    second.textContent = 'Second, edited';
    await flush();
    expect(posted.at(-1)?.message).toMatchObject({ type: 'rect', text: 'Second, edited' });
    // A hot reload that drops the element.
    document.querySelectorAll('a').forEach((element) => {
      element.remove();
    });
    await flush();
    expect(posted.at(-1)?.message).toMatchObject({ type: 'rect', index: 1, rect: null, text: '' });
    // And one that brings it back.
    page();
    await flush();
    expect(posted.at(-1)?.message).toMatchObject({ type: 'rect', rect: { width: 0 } });
    expect(posted.every(({ message }) => ProofFrameMessageSchema.safeParse(message).success)).toBe(
      true,
    );
  });

  it('posts clear on Escape while something is selected', () => {
    frame();
    const body = page();
    ready();
    const link = body.querySelector('a');
    if (link === null) throw new Error('fixture');
    click(link);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(posted.at(-1)?.message).toEqual({ frisket: 1, type: 'clear' });
  });

  it('removes its listeners and element when uninstalled', () => {
    frame();
    const spy = vi.spyOn(parent, 'postMessage');
    uninstall();
    uninstall = noop;
    const body = page();
    ready();
    const link = body.querySelector('a');
    if (link === null) throw new Error('fixture');
    expect(click(link)).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    expect(document.querySelector('frisket-overlay')).toBeNull();
  });
});

/** The start of a PNG file of this size, as a data URL: the signature and the IHDR header. */
function pngDataUrl(width: number, height: number): string {
  const word = (value: number) => [
    value >>> 24,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255,
  ];
  const bytes = [
    ...[137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82],
    ...word(width),
    ...word(height),
    ...[8, 6, 0, 0, 0, 0, 0, 0, 0],
  ];
  return `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
}

/**
 * Stands in for the browser's painting, which the test DOM does not do: an image that loads at
 * once (recording what it was asked to load) and a canvas whose PNG has the canvas's size.
 */
function paintable(
  options: { readonly toDataURL?: (canvas: HTMLCanvasElement) => string; context?: boolean } = {},
) {
  const sources: string[] = [];
  class LoadingImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(value: string) {
      sources.push(value);
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal('Image', LoadingImage);
  const context = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => (options.context === false ? null : context) as never,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return options.toDataURL?.(this) ?? pngDataUrl(this.width, this.height);
  });
  return { sources, context };
}

/** Gives the element a box, which the test DOM does not lay out. */
function sized(element: Element, width: number, height: number): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    toJSON: () => ({}),
  });
}

const CAPTURE = {
  frisket: 1,
  type: 'capture',
  id: 'capture-1',
  stamp: 'src/sections/Hero.tsx:42:7',
  index: 0,
};

/** Waits for the overlay's capture answer. */
async function captured(): Promise<unknown> {
  for (let tries = 0; tries < 50; tries += 1) {
    const answer = posted.find(({ message }) => (message as { type?: string }).type === 'captured');
    if (answer !== undefined) return answer.message;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('no capture answer');
}

describe('selection overlay captures', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('answers a capture with the detail and a crop the shell accepts', async () => {
    frame();
    page();
    const link = document.querySelector('a');
    if (link === null) throw new Error('fixture');
    link.insertAdjacentHTML('beforeend', '<script>window.bad = 1</script>');
    sized(link, 900, 120);
    const { sources, context } = paintable();
    ready();
    fromParent(CAPTURE);
    const message = ProofFrameMessageSchema.parse(await captured());
    if (message.type !== 'captured') throw new Error('not a capture answer');
    expect(posted.every(({ origin }) => origin === STUDIO)).toBe(true);
    expect(message).toMatchObject({ id: 'capture-1', cropFailure: null });
    expect(message.element).toMatchObject({
      text: 'Open an account',
      textCut: false,
      htmlCut: false,
    });
    expect(message.element?.html).toContain('data-src="src/sections/Hero.tsx:42:7"');
    // Fitted into 768 px a side, keeping the shape, with a thumbnail of at most 120.
    expect(message.crop).toMatchObject({ width: 768, height: 102 });
    // The page painted a copy of the element, with its styles inline and without scripts.
    const svg = decodeURIComponent(sources[0]?.split(',').slice(1).join(',') ?? '');
    expect(svg).toContain('<foreignObject');
    expect(svg).toContain('xmlns="http://www.w3.org/1999/xhtml"');
    expect(svg).toContain('Open an account');
    expect(svg).not.toContain('window.bad');
    expect(svg).toContain('width: 900px');
    expect(context.drawImage).toHaveBeenCalled();
  });

  it('cuts long detail and says so', async () => {
    frame();
    document.body.innerHTML = `<p data-src="src/A.tsx:1:1" title="${'t'.repeat(9_000)}">${'word '.repeat(600)}</p>`;
    const paragraph = document.querySelector('p');
    if (paragraph === null) throw new Error('fixture');
    sized(paragraph, 40, 20);
    paintable();
    ready();
    fromParent({ ...CAPTURE, stamp: 'src/A.tsx:1:1' });
    const message = ProofFrameMessageSchema.parse(await captured());
    expect(message).toMatchObject({ element: { textCut: true, htmlCut: true } });
  });

  it('says why there is no crop: no size, no canvas, a tainted canvas, or a PNG too large', async () => {
    const reasons: (string | null)[] = [];
    const cases = [
      { size: 0 },
      { size: 50, context: false },
      {
        size: 50,
        toDataURL: () => {
          throw new DOMException('insecure', 'SecurityError');
        },
      },
      { size: 50, toDataURL: () => `${pngDataUrl(1, 1)}${'A'.repeat(700_000)}` },
    ];
    for (const { size, ...options } of cases) {
      posted = [];
      frame();
      page();
      const link = document.querySelector('a');
      if (link === null) throw new Error('fixture');
      sized(link, size, size);
      paintable(options);
      ready();
      fromParent(CAPTURE);
      const message = ProofFrameMessageSchema.parse(await captured());
      reasons.push(
        message.type === 'captured' && message.crop === null ? message.cropFailure : null,
      );
      uninstall();
      uninstall = noop;
      vi.restoreAllMocks();
    }
    expect(reasons).toEqual([
      'The element has no size on this page.',
      'This page cannot draw the crop.',
      'This browser does not let the page read its own crop.',
      'The crop is too large to send.',
    ]);
    // The shell forwards only reasons it knows, so each must be on its list.
    const known: readonly (string | null)[] = PROOF_CROP_FAILURES;
    expect(reasons.filter((reason) => !known.includes(reason))).toEqual([]);
  });

  it('scales a huge image down before drawing it, and refuses a copy too long to draw', async () => {
    frame();
    page();
    const link = document.querySelector('a');
    if (link === null) throw new Error('fixture');
    link.insertAdjacentHTML('beforeend', '<img src="/huge.png" alt="">');
    const image = link.querySelector('img');
    if (image === null) throw new Error('fixture');
    Object.defineProperties(image, {
      complete: { value: true },
      naturalWidth: { value: 20_000 },
      naturalHeight: { value: 20_000 },
    });
    sized(link, 50, 50);
    const areas: number[] = [];
    paintable({
      toDataURL: (canvas) => {
        areas.push(canvas.width * canvas.height);
        return pngDataUrl(canvas.width, canvas.height);
      },
    });
    ready();
    fromParent(CAPTURE);
    await captured();
    expect(Math.max(...areas)).toBeLessThanOrEqual(4_000_000);

    // Every computed style inline would pass the cap: no copy is built and the reason says so.
    posted = [];
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
      const style = real(element);
      return new Proxy(style, {
        get: (target, key) =>
          key === 'getPropertyValue'
            ? (name: string) =>
                name === 'color' ? 'x'.repeat(4_000_001) : target.getPropertyValue(name)
            : key === 'length'
              ? 1
              : key === 'item'
                ? () => 'color'
                : (Reflect.get(target, key) as unknown),
      });
    });
    fromParent({ ...CAPTURE, id: 'capture-2' });
    const message = ProofFrameMessageSchema.parse(await captured());
    expect(message).toMatchObject({
      crop: null,
      cropFailure: 'The element is too detailed to crop.',
    });
  });

  it('answers a stamp it does not have with no element, and ignores other origins and bad ids', async () => {
    frame();
    page();
    paintable();
    fromParent(CAPTURE);
    ready();
    fromParent(CAPTURE, 'http://elsewhere.test');
    fromParent({ ...CAPTURE, id: 'bad id' });
    fromParent({ ...CAPTURE, id: 'missing', stamp: 'src/Missing.tsx:1:1' });
    const message = ProofFrameMessageSchema.parse(await captured());
    expect(message).toMatchObject({ id: 'missing', element: null, crop: null, cropFailure: null });
    await flush();
    expect(posted).toHaveLength(1);
  });
});
