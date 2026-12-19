import type { SidecarClient } from '../../lib/sidecar-client.ts';

/**
 * Who holds a project's dev server open. The workspace takes a lease when it mounts and gives it
 * back when it unmounts; the server starts on the first lease and stops when the last one goes.
 * The stop waits one task, so a remount in the same tick (React's development double mount, or a
 * move between two screens that both show proofs) keeps the server instead of sending a stop and
 * a start that would race in the sidecar. When the sidecar restarts, every held server is started
 * again, since its process went down with the old sidecar. App close needs nothing here: the
 * sidecar stops every server on shutdown.
 */
export class DevServerLeases {
  private readonly client: SidecarClient;
  private readonly counts = new Map<string, number>();
  private readonly stops = new Map<string, ReturnType<typeof setTimeout>>();
  private unsubscribe: (() => void) | null = null;
  private sidecarDown = false;

  constructor(client: SidecarClient) {
    this.client = client;
  }

  /** Hold the project's server open; returns the release. */
  acquire(projectId: string, onError: (error: unknown) => void): () => void {
    const count = this.counts.get(projectId) ?? 0;
    this.counts.set(projectId, count + 1);
    const pendingStop = this.stops.get(projectId);
    if (pendingStop !== undefined) {
      clearTimeout(pendingStop);
      this.stops.delete(projectId);
    } else if (count === 0) {
      this.client.request('devserver.start', { projectId }).catch(onError);
    }
    this.watchSidecar();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.release(projectId);
    };
  }

  /**
   * Start the server again (after a failure), keeping the lease. The start is skipped when every
   * lease was given back while the stop ran, so a server nobody holds is never left running.
   */
  restart(projectId: string): Promise<unknown> {
    return this.client
      .request('devserver.stop', { projectId })
      .then(() =>
        this.counts.has(projectId)
          ? this.client.request('devserver.start', { projectId })
          : undefined,
      );
  }

  private release(projectId: string): void {
    const count = (this.counts.get(projectId) ?? 1) - 1;
    if (count > 0) {
      this.counts.set(projectId, count);
      return;
    }
    this.counts.delete(projectId);
    this.stops.set(
      projectId,
      setTimeout(() => {
        this.stops.delete(projectId);
        // The server may already be gone with its sidecar; nothing to show for a failed stop.
        this.client.request('devserver.stop', { projectId }).catch(() => undefined);
      }, 0),
    );
  }

  private watchSidecar(): void {
    if (this.unsubscribe !== null) return;
    this.unsubscribe = this.client.subscribe((message) => {
      if (message.kind !== 'status') return;
      if (message.status.state !== 'ready') {
        this.sidecarDown = true;
        return;
      }
      if (!this.sidecarDown) return;
      this.sidecarDown = false;
      for (const projectId of this.counts.keys()) {
        this.client.request('devserver.start', { projectId }).catch(() => undefined);
      }
    });
  }
}

const byClient = new WeakMap<SidecarClient, DevServerLeases>();

/** The one lease book per sidecar client. */
export function devServerLeases(client: SidecarClient): DevServerLeases {
  let leases = byClient.get(client);
  if (leases === undefined) {
    leases = new DevServerLeases(client);
    byClient.set(client, leases);
  }
  return leases;
}
