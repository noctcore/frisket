import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PROJECT_LAYOUT, TEMPLATE_ID_PATTERN } from '@frisket/core';

import {
  appNames,
  findTemplate,
  LANDING_TEMPLATE,
  PROJECT_NAME_PLACEHOLDER,
  TEMPLATES,
  type TemplateManifest,
  templateSourceRoot,
  writeTemplate,
} from './index.ts';

/** Every file under `root`, relative with forward slashes, skipping what the template ignores. */
async function listFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .filter((file) => !/^(node_modules|dist)\//.test(file) && !file.endsWith('.tsbuildinfo'))
    .sort();
}

const APP_FOLDER = join(...PROJECT_LAYOUT.app);

let dir: string;
let projectRoot: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'frisket-templates-'));
  projectRoot = join(dir, 'project');
  await mkdir(projectRoot);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('the landing template manifest', () => {
  it('lists exactly the files in templates/landing', async () => {
    const files = await listFiles(templateSourceRoot(LANDING_TEMPLATE));
    expect([...LANDING_TEMPLATE.files].sort()).toEqual(files);
  });

  it('pins every dependency to an exact version', async () => {
    const text = await readFile(join(templateSourceRoot(LANDING_TEMPLATE), 'package.json'), 'utf8');
    const manifest = JSON.parse(text) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
      engines: { node: string };
    };
    const versions = Object.values({ ...manifest.dependencies, ...manifest.devDependencies });
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.engines.node).toBe(LANDING_TEMPLATE.nodeVersion);
  });

  it('tests the stamp plugin against the same vite and magic-string as the template', async () => {
    const read = async (path: string) =>
      (JSON.parse(await readFile(path, 'utf8')) as { devDependencies: Record<string, string> })
        .devDependencies;
    const template = await read(join(templateSourceRoot(LANDING_TEMPLATE), 'package.json'));
    const own = await read(join(import.meta.dirname, '..', 'package.json'));
    for (const name of ['vite', 'magic-string']) {
      expect(template[name], name).toBeDefined();
      expect(own[name], name).toBe(template[name]);
    }
  });

  it('has an id the project manifest accepts', () => {
    for (const template of TEMPLATES) expect(template.id).toMatch(TEMPLATE_ID_PATTERN);
  });

  it('is found by its id', () => {
    expect(findTemplate('landing')).toBe(LANDING_TEMPLATE);
    expect(findTemplate('nope')).toBeNull();
  });
});

describe('appNames', () => {
  it.each([
    ['Ledgerly', 'ledgerly'],
    ['  Acme Coffee  ', 'acme-coffee'],
    ['Café Über Studio', 'cafe-uber-studio'],
    ['Ledgerly & Co\'s "Studio"', 'ledgerly-co-s-studio'],
    ['--Rocket 9--', 'rocket-9'],
    ['Москва 2', '2'],
  ])('derives the package name %j from the name', (raw, packageName) => {
    expect(appNames(raw, 'p1')).toEqual({ ok: true, name: raw.trim(), packageName });
  });

  it.each([
    ['Москва', 'Moskva_1', 'moskva_1'],
    ['日本語', 'jp-site', 'jp-site'],
    ['★ ☆', 'Stars', 'stars'],
  ])('takes the package name for %j from the project id', (raw, id, packageName) => {
    expect(appNames(raw, id)).toEqual({ ok: true, name: raw, packageName });
  });

  it.each([
    ['81 characters', 'a'.repeat(81)],
    ['120 characters', 'a'.repeat(120)],
  ])('accepts a name of %s, as core does', (_label, raw) => {
    expect(appNames(raw, 'p1').ok).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['longer than core allows', 'a'.repeat(121)],
    ['with a newline', 'Two\nlines'],
    ['with a control character', 'Bell\u0007'],
    ['with a line separator', 'Split\u2028here'],
    ['with a right to left override', 'evil\u202Etxt'],
    ['with a zero width space', 'zero\u200Bwidth'],
    ['with a lone high surrogate', 'half\uD83D'],
    ['with a lone low surrogate', 'half\uDE00'],
  ])('rejects a name that is %s', (_label, raw) => {
    expect(appNames(raw, 'p1').ok).toBe(false);
  });

  it.each(['', '-leading', 'has space', '../up', 'a'.repeat(65)])(
    'rejects the project id %j',
    (id) => {
      expect(appNames('Ledgerly', id).ok).toBe(false);
    },
  );
});

describe('writeTemplate', () => {
  it('writes the landing template with the project name filled in', async () => {
    const name = 'Ledgerly & Co\'s "Studio" $&';
    const result = await writeTemplate({
      template: LANDING_TEMPLATE,
      projectRoot,
      projectName: name,
      projectId: 'p1',
    });
    expect(result).toEqual({
      ok: true,
      appRoot: join(projectRoot, APP_FOLDER),
      files: LANDING_TEMPLATE.files,
    });
    const appRoot = join(projectRoot, APP_FOLDER);
    expect(await listFiles(appRoot)).toEqual([...LANDING_TEMPLATE.files].sort());

    const pkg = JSON.parse(await readFile(join(appRoot, 'package.json'), 'utf8')) as {
      name: string;
      dependencies: Record<string, string>;
    };
    expect(pkg.name).toBe('ledgerly-co-s-studio');
    expect(pkg.dependencies.react).toBeDefined();

    const html = await readFile(join(appRoot, 'index.html'), 'utf8');
    expect(html).toContain('<title>Ledgerly &amp; Co&#39;s &quot;Studio&quot; $&amp;</title>');
    const site = await readFile(join(appRoot, 'src/site.ts'), 'utf8');
    expect(site).toContain(`name: 'Ledgerly & Co\\'s "Studio" $&',`);

    for (const file of LANDING_TEMPLATE.files) {
      expect(await readFile(join(appRoot, file), 'utf8')).not.toContain(PROJECT_NAME_PLACEHOLDER);
    }
  });

  it('copies files that take no name byte for byte', async () => {
    await writeTemplate({
      template: LANDING_TEMPLATE,
      projectRoot,
      projectName: 'Ledgerly',
      projectId: 'p1',
    });
    const source = templateSourceRoot(LANDING_TEMPLATE);
    for (const file of ['pnpm-lock.yaml', 'src/sections/Hero.tsx', 'public/favicon.svg']) {
      expect(await readFile(join(projectRoot, APP_FOLDER, file))).toEqual(
        await readFile(join(source, file)),
      );
    }
  });

  it('writes into an existing empty app folder', async () => {
    await mkdir(join(projectRoot, APP_FOLDER));
    const result = await writeTemplate({
      template: LANDING_TEMPLATE,
      projectRoot,
      projectName: 'A',
      projectId: 'p1',
    });
    expect(result.ok).toBe(true);
  });

  it('refuses an app folder that is not empty and leaves it alone', async () => {
    const appRoot = join(projectRoot, APP_FOLDER);
    await mkdir(appRoot);
    await writeFile(join(appRoot, 'index.html'), 'mine');
    const result = await writeTemplate({
      template: LANDING_TEMPLATE,
      projectRoot,
      projectName: 'A',
      projectId: 'p1',
    });
    expect(result).toMatchObject({ ok: false, code: 'app-not-empty' });
    expect(await readdir(appRoot)).toEqual(['index.html']);
    expect(await readFile(join(appRoot, 'index.html'), 'utf8')).toBe('mine');
  });

  it('refuses an app that is a file', async () => {
    await writeFile(join(projectRoot, APP_FOLDER), '');
    const result = await writeTemplate({
      template: LANDING_TEMPLATE,
      projectRoot,
      projectName: 'A',
      projectId: 'p1',
    });
    expect(result).toMatchObject({ ok: false, code: 'app-not-a-folder' });
  });

  it('refuses an app that links elsewhere', async () => {
    const elsewhere = join(dir, 'elsewhere');
    await mkdir(elsewhere);
    // A junction on Windows needs no extra privilege; the type is ignored elsewhere.
    await symlink(elsewhere, join(projectRoot, APP_FOLDER), 'junction');
    const result = await writeTemplate({
      template: LANDING_TEMPLATE,
      projectRoot,
      projectName: 'A',
      projectId: 'p1',
    });
    expect(result).toMatchObject({ ok: false, code: 'app-not-a-folder' });
    expect(await readdir(elsewhere)).toEqual([]);
  });

  it('refuses a relative project path', async () => {
    const result = await writeTemplate({
      template: LANDING_TEMPLATE,
      projectRoot: 'project',
      projectName: 'A',
      projectId: 'p1',
    });
    expect(result).toMatchObject({ ok: false, code: 'not-absolute' });
  });

  it('refuses a project folder that does not exist', async () => {
    const result = await writeTemplate({
      template: LANDING_TEMPLATE,
      projectRoot: join(dir, 'missing'),
      projectName: 'A',
      projectId: 'p1',
    });
    expect(result).toMatchObject({ ok: false, code: 'project-missing' });
  });

  it('refuses an invalid name before touching the disk', async () => {
    const result = await writeTemplate({
      template: LANDING_TEMPLATE,
      projectRoot,
      projectName: '',
      projectId: 'p1',
    });
    expect(result).toMatchObject({ ok: false, code: 'invalid-name' });
    expect(await readdir(projectRoot)).toEqual([]);
  });

  describe('with a hand made template', () => {
    let sourceRoot: string;

    beforeEach(async () => {
      sourceRoot = join(dir, 'source');
      await mkdir(join(sourceRoot, 'nested'), { recursive: true });
      await writeFile(join(sourceRoot, 'package.json'), '{ "name": "x" }');
      await writeFile(join(sourceRoot, 'nested', 'page.html'), '<h1>__PROJECT_NAME__</h1>');
      await writeFile(join(dir, 'escape.txt'), 'outside');
    });

    const manifest = (files: readonly string[], fill: TemplateManifest['fill'] = []) => ({
      ...LANDING_TEMPLATE,
      files,
      fill,
    });

    it.each([
      '../escape.txt',
      'nested/../../escape.txt',
      '/etc/passwd',
      'C:/escape.txt',
      'nested\\..\\..\\escape.txt',
      './package.json',
      'nested//page.html',
      '',
    ])('refuses the manifest path %j and writes nothing', async (file) => {
      const result = await writeTemplate({
        template: manifest(['package.json', file]),
        projectRoot,
        projectName: 'A',
        projectId: 'p1',
        sourceRoot,
      });
      expect(result).toMatchObject({ ok: false, code: 'unsafe-path' });
      expect(await readdir(projectRoot)).toEqual([]);
      expect(await readFile(join(dir, 'escape.txt'), 'utf8')).toBe('outside');
    });

    it('fills a nested file', async () => {
      const result = await writeTemplate({
        template: manifest(
          ['package.json', 'nested/page.html'],
          [{ file: 'nested/page.html', encoding: 'html' }],
        ),
        projectRoot,
        projectName: 'A <b>',
        projectId: 'p1',
        sourceRoot,
      });
      expect(result.ok).toBe(true);
      expect(await readFile(join(projectRoot, APP_FOLDER, 'nested/page.html'), 'utf8')).toBe(
        '<h1>A &lt;b&gt;</h1>',
      );
    });

    it('reports a filled file without the placeholder as an invalid template', async () => {
      const result = await writeTemplate({
        template: manifest(
          ['package.json', 'nested/page.html'],
          [{ file: 'nested/page.html', encoding: 'js-string' }],
        ),
        projectRoot,
        projectName: 'A',
        projectId: 'p1',
        sourceRoot,
      });
      expect(result).toMatchObject({ ok: false, code: 'template-invalid' });
      expect(await readdir(projectRoot)).toEqual([]);
    });

    it('reports a fill entry that is not a template file', async () => {
      const result = await writeTemplate({
        template: manifest(['package.json'], [{ file: 'nested/page.html', encoding: 'html' }]),
        projectRoot,
        projectName: 'A',
        projectId: 'p1',
        sourceRoot,
      });
      expect(result).toMatchObject({ ok: false, code: 'template-invalid' });
    });

    it('reports a missing source file and writes nothing', async () => {
      const result = await writeTemplate({
        template: manifest(['package.json', 'nested/gone.txt']),
        projectRoot,
        projectName: 'A',
        projectId: 'p1',
        sourceRoot,
      });
      expect(result).toMatchObject({ ok: false, code: 'source-missing' });
      expect(await readdir(projectRoot)).toEqual([]);
    });

    it('never overwrites a file: a file listed twice fails the write', async () => {
      const result = await writeTemplate({
        template: manifest(['package.json', 'nested/page.html', 'nested/page.html']),
        projectRoot,
        projectName: 'A',
        projectId: 'p1',
        sourceRoot,
      });
      expect(result).toMatchObject({ ok: false, code: 'write-failed' });
    });

    it('takes back only what it created when a write fails', async () => {
      const result = await writeTemplate({
        template: manifest(['package.json', 'nested/page.html', 'nested/page.html']),
        projectRoot,
        projectName: 'A',
        projectId: 'p1',
        sourceRoot,
      });
      expect(result).toMatchObject({ ok: false, code: 'write-failed' });
      expect(await readdir(projectRoot)).toEqual([]);
    });

    it('keeps an app folder it did not create, and only removes its own files', async () => {
      const appRoot = join(projectRoot, APP_FOLDER);
      await mkdir(appRoot);
      const result = await writeTemplate({
        template: manifest(['package.json', 'nested/page.html', 'nested/page.html']),
        projectRoot,
        projectName: 'A',
        projectId: 'p1',
        sourceRoot,
      });
      expect(result).toMatchObject({ ok: false, code: 'write-failed' });
      expect(await readdir(projectRoot)).toEqual([APP_FOLDER]);
      expect(await readdir(appRoot)).toEqual([]);
    });

    it('reports a package.json that is not an object', async () => {
      await writeFile(join(sourceRoot, 'package.json'), '[1]');
      const result = await writeTemplate({
        template: manifest(['package.json']),
        projectRoot,
        projectName: 'A',
        projectId: 'p1',
        sourceRoot,
      });
      expect(result).toMatchObject({ ok: false, code: 'template-invalid' });
    });
  });
});
