/**
 * The template smoke test: write a fresh project from each template into a temp folder, install
 * with the frozen lockfile, build, and check the built page. CI runs it as the `template smoke`
 * job; run it locally with `pnpm --filter @frisket/templates smoke`. Pass `--keep` to leave the
 * temp folder in place for a look.
 */
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  PROJECT_NAME_PLACEHOLDER,
  TEMPLATES,
  type TemplateManifest,
  writeTemplate,
} from '../src/index.ts';

// Quotes, an ampersand and a non ASCII letter, so escaping is exercised end to end.
const PROJECT_NAME = 'Smoke & Søn\'s "Studio"';
const TITLE = '<title>Smoke &amp; Søn&#39;s &quot;Studio&quot;</title>';

/**
 * Run pnpm without a shell. Under `pnpm run`, npm_execpath is pnpm's own script, started with
 * this Node; that also works on Windows, where pnpm is a .cmd shim that only a shell could start.
 */
function pnpm(args: readonly string[], cwd: string): void {
  console.log(`\n$ pnpm ${args.join(' ')}`);
  const script = process.env.npm_execpath;
  const viaNode = script !== undefined && /pnpm\.c?js$/.test(script);
  const result = viaNode
    ? spawnSync(process.execPath, [script, ...args], { cwd, stdio: 'inherit' })
    : spawnSync('pnpm', args, { cwd, stdio: 'inherit' });
  if (result.status !== 0) {
    throw new Error(`pnpm ${args.join(' ')} failed with ${String(result.status ?? result.signal)}`);
  }
}

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`smoke check failed: ${message}`);
}

async function smoke(template: TemplateManifest, root: string): Promise<void> {
  const projectRoot = join(root, template.id);
  await mkdir(projectRoot);
  const written = await writeTemplate({
    template,
    projectRoot,
    projectName: PROJECT_NAME,
    projectId: 'smoke',
  });
  if (!written.ok) throw new Error(`writing ${template.id} failed: ${written.message}`);
  console.log(`wrote ${String(written.files.length)} files to ${written.appRoot}`);

  pnpm(['install', '--frozen-lockfile'], written.appRoot);
  pnpm(['run', 'build'], written.appRoot);

  const dist = join(written.appRoot, 'dist');
  const html = await readFile(join(dist, 'index.html'), 'utf8');
  check(html.includes(TITLE), `dist/index.html has the title ${TITLE}`);
  const assets = await readdir(join(dist, 'assets'));
  const read = (file: string) => readFile(join(dist, 'assets', file), 'utf8');
  const css = await Promise.all(assets.filter((file) => file.endsWith('.css')).map(read));
  const js = await Promise.all(assets.filter((file) => file.endsWith('.js')).map(read));
  check(
    css.some((text) => text.includes('var(--token-color-background)')),
    'the stylesheet reads the project token variables',
  );
  check(
    js.some((text) => text.includes('Smoke & Søn')),
    'the bundle shows the project name',
  );
  check(
    ![html, ...css, ...js].some((text) => text.includes(PROJECT_NAME_PLACEHOLDER)),
    'no name placeholder is left in the build',
  );
  console.log(`\n${template.id}: installed, built and checked`);
}

const keep = process.argv.includes('--keep');
const root = await mkdtemp(join(tmpdir(), 'frisket-template-smoke-'));
try {
  for (const template of TEMPLATES) await smoke(template, root);
} finally {
  if (keep) console.log(`kept ${root}`);
  else await rm(root, { recursive: true, force: true });
}
