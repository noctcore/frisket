// @vitest-environment happy-dom
/**
 * The landing template's selection overlay, run in a test DOM with a stand-in parent window. Every
 * message it posts must parse with the shell's schema (`@frisket/contracts`), so the two cannot
 * drift apart.
 */
import { ProofFrameMessageSchema } from '@frisket/contracts';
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

  it('sends an SVG element tag in lower case so the studio can read it', () => {
    frame();
    document.body.innerHTML = `<svg data-src="src/A.tsx:1:1"><foreignObject data-src="src/A.tsx:2:3"><p>Hi</p></foreignObject></svg>`;
    fromParent({ frisket: 1, type: 'hello' });
    const inner = document.querySelector('p');
    if (inner === null) throw new Error('fixture');
    expect(click(inner)).toBe(false);
    const message = ProofFrameMessageSchema.parse(posted[0]?.message);
    expect(message).toMatchObject({ type: 'select', tag: 'foreignobject' });
  });

  it('selects the nearest stamped element on click and posts it to the studio origin only', () => {
    frame();
    const body = page();
    fromParent({ frisket: 1, type: 'hello' });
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
    fromParent({ frisket: 1, type: 'hello' });
    const paragraph = document.querySelector('p');
    if (paragraph === null) throw new Error('fixture');
    click(paragraph);
    expect(ProofFrameMessageSchema.safeParse(posted[0]?.message).success).toBe(true);
  });

  it('shows what the studio asks for, follows a hot reload and reports a missing stamp', async () => {
    frame();
    page();
    fromParent({ frisket: 1, type: 'hello' });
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
    fromParent({ frisket: 1, type: 'hello' });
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
    fromParent({ frisket: 1, type: 'hello' });
    const link = body.querySelector('a');
    if (link === null) throw new Error('fixture');
    expect(click(link)).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    expect(document.querySelector('frisket-overlay')).toBeNull();
  });
});
