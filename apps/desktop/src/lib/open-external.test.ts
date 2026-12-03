import { beforeEach, describe, expect, it, vi } from 'vitest';

const openUrl = vi.fn(() => Promise.resolve());
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl }));

const { isHttpsUrl, openExternal } = await import('./open-external');

describe('openExternal', () => {
  beforeEach(() => openUrl.mockClear());

  it('opens an https url through the plugin', async () => {
    await openExternal('https://frisket.dev/docs?x=1');
    expect(openUrl).toHaveBeenCalledWith('https://frisket.dev/docs?x=1');
  });

  it.each([
    'http://example.com',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'mailto:a@b.co',
    'data:text/html,hi',
    '/etc/passwd',
    'C:\\Windows\\system32',
    '//example.com',
    'example.com',
    '',
  ])('refuses %j without calling the plugin', async (value) => {
    await expect(openExternal(value)).rejects.toThrow('https');
    expect(openUrl).not.toHaveBeenCalled();
  });

  it('treats the scheme case-insensitively', () => {
    expect(isHttpsUrl('HTTPS://example.com')).toBe(true);
  });
});
