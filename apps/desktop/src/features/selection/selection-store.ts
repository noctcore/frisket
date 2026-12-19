import type {
  ProofRect,
  ProofRectMessage,
  ProofSelectMessage,
  ProofStyle,
} from '@frisket/contracts';
import { parseSourceStamp, type SourceStamp, stampProjectPath } from '@frisket/core';

/** The element picked in a proof: where its source is and what it showed when it was picked. */
export interface Selection {
  /** The raw stamp, as the frames know it. */
  readonly stamp: string;
  /** Which of the elements with this stamp (a list renders one source line many times). */
  readonly index: number;
  /** The stamp read by the shared parser: the file relative to the app folder, line and column. */
  readonly source: SourceStamp;
  /** The file as a project path (`app/src/...`), the only form that reaches `projects.readFile`. */
  readonly path: string;
  readonly tag: string;
  readonly component: string | null;
  readonly text: string;
  readonly styles: readonly ProofStyle[];
  /** The device whose proof was clicked. */
  readonly device: string;
}

export interface SelectionState {
  readonly selection: Selection | null;
  /**
   * Where each proof shows the selected element now, by device id: a rect, or null when that
   * proof has no element with the stamp. A proof that has not answered yet has no entry.
   */
  readonly rects: ReadonlyMap<string, ProofRect | null>;
}

/** The stamp's source and project path, or null when the stamp is malformed or unsafe. */
export function stampTarget(stamp: string): { source: SourceStamp; path: string } | null {
  const source = parseSourceStamp(stamp);
  const segments = source === null ? null : stampProjectPath(source);
  return source === null || segments === null ? null : { source, path: segments.join('/') };
}

const EMPTY: SelectionState = { selection: null, rects: new Map() };

/**
 * The selection: the one place the inspector, the proofs and the agent read what is selected.
 * It survives a hot reload while a proof still has the stamp and clears once no proof that
 * answered has it any more.
 */
export class SelectionStore {
  private state: SelectionState = EMPTY;
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): SelectionState => this.state;

  /** A click in a proof. Returns false (and changes nothing) for a stamp that is not safe. */
  select(device: string, message: ProofSelectMessage): boolean {
    const target = stampTarget(message.stamp);
    if (target === null) return false;
    this.set({
      selection: {
        stamp: message.stamp,
        index: message.index,
        source: target.source,
        path: target.path,
        tag: message.tag,
        component: message.component,
        text: message.text,
        styles: message.styles,
        device,
      },
      rects: new Map([[device, message.rect]]),
    });
    return true;
  }

  /** A proof's answer about the selected element; answers about an older selection are dropped. */
  reportRect(device: string, message: ProofRectMessage): void {
    const { selection } = this.state;
    if (selection?.stamp !== message.stamp || selection.index !== message.index) return;
    const rects = new Map(this.state.rects);
    rects.set(device, message.rect);
    if ([...rects.values()].every((rect) => rect === null)) {
      this.clear();
      return;
    }
    // The picked proof's answer also carries the element's text, which a hot reload can change.
    const text =
      device === selection.device && message.rect !== null ? message.text : selection.text;
    this.set({ selection: text === selection.text ? selection : { ...selection, text }, rects });
  }

  /** A proof that left the canvas (hidden, moved or reloaded) no longer counts. */
  forget(device: string): void {
    if (!this.state.rects.has(device)) return;
    const rects = new Map(this.state.rects);
    rects.delete(device);
    this.set({ ...this.state, rects });
  }

  clear(): void {
    if (this.state !== EMPTY) this.set(EMPTY);
  }

  private set(state: SelectionState): void {
    this.state = state;
    for (const listener of [...this.listeners]) listener();
  }
}

/** The app's selection. The workspace clears it when its project closes. */
export const selectionStore = new SelectionStore();
