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
 * fail natively. Pass only constant, bundled URLs, never model or sidecar output.
 */
export async function openExternal(url: string): Promise<void> {
  if (!isHttpsUrl(url)) {
    throw new Error('openExternal only opens https URLs');
  }
  await openUrl(new URL(url).href);
}
