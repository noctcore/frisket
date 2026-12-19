import type { DevServerStatus } from '@frisket/contracts';

/** The only host a proof frame may load: the loopback address the sidecar binds dev servers to. */
export const PROOF_HOST = '127.0.0.1';

/**
 * The address the proof frames load, or null when the dev server is not running or reports an
 * address that is not its own loopback server. Only `http://127.0.0.1:<port>/` with the port the
 * supervisor picked passes: no other host (not even `localhost`, which can resolve elsewhere), no
 * credentials, path, query or fragment. The returned string is rebuilt from the checked parts,
 * never the reported one, so nothing else in it can reach the frame.
 */
export function proofOrigin(status: DevServerStatus): string | null {
  if (status.state !== 'running' || status.url === null || status.port === null) return null;
  let url: URL;
  try {
    url = new URL(status.url);
  } catch {
    return null;
  }
  const port = String(status.port);
  const own =
    url.protocol === 'http:' &&
    url.hostname === PROOF_HOST &&
    url.port === port &&
    url.username === '' &&
    url.password === '' &&
    url.pathname === '/' &&
    url.search === '' &&
    url.hash === '';
  return own ? `http://${PROOF_HOST}:${port}/` : null;
}

/**
 * The frame's sandbox. `allow-scripts` runs the page and its hot reload client.
 * `allow-same-origin` keeps the page on its own origin (the dev server's port), which Vite needs
 * to load its modules and open its hot reload socket; it does not give the page the shell's
 * origin, because the shell is served from another origin, so the two tokens together cannot
 * lift the sandbox from inside. A later overlay talks to the shell with `postMessage`, which
 * needs no token. Left out on purpose: top navigation, popups, modals, forms, downloads and
 * pointer lock, so a page cannot leave its frame or open windows.
 */
export const PROOF_SANDBOX = 'allow-scripts allow-same-origin';
