import { openUrl } from '@tauri-apps/plugin-opener';

/** True only for absolute https URLs; every other scheme and every file path is refused. */
export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Open a link in the system browser. The native capability allows https only, and so does this guard. */
export async function openExternal(url: string): Promise<void> {
  if (!isHttpsUrl(url)) {
    throw new Error('openExternal only opens https URLs');
  }
  await openUrl(url);
}
