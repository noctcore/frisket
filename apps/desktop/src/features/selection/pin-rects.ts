import type { ProofPinRectsMessage, ProofRect } from '@frisket/contracts';

/** The key of one pinned element: its instance index and stamp. */
export const pinKey = (stamp: string, index: number): string => `${String(index)}:${stamp}`;

/** Where each proof shows each pinned element: by device, then by {@link pinKey}. */
export type PinRects = ReadonlyMap<string, ReadonlyMap<string, ProofRect | null>>;

const EMPTY: PinRects = new Map();

function sameRects(
  before: ReadonlyMap<string, ProofRect | null> | undefined,
  after: ReadonlyMap<string, ProofRect | null>,
): boolean {
  if (before?.size !== after.size) return false;
  for (const [key, rect] of after) {
    const old = before.get(key);
    if (old === undefined) return false;
    if (old === null || rect === null) {
      if (old !== rect) return false;
    } else if (
      old.x !== rect.x ||
      old.y !== rect.y ||
      old.width !== rect.width ||
      old.height !== rect.height
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Where the proofs show the elements comments are pinned to, from each frame's `pinRects`
 * answers. A proof that has not answered has no entry; a reloaded or hidden proof's answer is
 * dropped until it answers again, like the selection's.
 */
export class PinRectsStore {
  private state: PinRects = EMPTY;
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): PinRects => this.state;

  /** A frame's answer replaces what it said before. */
  report(device: string, message: ProofPinRectsMessage): void {
    const rects = new Map(message.pins.map((pin) => [pinKey(pin.stamp, pin.index), pin.rect]));
    // A frame repeats its answer while it scrolls; the same answer changes nothing to draw.
    if (sameRects(this.state.get(device), rects)) return;
    const next = new Map(this.state);
    next.set(device, rects);
    this.set(next);
  }

  /** A proof that reloaded: its answer no longer counts until it answers again. */
  forget(device: string): void {
    if (!this.state.has(device)) return;
    const next = new Map(this.state);
    next.delete(device);
    this.set(next);
  }

  /** Only the shown proofs count. */
  keepShown(devices: readonly string[]): void {
    if ([...this.state.keys()].every((device) => devices.includes(device))) return;
    this.set(new Map([...this.state].filter(([device]) => devices.includes(device))));
  }

  clear(): void {
    if (this.state !== EMPTY) this.set(EMPTY);
  }

  private set(state: PinRects): void {
    this.state = state;
    for (const listener of [...this.listeners]) listener();
  }
}

/** The app's pin rects. The workspace clears them when its project closes. */
export const pinRectsStore = new PinRectsStore();

/**
 * Where a pinned element is now: `shown` when a proof that answered has it, `orphaned` when every
 * proof that answered has no element with its stamp, `unknown` while no proof has answered.
 */
export function pinPlace(rects: PinRects, key: string): 'shown' | 'orphaned' | 'unknown' {
  let answered = false;
  for (const device of rects.values()) {
    const rect = device.get(key);
    if (rect === undefined) continue;
    if (rect !== null) return 'shown';
    answered = true;
  }
  return answered ? 'orphaned' : 'unknown';
}
