import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

/** The bundle identifier in `tauri.conf.json`; Tauri names the app config dir after it. */
export const APP_IDENTIFIER = 'dev.noctcore.frisket';

/** Overrides the config dir, for tests, the dev bridge, or a shell that passes it at spawn. */
export const CONFIG_DIR_ENV = 'FRISKET_CONFIG_DIR';

export interface ConfigDirInput {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
}

const nonEmpty = (value: string | undefined): value is string =>
  value !== undefined && value.length > 0;

/**
 * The app config dir, resolved the way Tauri's `app_config_dir` does it, so the shell and the
 * sidecar agree without the shell passing it:
 *
 * - macOS: `~/Library/Application Support/<identifier>`
 * - Windows: `%APPDATA%\<identifier>` (the roaming profile)
 * - Linux and others: `$XDG_CONFIG_HOME/<identifier>`, else `~/.config/<identifier>`
 *
 * `FRISKET_CONFIG_DIR` wins when set.
 */
export function appConfigDir(input: ConfigDirInput): string {
  const { platform, env, home } = input;
  const override = env[CONFIG_DIR_ENV];
  if (nonEmpty(override)) return override;
  if (platform === 'darwin') {
    return posix.join(home, 'Library', 'Application Support', APP_IDENTIFIER);
  }
  if (platform === 'win32') {
    const roaming = nonEmpty(env.APPDATA) ? env.APPDATA : win32.join(home, 'AppData', 'Roaming');
    return win32.join(roaming, APP_IDENTIFIER);
  }
  // The XDG spec says a relative XDG_CONFIG_HOME is invalid and must be ignored.
  const xdg = env.XDG_CONFIG_HOME;
  const base = nonEmpty(xdg) && posix.isAbsolute(xdg) ? xdg : posix.join(home, '.config');
  return posix.join(base, APP_IDENTIFIER);
}

/** The config dir for this process. */
export function currentAppConfigDir(): string {
  return appConfigDir({ platform: process.platform, env: process.env, home: homedir() });
}
