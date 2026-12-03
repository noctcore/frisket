/**
 * Whether the boot check (CLI detection and settings) has run in this window. Every route but
 * the start route waits for it, so a reload on `#/home` or a project cannot skip the check that
 * the CLI is usable and setup has run. One per router, kept in the router context.
 */
export class BootGate {
  private done = false;

  get isDone(): boolean {
    return this.done;
  }

  markDone(): void {
    this.done = true;
  }
}

/**
 * The path the start route was asked to return to: an in-app path only (one leading slash), so a
 * crafted `next` can never point the window somewhere else. The start route itself is not a
 * destination. Tabs and newlines are dropped first, as a URL parser drops them, so `/\t/evil.com`
 * is judged as the `//evil.com` it becomes.
 */
export function safeNext(next: unknown): string | undefined {
  if (typeof next !== 'string') return undefined;
  const path = next.replace(/[\t\n\r]/g, '');
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return undefined;
  return path === '/' ? undefined : path;
}
