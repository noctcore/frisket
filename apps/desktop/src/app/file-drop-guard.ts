/** The attribute set on the page while a file is dragged over the window. */
export const FILE_DRAG_ATTRIBUTE = 'data-file-drag';

const carriesFiles = (event: DragEvent): boolean =>
  event.dataTransfer?.types.includes('Files') === true;

/**
 * Keeps a dragged file from doing what the webview does by default (opening it in the window,
 * which leaves the app). A drop zone says it takes the drag by cancelling the event, and the
 * React handlers run before these listeners on the page, so a cancelled event is left alone;
 * every other file drag is refused (the cursor shows it) and its drop is cancelled.
 *
 * While a file is over the window the page also carries `data-file-drag`, and its CSS stops
 * frames from taking pointer events: a drop inside a frame goes to the page shown in it, not to
 * the app, so for the length of the drag the frames let the drag through to the app.
 */
export function guardFileDrops(target: Document = document): () => void {
  const root = target.documentElement;
  const over = (event: DragEvent) => {
    if (!carriesFiles(event)) return;
    root.setAttribute(FILE_DRAG_ATTRIBUTE, '');
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'none';
  };
  const end = () => {
    root.removeAttribute(FILE_DRAG_ATTRIBUTE);
  };
  const drop = (event: DragEvent) => {
    end();
    if (carriesFiles(event)) event.preventDefault();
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
