import { describe, expect, it } from 'vitest';

import { appConfigDir } from './config-dir.ts';

describe('appConfigDir', () => {
  it('uses Application Support on macOS', () => {
    expect(appConfigDir({ platform: 'darwin', env: {}, home: '/Users/me' })).toBe(
      '/Users/me/Library/Application Support/dev.noctcore.frisket',
    );
  });

  it('uses the roaming APPDATA on Windows', () => {
    expect(
      appConfigDir({
        platform: 'win32',
        env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' },
        home: 'C:\\Users\\me',
      }),
    ).toBe('C:\\Users\\me\\AppData\\Roaming\\dev.noctcore.frisket');
  });

  it('derives APPDATA from the home folder when it is missing on Windows', () => {
    expect(appConfigDir({ platform: 'win32', env: {}, home: 'C:\\Users\\me' })).toBe(
      'C:\\Users\\me\\AppData\\Roaming\\dev.noctcore.frisket',
    );
  });

  it('uses XDG_CONFIG_HOME on Linux, and ignores a relative one', () => {
    expect(
      appConfigDir({ platform: 'linux', env: { XDG_CONFIG_HOME: '/cfg' }, home: '/home/me' }),
    ).toBe('/cfg/dev.noctcore.frisket');
    expect(
      appConfigDir({ platform: 'linux', env: { XDG_CONFIG_HOME: 'cfg' }, home: '/home/me' }),
    ).toBe('/home/me/.config/dev.noctcore.frisket');
  });

  it('lets FRISKET_CONFIG_DIR win everywhere', () => {
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      expect(
        appConfigDir({ platform, env: { FRISKET_CONFIG_DIR: '/tmp/frisket' }, home: '/h' }),
      ).toBe('/tmp/frisket');
    }
  });
});
