import { describe, expect, it } from 'vitest';

import { detectToolchain, parseVersion, type RunVersion } from './detect.ts';

describe('parseVersion', () => {
  it.each([
    ['v22.1.0\n', '22.1.0'],
    ['1.3.5\n', '1.3.5'],
    ['git version 2.45.1.windows.1\n', '2.45.1'],
    ['nothing here', undefined],
  ])('reads %j', (output, expected) => {
    expect(parseVersion(output)).toBe(expected);
  });
});

describe('detectToolchain', () => {
  it('reports installed tools with versions and missing ones without', async () => {
    const run: RunVersion = (tool) =>
      Promise.resolve(
        tool === 'node' ? 'v22.1.0\n' : tool === 'git' ? 'git version 2.45.1\n' : null,
      );
    expect(await detectToolchain(run)).toEqual([
      { toolId: 'node', displayName: 'Node', installed: true, version: '22.1.0' },
      { toolId: 'bun', displayName: 'Bun', installed: false },
      { toolId: 'git', displayName: 'Git', installed: true, version: '2.45.1' },
    ]);
  });

  it('counts a tool whose check throws as missing', async () => {
    const run: RunVersion = () => Promise.reject(new Error('spawn failed'));
    const tools = await detectToolchain(run);
    expect(tools.every((tool) => !tool.installed)).toBe(true);
  });

  it('keeps a tool that answered without a readable version as installed', async () => {
    const tools = await detectToolchain(() => Promise.resolve('ok'));
    expect(tools[0]).toEqual({ toolId: 'node', displayName: 'Node', installed: true });
  });

  it('finds git on a real machine without throwing', async () => {
    const tools = await detectToolchain();
    expect(tools.map((tool) => tool.toolId)).toEqual(['node', 'bun', 'git']);
  });
});
