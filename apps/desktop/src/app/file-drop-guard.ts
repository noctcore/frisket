/** The attribute set on the page while anything (a file, a link, text) is dragged over it. */
export const DRAG_ATTRIBUTE = 'data-drag';

/** Input types that take typed text, so a dropped text or link belongs to them. */
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'email', 'password', 'number', 'tel']);

const takesText = (element: Element): boolean => {
  if (element instanceof HTMLTextAreaElement) return !element.disabled && !element.readOnly;
  if (element instanceof HTMLInputElement) {
    return TEXT_INPUT_TYPES.has(element.type) && !element.disabled && !element.readOnly;
  }
  return element.matches('[contenteditable]:not([contenteditable="false"])');
};

/** A field that takes typed text takes a dropped text or link itself, so the guard leaves it alone. */
const inEditable = (event: DragEvent): boolean => {
  const from = event.target instanceof Element ? event.target : null;
  for (let el = from; el !== null; el = el.parentElement) {
    if (takesText(el)) return true;
  }
  return false;
};

/** A drag that stops sending dragover (it left the window) clears the mark after this. */
export const DRAG_IDLE_MS = 300;

/**
 * Keeps a drag from doing what the webview does by default: opening a dropped file or a dragged
 * link in the window, which leaves the app. A drop zone says it takes the drag by cancelling the
 * event, and the React handlers run before these listeners on the page, so a cancelled event is
 * left alone, and so is a drop into an editable field; every other drag (a file, a link, an
 * address) is refused (the cursor shows it) and its drop is cancelled.
 *
 * While anything is dragged over the window the page also carries `data-drag`, and its CSS stops
 * frames from taking pointer events: a drop inside a frame goes to the page shown in it, not to
 * the app, so for the length of the drag the frames let the drag through to the app. The mark
 * ends on drop, dragend, a leave past the window's edge, or 300 ms with no dragover.
 */
export function guardFileDrops(target: Document = document): () => void {
  const root = target.documentElement;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const end = () => {
    clearTimeout(idle);
    idle = undefined;
    root.removeAttribute(DRAG_ATTRIBUTE);
  };
  const over = (event: DragEvent) => {
    root.setAttribute(DRAG_ATTRIBUTE, '');
    clearTimeout(idle);
    idle = setTimeout(end, DRAG_IDLE_MS);
    if (event.defaultPrevented || inEditable(event)) return;
    event.preventDefault();
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'none';
  };
  const drop = (event: DragEvent) => {
    end();
    if (!event.defaultPrevented && !inEditable(event)) event.preventDefault();
  };
  const leave = (event: DragEvent) => {
    // Only a drag that has left the window ends here: a leave inside it (onto a frame, which
    // sends no related target) must keep the frames out of the way.
    const view = target.defaultView;
    if (view === null) return;
    const outside =
      event.clientX <= 0 ||
      event.clientY <= 0 ||
      event.clientX >= view.innerWidth ||
      event.clientY >= view.innerHeight;
    if (outside) end();
  };
  target.addEventListener('dragenter', over);
  target.addEventListener('dragover', over);
  target.addEventListener('drop', drop);
  target.addEventListener('dragleave', leave);
  target.addEventListener('dragend', end);
  return () => {
    target.removeEventListener('dragenter', over);
    target.removeEventListener('dragover', over);
    target.removeEventListener('drop', drop);
    target.removeEventListener('dragleave', leave);
    target.removeEventListener('dragend', end);
    end();
  };
}
