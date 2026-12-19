/**
 * The selection overlay. Frisket owns this file: the dev server adds it to the page (see
 * `selectionOverlay` in `plugins.ts`), never a production build. Inside a Frisket proof frame it
 * outlines the element under the pointer, selects the element a click lands on, and tells the
 * studio which element that is by its source stamp (`data-src`), so the studio can show the
 * same element in the other proofs, its source file and its size.
 *
 * It talks to the studio with `postMessage`, and only after the parent window said hello from one
 * of the studio origins the plugin passes in (the desktop app's own origins, plus the browser dev
 * shell when the sidecar names it). The first such hello pins that origin: the overlay answers
 * only to it and takes `show` and `view` only from it. A hello from any other origin, or from a
 * window that is not the parent, is ignored, so a page that frames the dev server gets no reply at
 * all, for a stamp that exists or one that does not. Outside a frame it does nothing.
 */

const VERSION = 1;
const STAMP = 'data-src';
const COMPONENT = 'data-component';
const MAX_STAMP = 512;
const MAX_TEXT = 200;
const MAX_STYLE_VALUE = 200;
const MAX_INDEX = 10_000;
const MIN_SCALE = 0.01;
const MAX_SCALE = 8;
/** The hover outline's width on screen, in screen pixels, whatever the frame's scale. */
const HOVER_WIDTH = 1.5;
const STAMP_FORMAT = /^[^\n\r]+:[1-9][0-9]{0,8}:[1-9][0-9]{0,8}$/;

/** The computed styles sent with a selection, so the studio and its agent see how it renders. */
const STYLES = [
  'display',
  'position',
  'width',
  'height',
  'margin',
  'padding',
  'gap',
  'font-family',
  'font-size',
  'font-weight',
  'line-height',
  'letter-spacing',
  'text-align',
  'color',
  'background-color',
  'border',
  'border-radius',
  'box-shadow',
  'opacity',
] as const;

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Target {
  stamp: string;
  index: number;
}

const round = (value: number): number => Math.round(value * 100) / 100;

function rectOf(element: Element): Rect {
  const box = element.getBoundingClientRect();
  return { x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height) };
}

/** A stamp the studio can read, or null for a missing, malformed or oversize one. */
function stampOf(element: Element): string | null {
  const value = element.getAttribute(STAMP);
  return value !== null && value.length <= MAX_STAMP && STAMP_FORMAT.test(value) ? value : null;
}

/** The element itself when it carries a stamp, else its nearest stamped ancestor. */
function stampedFrom(start: EventTarget | null): Element | null {
  for (
    let node = start instanceof Element ? start : null;
    node !== null;
    node = node.parentElement
  ) {
    if (stampOf(node) !== null) return node;
  }
  return null;
}

/** Every element of the page with exactly this stamp, in document order. */
function withStamp(document: Document, stamp: string): Element[] {
  return [...document.querySelectorAll(`[${STAMP}]`)].filter(
    (element) => element.getAttribute(STAMP) === stamp,
  );
}

function textOf(element: Element): string {
  const text = element instanceof HTMLElement ? element.innerText : (element.textContent ?? '');
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}

function stylesOf(window: Window, element: Element): { name: string; value: string }[] {
  const computed = window.getComputedStyle(element);
  return STYLES.map((name) => ({
    name,
    value: computed.getPropertyValue(name).slice(0, MAX_STYLE_VALUE),
  }));
}

function componentOf(element: Element): string | null {
  const name = element.getAttribute(COMPONENT);
  return name !== null && /^[A-Z][A-Za-z0-9]{0,79}$/.test(name) ? name : null;
}

const HOVER_STYLE = `
  :host { all: initial; }
  div {
    position: fixed; pointer-events: none; box-sizing: border-box; display: none;
    border: 1px solid #5b6470; outline: 1px solid #fafbfc; z-index: 2147483647;
  }
  @media (forced-colors: active) { div { border-color: Highlight; outline-color: Canvas; } }
`;

/**
 * Installs the overlay in a page and returns a function that removes it again. It does nothing
 * when the page is not inside a frame. `studios` are the exact origins whose hello it accepts.
 */
export function installOverlay(window: Window, studios: readonly string[]): () => void {
  const parent = window.parent;
  if (parent === window) return () => {};
  const document = window.document;
  let studio: string | null = null;
  let target: Target | null = null;
  let lastReport = '';
  let frame: number | null = null;

  const host = document.createElement('frisket-overlay');
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = HOVER_STYLE;
  const hover = document.createElement('div');
  shadow.append(style, hover);
  document.documentElement.append(host);

  const post = (message: Record<string, unknown>): void => {
    if (studio !== null) parent.postMessage({ frisket: VERSION, ...message }, studio);
  };

  const report = (): void => {
    frame = null;
    if (target === null) return;
    const element = withStamp(document, target.stamp)[target.index] ?? null;
    const rect = element === null ? null : rectOf(element);
    const text = element === null ? '' : textOf(element);
    const key = JSON.stringify([target, rect, text]);
    if (key === lastReport) return;
    lastReport = key;
    post({ type: 'rect', stamp: target.stamp, index: target.index, rect, text });
  };
  const schedule = (): void => {
    if (target === null || frame !== null) return;
    frame = window.requestAnimationFrame(report);
  };

  const onMessage = (event: MessageEvent): void => {
    if (event.source !== parent) return;
    const data: unknown = event.data;
    if (typeof data !== 'object' || data === null) return;
    const message = data as {
      frisket?: unknown;
      type?: unknown;
      stamp?: unknown;
      index?: unknown;
      scale?: unknown;
    };
    if (message.frisket !== VERSION) return;
    if (message.type === 'hello') {
      // The first hello from a studio origin pins it; any other hello is ignored.
      if (studio === null && studios.includes(event.origin)) studio = event.origin;
      return;
    }
    if (event.origin !== studio) return;
    if (message.type === 'view') {
      const { scale } = message;
      if (typeof scale !== 'number' || !(scale >= MIN_SCALE && scale <= MAX_SCALE)) return;
      // The frame's paint is scaled by the studio: keep the outline visible on screen.
      const width = `${String(round(HOVER_WIDTH / scale))}px`;
      hover.style.borderWidth = width;
      hover.style.outlineWidth = width;
      return;
    }
    if (message.type !== 'show') return;
    const { stamp, index } = message;
    if (stamp === null) {
      target = null;
    } else if (
      typeof stamp === 'string' &&
      stamp.length <= MAX_STAMP &&
      typeof index === 'number' &&
      Number.isInteger(index) &&
      index >= 0 &&
      index <= MAX_INDEX
    ) {
      target = { stamp, index };
    } else {
      return;
    }
    lastReport = '';
    schedule();
  };

  const onPointerMove = (event: PointerEvent): void => {
    const element = studio === null ? null : stampedFrom(event.target);
    if (element === null) {
      hover.style.display = 'none';
      return;
    }
    const rect = rectOf(element);
    Object.assign(hover.style, {
      display: 'block',
      left: `${String(rect.x)}px`,
      top: `${String(rect.y)}px`,
      width: `${String(rect.width)}px`,
      height: `${String(rect.height)}px`,
    });
  };
  const onPointerLeave = (): void => {
    hover.style.display = 'none';
  };

  const onClick = (event: MouseEvent): void => {
    if (studio === null) return;
    // In a proof a click selects; it never follows a link or presses a button of the page.
    event.preventDefault();
    event.stopImmediatePropagation();
    const element = stampedFrom(event.target);
    const stamp = element === null ? null : stampOf(element);
    if (element === null || stamp === null) return;
    const index = Math.min(withStamp(document, stamp).indexOf(element), MAX_INDEX);
    target = { stamp, index };
    const rect = rectOf(element);
    const text = textOf(element);
    lastReport = JSON.stringify([target, rect, text]);
    post({
      type: 'select',
      stamp,
      index,
      // SVG keeps camelCase names (`foreignObject`); the studio reads tags in lower case.
      tag: element.localName.toLowerCase().slice(0, 40),
      component: componentOf(element),
      rect,
      text,
      styles: stylesOf(window, element),
    });
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || target === null) return;
    target = null;
    post({ type: 'clear' });
  };

  // A hot reload replaces elements or their text without reloading the page: look the selection
  // up again and measure it.
  const observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [STAMP, 'class', 'style'],
  });
  const options = { capture: true, passive: true } as const;
  window.addEventListener('message', onMessage);
  window.addEventListener('pointermove', onPointerMove, options);
  document.documentElement.addEventListener('pointerleave', onPointerLeave);
  window.addEventListener('click', onClick, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('scroll', schedule, options);
  window.addEventListener('resize', schedule);

  return () => {
    if (frame !== null) window.cancelAnimationFrame(frame);
    observer.disconnect();
    window.removeEventListener('message', onMessage);
    window.removeEventListener('pointermove', onPointerMove, options);
    document.documentElement.removeEventListener('pointerleave', onPointerLeave);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('scroll', schedule, options);
    window.removeEventListener('resize', schedule);
    host.remove();
  };
}
