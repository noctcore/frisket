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
 *
 * Selecting is opt in. The overlay starts with it off: the page gets every click, hover and key as
 * if the overlay were not there, and no selection is posted, not even for a click the page's own
 * scripts dispatch. The studio turns it on and off with a `mode` message. An overlay older than
 * this (a project made before Select was opt in) does not know `mode` and never answers hello with
 * `ready`; the studio then leaves selection on for that frame and offers to update the script.
 *
 * When the studio sends a command about the selection it asks for a `capture`: the element's
 * text, outer HTML and styles as they are now, and a crop. The studio cannot read the pixels of
 * a frame from another origin, so the page paints the crop itself: a copy of the element with
 * every computed style written inline, drawn through an SVG image onto a canvas, as a PNG of at
 * most 768 pixels a side. That copy has no pseudo-elements, no images from another origin, no
 * CSS background images and only the fonts installed on the machine, so the crop is close to the
 * proof, not exact. When it cannot be taken the answer says why and the request goes without it.
 *
 * The studio also pins comments to elements. It sends the stamps with `pins`; the overlay then
 * reports where each of those elements is (or that it is gone) in one `pinRects` message, again
 * after every scroll, resize or hot reload that moves one.
 */

const VERSION = 1;
/** The overlay's protocol; the studio treats a frame that never says it as an older overlay. */
const PROTOCOL = 2;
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
/** The bounds of a capture answer; the studio refuses anything larger. */
const MAX_DETAIL_TEXT = 2_000;
const MAX_HTML = 8_000;
const MAX_FAILURE = 200;
const CROP_MAX_EDGE = 768;
const CROP_MAX_CHARS = 700_000;
const THUMBNAIL_MAX_EDGE = 120;
const THUMBNAIL_MAX_CHARS = 24_000;
/** The most elements a crop copies; a bigger element goes without a crop. */
const CROP_MAX_ELEMENTS = 2_000;
/** The most same-origin images a crop inlines, and the longest data URL for one. */
const CROP_MAX_IMAGES = 8;
const CROP_IMAGE_MAX_CHARS = 1_000_000;
/** The most pixels an inlined image is drawn at; a larger one is scaled down to this first. */
const CROP_IMAGE_MAX_PIXELS = 4_000_000;
/** The longest copy of the element, inline styles included, that is drawn. */
const CROP_MAX_MARKUP = 4_000_000;
/** How long the crop's image may take to load. */
const CROP_LOAD_MS = 3_000;
const CAPTURE_ID = /^[A-Za-z0-9-]{1,64}$/;
/** The most elements the studio pins comments to; a longer list is ignored. */
const MAX_PINS = 200;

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

/** The element's visible text, with runs of white space as one space. */
function fullTextOf(element: Element): string {
  const text = element instanceof HTMLElement ? element.innerText : (element.textContent ?? '');
  return text.replace(/\s+/g, ' ').trim();
}

function textOf(element: Element): string {
  return fullTextOf(element).slice(0, MAX_TEXT);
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

/** A window with its own constructors (`Image`, `XMLSerializer`), so a test can stand them in. */
type PageWindow = Window & typeof globalThis;

interface Crop {
  png: string;
  width: number;
  height: number;
  thumbnail: string;
}

type CropResult = { crop: Crop } | { failure: string };

const failed = (failure: string): CropResult => ({ failure: failure.slice(0, MAX_FAILURE) });

/** The element's text, outer HTML and styles now, each cut to its bound with a flag saying so. */
function detailOf(window: Window, element: Element) {
  const text = fullTextOf(element);
  const html = element.outerHTML;
  return {
    text: text.slice(0, MAX_DETAIL_TEXT),
    textCut: text.length > MAX_DETAIL_TEXT,
    html: html.slice(0, MAX_HTML),
    htmlCut: html.length > MAX_HTML,
    styles: stylesOf(window, element),
  };
}

/** Every computed style of `element` as one inline style. */
function inlineStyle(window: PageWindow, element: Element): string {
  const computed = window.getComputedStyle(element);
  const parts: string[] = [];
  for (let at = 0; at < computed.length; at += 1) {
    const name = computed.item(at);
    parts.push(`${name}:${computed.getPropertyValue(name)}`);
  }
  return parts.join(';');
}

/** A same-origin image that has loaded, as a data URL; null for any other image. */
function imageData(window: PageWindow, image: HTMLImageElement): string | null {
  try {
    if (!image.complete || image.naturalWidth === 0) return null;
    if (
      new URL(image.currentSrc || image.src, window.location.href).origin !== window.location.origin
    ) {
      return null;
    }
    // A huge image is scaled down before any canvas of its size exists.
    const area = image.naturalWidth * image.naturalHeight;
    const factor = Math.min(1, Math.sqrt(CROP_IMAGE_MAX_PIXELS / area));
    const width = Math.max(1, Math.floor(image.naturalWidth * factor));
    const height = Math.max(1, Math.floor(image.naturalHeight * factor));
    const canvas = window.document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context === null) return null;
    context.drawImage(image, 0, 0, width, height);
    const data = canvas.toDataURL('image/png');
    return data.length <= CROP_IMAGE_MAX_CHARS ? data : null;
  } catch {
    return null;
  }
}

/**
 * A copy of the element for the crop: every computed style inline, no scripts, same-origin
 * images inlined (an SVG image cannot load anything), and the outer box pinned to its size. Null
 * when the inline styles alone would pass `CROP_MAX_MARKUP`.
 */
function copyFor(
  window: PageWindow,
  element: Element,
  width: number,
  height: number,
): Element | null {
  const copy = element.cloneNode(true) as Element;
  const originals = [element, ...element.querySelectorAll('*')];
  const copies = [copy, ...copy.querySelectorAll('*')];
  let images = 0;
  // The inline styles are most of the copy; past the cap the copy is dropped, not built further.
  let length = 0;
  for (const [at, original] of originals.entries()) {
    const target = copies[at];
    if (target === undefined) continue;
    const style = inlineStyle(window, original);
    length += style.length;
    if (length > CROP_MAX_MARKUP) return null;
    target.setAttribute('style', style);
    if (original instanceof window.HTMLImageElement) {
      const data = images < CROP_MAX_IMAGES ? imageData(window, original) : null;
      images += 1;
      target.removeAttribute('srcset');
      if (data === null) target.removeAttribute('src');
      else target.setAttribute('src', data);
    }
  }
  for (const script of copy.querySelectorAll('script')) script.remove();
  if (copy.localName === 'script') copy.textContent = '';
  const box = copy as Element & { style?: CSSStyleDeclaration };
  if (box.style !== undefined) {
    Object.assign(box.style, {
      margin: '0',
      position: 'relative',
      inset: 'auto',
      transform: 'none',
      boxSizing: 'border-box',
      width: `${String(width)}px`,
      height: `${String(height)}px`,
    });
    if (box.style.display === 'inline') box.style.display = 'inline-block';
  }
  return copy;
}

/**
 * The colour behind the element: the nearest ancestor's non-transparent background, so the crop
 * keeps the element's own rounded corners and shadows against what the page shows around it.
 */
function backdropOf(window: PageWindow, element: Element): string {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    const color = window.getComputedStyle(node).backgroundColor;
    if (color !== '' && color !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(color)) return color;
  }
  return '#ffffff';
}

function loadImage(window: PageWindow, src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    const timer = window.setTimeout(() => {
      reject(new Error('The crop took too long to draw.'));
    }, CROP_LOAD_MS);
    image.onload = () => {
      window.clearTimeout(timer);
      resolve(image);
    };
    image.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error('The page could not draw the crop.'));
    };
    image.src = src;
  });
}

/** Draws `source` scaled into a new canvas of the given size and returns it as a PNG data URL. */
function drawn(
  window: PageWindow,
  source: CanvasImageSource,
  width: number,
  height: number,
  backdrop: string | null,
): string {
  const canvas = window.document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('This page cannot draw the crop.');
  if (backdrop !== null) {
    context.fillStyle = backdrop;
    context.fillRect(0, 0, width, height);
  }
  context.drawImage(source, 0, 0, width, height);
  try {
    return canvas.toDataURL('image/png');
  } catch {
    // The browser counts the canvas as tainted; the request then goes without the crop.
    throw new Error('This browser does not let the page read its own crop.');
  }
}

/** The size that fits `width` by `height` into `edge` pixels a side at `scale`, at least 1 px. */
function fitted(width: number, height: number, edge: number, scale: number) {
  const factor = Math.min(scale, edge / Math.max(width, height));
  return {
    width: Math.max(1, Math.min(edge, Math.round(width * factor))),
    height: Math.max(1, Math.min(edge, Math.round(height * factor))),
  };
}

/** Paints a crop of the element, or says why it could not. Never throws. */
async function cropOf(window: PageWindow, element: Element): Promise<CropResult> {
  try {
    const box = element.getBoundingClientRect();
    const width = Math.ceil(box.width);
    const height = Math.ceil(box.height);
    if (width < 1 || height < 1) return failed('The element has no size on this page.');
    if (element.querySelectorAll('*').length + 1 > CROP_MAX_ELEMENTS) {
      return failed('The element holds too many others to crop.');
    }
    const copy = copyFor(window, element, width, height);
    if (copy === null) return failed('The element is too detailed to crop.');
    const markup = new window.XMLSerializer().serializeToString(copy);
    if (markup.length > CROP_MAX_MARKUP) return failed('The element is too detailed to crop.');
    // Sharp on a dense screen, smaller when the PNG would be too large. The SVG is drawn at the
    // first size, so the browser rasterises the text at that resolution, not at 1x.
    let scale = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    const first = fitted(width, height, CROP_MAX_EDGE, scale);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${String(first.width)}" height="${String(first.height)}" viewBox="0 0 ${String(width)} ${String(height)}">` +
      `<foreignObject x="0" y="0" width="100%" height="100%">${markup}</foreignObject></svg>`;
    const image = await loadImage(
      window,
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    );
    const backdrop = backdropOf(window, element);
    for (let tries = 0; tries < 4; tries += 1) {
      const size = fitted(width, height, CROP_MAX_EDGE, scale);
      const png = drawn(window, image, size.width, size.height, backdrop);
      if (png.length <= CROP_MAX_CHARS) {
        const small = fitted(width, height, THUMBNAIL_MAX_EDGE, 1);
        const thumbnail = drawn(window, image, small.width, small.height, backdrop);
        if (thumbnail.length > THUMBNAIL_MAX_CHARS) return failed('The crop is too detailed.');
        return { crop: { png, width: size.width, height: size.height, thumbnail } };
      }
      scale /= 2;
    }
    return failed('The crop is too large to send.');
  } catch (error) {
    return failed(
      error instanceof Error && error.message !== ''
        ? error.message
        : 'The page could not draw the crop.',
    );
  }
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
  /** Whether selecting is on; the studio says so with `mode`, and it starts off. */
  let selecting = false;
  let target: Target | null = null;
  let lastReport = '';
  let frame: number | null = null;
  let pins: Target[] = [];
  let lastPins = '';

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

  const reportPins = (): void => {
    if (pins.length === 0) return;
    const rects = pins.map(({ stamp, index }) => {
      const element = withStamp(document, stamp)[index] ?? null;
      return { stamp, index, rect: element === null ? null : rectOf(element) };
    });
    const key = JSON.stringify(rects);
    if (key === lastPins) return;
    lastPins = key;
    post({ type: 'pinRects', pins: rects });
  };

  const report = (): void => {
    frame = null;
    reportPins();
    if (target === null) return;
    const element = withStamp(document, target.stamp)[target.index] ?? null;
    const rect = element === null ? null : rectOf(element);
    const text = element === null ? '' : textOf(element);
    const key = JSON.stringify([target, rect, text]);
    if (key === lastReport) return;
    lastReport = key;
    post({ type: 'rect', stamp: target.stamp, index: target.index, rect, text });
  };
  /** Answers a capture: the element's detail and crop now, or a null element when it is gone. */
  const capture = async (id: string, stamp: string, index: number): Promise<void> => {
    const element = withStamp(document, stamp)[index] ?? null;
    if (element === null) {
      post({ type: 'captured', id, stamp, index, element: null, crop: null, cropFailure: null });
      return;
    }
    const detail = detailOf(window, element);
    const result = await cropOf(window as PageWindow, element);
    post({
      type: 'captured',
      id,
      stamp,
      index,
      element: detail,
      crop: 'crop' in result ? result.crop : null,
      cropFailure: 'failure' in result ? result.failure : null,
    });
  };
  const schedule = (): void => {
    if ((target === null && pins.length === 0) || frame !== null) return;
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
      id?: unknown;
    };
    if (message.frisket !== VERSION) return;
    if (message.type === 'hello') {
      // The first hello from a studio origin pins it; any other hello is ignored.
      if (studio === null && studios.includes(event.origin)) studio = event.origin;
      // The pinned studio is told which protocol this overlay speaks, so it knows `mode` works.
      if (event.origin === studio) post({ type: 'ready', protocol: PROTOCOL });
      return;
    }
    if (event.origin !== studio) return;
    if (message.type === 'mode') {
      const { select } = message as { select?: unknown };
      if (typeof select !== 'boolean') return;
      selecting = select;
      if (!selecting) {
        // Back to the plain page: no outline and no selection to report.
        hover.style.display = 'none';
        target = null;
        lastReport = '';
      }
      return;
    }
    if (message.type === 'view') {
      const { scale } = message;
      if (typeof scale !== 'number' || !(scale >= MIN_SCALE && scale <= MAX_SCALE)) return;
      // The frame's paint is scaled by the studio: keep the outline visible on screen.
      const width = `${String(round(HOVER_WIDTH / scale))}px`;
      hover.style.borderWidth = width;
      hover.style.outlineWidth = width;
      return;
    }
    if (message.type === 'capture') {
      const { id, stamp, index } = message;
      if (
        typeof id === 'string' &&
        CAPTURE_ID.test(id) &&
        typeof stamp === 'string' &&
        stamp.length <= MAX_STAMP &&
        typeof index === 'number' &&
        Number.isInteger(index) &&
        index >= 0 &&
        index <= MAX_INDEX
      ) {
        void capture(id, stamp, index);
      }
      return;
    }
    if (message.type === 'pins') {
      const list = (message as { pins?: unknown }).pins;
      if (!Array.isArray(list) || list.length > MAX_PINS) return;
      const next: Target[] = [];
      for (const item of list as unknown[]) {
        const { stamp, index } = (item ?? {}) as { stamp?: unknown; index?: unknown };
        if (
          typeof stamp !== 'string' ||
          stamp.length === 0 ||
          stamp.length > MAX_STAMP ||
          typeof index !== 'number' ||
          !Number.isInteger(index) ||
          index < 0 ||
          index > MAX_INDEX
        ) {
          return;
        }
        next.push({ stamp, index });
      }
      pins = next;
      // A new list is always answered, even when the rects are the same as before.
      lastPins = '';
      if (pins.length === 0) post({ type: 'pinRects', pins: [] });
      else if (frame === null) frame = window.requestAnimationFrame(report);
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
    const element = studio === null || !selecting ? null : stampedFrom(event.target);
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
    if (studio === null || !selecting) return;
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
