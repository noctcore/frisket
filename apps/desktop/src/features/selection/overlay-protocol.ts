/** Which proofs run the current overlay, and which run an older copy of it. */
export interface OverlayProtocolState {
  /** Devices whose overlay answered hello with a `ready`: it knows the `mode` message. */
  readonly current: ReadonlySet<string>;
  /** Devices that loaded and never answered: the project keeps the overlay it was made with. */
  readonly legacy: ReadonlySet<string>;
}

const NONE: OverlayProtocolState = { current: new Set(), legacy: new Set() };

/**
 * What each proof's overlay has said about itself. An overlay that never answers hello is an
 * older copy that always selects, so the shell leaves selection working for that proof and
 * offers to update the script.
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

  /** The proof loaded and its overlay did not answer in time. */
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

/** How long a loaded proof has to answer hello before its overlay counts as an older copy. */
export const OVERLAY_ANSWER_MS = 2_500;
