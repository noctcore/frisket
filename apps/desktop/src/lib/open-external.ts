import { openUrl } from '@tauri-apps/plugin-opener';

/** True only for absolute https URLs; every other scheme and every file path is refused. */
export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Open a link in the system browser. The native capability allows https only, and so does this
 * guard. The plugin gets the parsed, normalised URL, not the input: the native scope is a
 * case-sensitive `https://*` glob, so `HTTPS://x` or ` https://x` would pass this guard and then
 * fail natively. Pass constant, bundled URLs, or a link the person clicked in an agent reply (the
 * reply renderer draws such a link as text with the link role and no address in the page, shows
 * its host and full address, and calls this only on that click or Enter); never open model or
 * sidecar output on its own.
 */
export async function openExternal(url: string): Promise<void> {
  if (!isHttpsUrl(url)) {
    throw new Error('openExternal only opens https URLs');
  }
  await openUrl(new URL(url).href);
}
