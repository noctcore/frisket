import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { TEMPLATES } from '@frisket/templates';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createTemplateWriter,
  describeTemplateSource,
  TEMPLATES_DIR_ENV,
  type TemplatePackage,
  templateSourceFrom,
} from './template-source.ts';

let base: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'frisket-template-source-')));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('templateSourceFrom', () => {
  it('reads the repository templates when the variable is unset or empty', () => {
    expect(templateSourceFrom({})).toEqual({ kind: 'repository' });
    expect(templateSourceFrom({ [TEMPLATES_DIR_ENV]: '' })).toEqual({ kind: 'repository' });
  });

  it('takes an absolute folder', () => {
    const dir = join(base, 'templates');
    expect(templateSourceFrom({ [TEMPLATES_DIR_ENV]: dir })).toEqual({ kind: 'folder', dir });
  });

  it('refuses a relative folder', () => {
    const source = templateSourceFrom({ [TEMPLATES_DIR_ENV]: 'templates' });
    expect(source.kind).toBe('invalid');
  });
});

describe('createTemplateWriter', () => {
  const requests: { sourceRoot?: string | undefined }[] = [];
  const pkg: TemplatePackage<{ id: string }> = {
    find: (id) => (id === 'landing' ? { id } : null),
    write: (request) => {
      requests.push({ sourceRoot: request.sourceRoot });
      return Promise.resolve({ ok: true, appRoot: request.projectRoot, files: [] });
    },
  };
  const request = {
    template: { id: 'landing' },
    projectRoot: '/p',
    projectName: 'P',
    projectId: 'p1',
  };

  beforeEach(() => {
    requests.length = 0;
  });

  it('leaves the source to the package without the variable', async () => {
    const writer = createTemplateWriter(pkg, { kind: 'repository' });
    expect('ready' in writer).toBe(false);
    await writer.write(request);
    expect(requests).toEqual([{ sourceRoot: undefined }]);
  });

  it('passes <dir>/<id> as the source and is ready when that folder exists', async () => {
    const dir = join(base, 'templates');
    await mkdir(join(dir, 'landing'), { recursive: true });
    const writer = createTemplateWriter(pkg, { kind: 'folder', dir });
    expect(await writer.ready?.({ id: 'landing' })).toBeNull();
    await writer.write(request);
    expect(requests).toEqual([{ sourceRoot: join(dir, 'landing') }]);
  });

  it('is not ready when the template folder is missing, and names it', async () => {
    const dir = join(base, 'templates');
    await mkdir(dir);
    const writer = createTemplateWriter(pkg, { kind: 'folder', dir });
    expect(await writer.ready?.({ id: 'landing' })).toContain(join(dir, 'landing'));
  });

  it('never writes with an invalid variable', async () => {
    const writer = createTemplateWriter(pkg, { kind: 'invalid', reason: 'bad' });
    expect(await writer.ready?.({ id: 'landing' })).toBe('bad');
    expect(await writer.write(request)).toMatchObject({ ok: false, code: 'source-missing' });
    expect(requests).toEqual([]);
  });
});

describe('describeTemplateSource', () => {
  it('says when the folder from the variable is missing', async () => {
    const dir = join(base, 'nope');
    expect(await describeTemplateSource({ kind: 'folder', dir })).toContain('does not exist');
    await mkdir(dir);
    expect(await describeTemplateSource({ kind: 'folder', dir })).toBe(
      `templates: reading from ${dir}`,
    );
  });
});

describe('the bundled resources', () => {
  it('ship exactly every template file, and nothing else', async () => {
    const config = JSON.parse(
      await readFile(
        fileURLToPath(
          new URL('../../../desktop/src-tauri/tauri.release.conf.json', import.meta.url),
        ),
        'utf8',
      ),
    ) as { bundle: { resources: Record<string, string> } };
    const expected = Object.fromEntries(
      TEMPLATES.flatMap((template) =>
        template.files.map((file) => [
          `../../../templates/${template.id}/${file}`,
          `templates/${template.id}/${file}`,
        ]),
      ),
    );
    expect(config.bundle.resources).toEqual(expected);
  });
});
