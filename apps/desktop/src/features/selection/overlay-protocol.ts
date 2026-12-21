/** Which proofs run the current overlay, and which run an older copy of it. */
export interface OverlayProtocolState {
  /** Devices whose overlay answered hello with a `ready`: it knows the `mode` message. */
  readonly current: ReadonlySet<string>;
  /** Devices that sent a selection without ever saying `ready`: an older overlay, which always selects. */
  readonly legacy: ReadonlySet<string>;
}

const NONE: OverlayProtocolState = { current: new Set(), legacy: new Set() };

/**
 * What each proof's overlay has said about itself. An overlay that answers hello says it is
 * current. An older copy never answers but selects on its first click, so a proof that sends a
 * selection without ever saying `ready` is legacy: the shell keeps hearing it and offers to update
 * the script. A frame that never selects (a page the person navigated to, an error page) is never
 * marked, so it never shows the notice.
 */
export class OverlayProtocolStore {
  private state: OverlayProtocolState = NONE;
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): OverlayProtocolState => this.state;

  /** The proof's overlay answered hello. */
  markCurrent(device: string): void {
    if (this.state.current.has(device) && !this.state.legacy.has(device)) return;
    const legacy = new Set(this.state.legacy);
    legacy.delete(device);
    this.set({ current: new Set(this.state.current).add(device), legacy });
  }

  /** The proof sent a selection without saying `ready` first. */
  markLegacy(device: string): void {
    if (this.state.current.has(device) || this.state.legacy.has(device)) return;
    this.set({ current: this.state.current, legacy: new Set(this.state.legacy).add(device) });
  }

  /** The proof is loading again: what it said before no longer counts. */
  reset(device: string): void {
    if (!this.state.current.has(device) && !this.state.legacy.has(device)) return;
    const current = new Set(this.state.current);
    const legacy = new Set(this.state.legacy);
    current.delete(device);
    legacy.delete(device);
    this.set({ current, legacy });
  }

  clear(): void {
    if (this.state !== NONE) this.set(NONE);
  }

  private set(state: OverlayProtocolState): void {
    this.state = state;
    for (const listener of [...this.listeners]) listener();
  }
}

/** The app's overlay protocol state. */
export const overlayProtocolStore = new OverlayProtocolStore();
