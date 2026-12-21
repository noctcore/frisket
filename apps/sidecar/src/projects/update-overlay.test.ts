import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bundledOverlayReader, updateProjectOverlay } from './update-overlay.ts';

const OLD = '// the overlay this project was made with\n';
const NEW = '// the bundled overlay\n';

let base: string;
let root: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'frisket-update-overlay-'));
  root = join(base, 'project');
  await mkdir(join(root, 'app', 'frisket'), { recursive: true });
  await writeFile(join(root, 'app', 'frisket', 'overlay.ts'), OLD);
  await writeFile(join(root, 'app', 'frisket', 'plugins.ts'), 'plugins stay\n');
  await writeFile(join(base, 'outside.ts'), 'not yours');
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const deps = { bundledOverlay: () => Promise.resolve(NEW) };
const codeOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'updated',
    (error: unknown) => (error as { code?: string }).code ?? 'unknown',
  );
const overlay = () => readFile(join(root, 'app', 'frisket', 'overlay.ts'), 'utf8');

describe('updateProjectOverlay', () => {
  it('replaces only the overlay with the bundled one', async () => {
    await updateProjectOverlay(root, deps);
    expect(await overlay()).toBe(NEW);
    expect(await readFile(join(root, 'app', 'frisket', 'plugins.ts'), 'utf8')).toBe(
      'plugins stay\n',
    );
  });

  it('refuses a project with no overlay file', async () => {
    await rm(join(root, 'app', 'frisket', 'overlay.ts'));
    expect(await codeOf(updateProjectOverlay(root, deps))).toBe('file-unavailable');
    await rm(join(root, 'app', 'frisket'), { recursive: true });
    expect(await codeOf(updateProjectOverlay(root, deps))).toBe('file-unavailable');
  });

  it('refuses a missing project folder', async () => {
    expect(await codeOf(updateProjectOverlay(join(base, 'gone'), deps))).toBe('folder-missing');
  });

  it('refuses an overlay that is a folder, not a plain file', async () => {
    await rm(join(root, 'app', 'frisket', 'overlay.ts'));
    await mkdir(join(root, 'app', 'frisket', 'overlay.ts'));
    expect(await codeOf(updateProjectOverlay(root, deps))).toBe('file-unavailable');
  });

  it('refuses a folder on the way that is a link out of the project', async () => {
    await rm(join(root, 'app', 'frisket'), { recursive: true });
    await mkdir(join(base, 'elsewhere'));
    await writeFile(join(base, 'elsewhere', 'overlay.ts'), OLD);
    await symlink(join(base, 'elsewhere'), join(root, 'app', 'frisket'), 'junction');
    expect(await codeOf(updateProjectOverlay(root, deps))).toBe('file-unavailable');
    expect(await readFile(join(base, 'elsewhere', 'overlay.ts'), 'utf8')).toBe(OLD);
  });

  // Creating a file symlink on Windows needs developer mode or an elevated shell.
  it.skipIf(process.platform === 'win32')('refuses an overlay that is a link', async () => {
    await rm(join(root, 'app', 'frisket', 'overlay.ts'));
    await symlink(join(base, 'outside.ts'), join(root, 'app', 'frisket', 'overlay.ts'));
    expect(await codeOf(updateProjectOverlay(root, deps))).toBe('file-unavailable');
    expect(await readFile(join(base, 'outside.ts'), 'utf8')).toBe('not yours');
  });

  it('refuses an overlay with another hard link, which may be a file outside the project', async () => {
    await link(join(root, 'app', 'frisket', 'overlay.ts'), join(base, 'second-name.ts'));
    expect(await codeOf(updateProjectOverlay(root, deps))).toBe('file-unavailable');
    expect(await overlay()).toBe(OLD);
  });

  it('refuses when a folder on the way changes between the check and the write', async () => {
    let reads = 0;
    const swapping = {
      bundledOverlay: async () => {
        reads += 1;
        // The folder is swapped for a link to somewhere else while the bundled text is read.
        await rm(join(root, 'app', 'frisket'), { recursive: true });
        await mkdir(join(base, 'elsewhere'));
        await writeFile(join(base, 'elsewhere', 'overlay.ts'), OLD);
        await symlink(join(base, 'elsewhere'), join(root, 'app', 'frisket'), 'junction');
        return NEW;
      },
    };
    expect(await codeOf(updateProjectOverlay(root, swapping))).toBe('file-unavailable');
    expect(reads).toBe(1);
    expect(await readFile(join(base, 'elsewhere', 'overlay.ts'), 'utf8')).toBe(OLD);
  });
});

describe('bundledOverlayReader', () => {
  it('reads the repository template, and the one in a resources folder', async () => {
    const repository = await bundledOverlayReader({ kind: 'repository' })();
    expect(repository).toContain('export function installOverlay');
    await mkdir(join(base, 'res', 'landing', 'frisket'), { recursive: true });
    await writeFile(join(base, 'res', 'landing', 'frisket', 'overlay.ts'), NEW);
    expect(await bundledOverlayReader({ kind: 'folder', dir: join(base, 'res') })()).toBe(NEW);
  });

  it('fails when the template folder or file is missing, or the source is unusable', async () => {
    const missing = bundledOverlayReader({ kind: 'folder', dir: join(base, 'none') });
    expect(await codeOf(missing())).toBe('file-unavailable');
    expect(await codeOf(bundledOverlayReader({ kind: 'invalid', reason: 'not absolute' })())).toBe(
      'file-unavailable',
    );
  });
});
