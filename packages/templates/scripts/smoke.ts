/**
 * The template smoke test: write a fresh project from each template into a temp folder, install
 * with the frozen lockfile, build, and check the built page. CI runs it as the `template smoke`
 * job; run it locally with `pnpm --filter @frisket/templates smoke`. Pass `--keep` to leave the
 * temp folder in place for a look.
 */
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { findStampedElement, parseSourceStamp, type StampableElement } from '@frisket/core';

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
  check(
    ![html, ...js].some((text) => text.includes('data-src') || text.includes('data-component')),
    'the production build carries no source stamps',
  );
  await checkDevStamps(written.appRoot);
  console.log(`\n${template.id}: installed, built and checked`);
}

interface DevServer {
  ssrLoadModule(url: string): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}
type CreateServer = (config: Record<string, unknown>) => Promise<DevServer>;
type StampSource = (code: string, filename: string, path: string) => { toString(): string } | null;

/** A rendered element: its tag, its attributes and the element that holds it. */
class RenderedElement implements StampableElement<RenderedElement> {
  readonly tag: string;
  readonly attributes: ReadonlyMap<string, string>;
  readonly parentElement: RenderedElement | null;

  constructor(tag: string, attributes: string, parentElement: RenderedElement | null) {
    this.tag = tag;
    this.attributes = new Map(
      [...attributes.matchAll(/([\w:-]+)="([^"]*)"/g)].map((match) => [
        match[1] ?? '',
        (match[2] ?? '').replaceAll('&quot;', '"').replaceAll('&amp;', '&'),
      ]),
    );
    this.parentElement = parentElement;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
}

const VOID_TAGS = new Set([
  'area',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'wbr',
]);

/** Every element of server rendered markup, in document order, with its parent. */
function renderedElements(markup: string): RenderedElement[] {
  const elements: RenderedElement[] = [];
  const open: RenderedElement[] = [];
  for (const match of markup.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g)) {
    const [, closing, tag = '', attributes = '', selfClosing] = match;
    if (closing === '/') {
      open.pop();
      continue;
    }
    const element = new RenderedElement(tag, attributes, open.at(-1) ?? null);
    elements.push(element);
    if (selfClosing !== '/' && !VOID_TAGS.has(tag)) open.push(element);
  }
  return elements;
}

/**
 * Starts the app's own dev server, renders the page and checks that every element carries a stamp
 * that points at the line and column where its tag is written. Then runs the stamp transform on a
 * few shapes the template does not use.
 */
async function checkDevStamps(appRoot: string): Promise<void> {
  const require = createRequire(join(appRoot, 'package.json'));
  const vite = (await import(pathToFileURL(require.resolve('vite')).href)) as {
    createServer: CreateServer;
  };
  const server = await vite.createServer({
    root: appRoot,
    configFile: join(appRoot, 'vite.config.ts'),
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  try {
    const { App } = await server.ssrLoadModule('/src/App.tsx');
    const { createElement } = require('react') as { createElement: (type: unknown) => unknown };
    const { renderToStaticMarkup } = require('react-dom/server') as {
      renderToStaticMarkup: (node: unknown) => string;
    };
    const markup = renderToStaticMarkup(createElement(App));
    const elements = renderedElements(markup);
    check(elements.length > 20, `the page renders elements (${String(elements.length)})`);
    const sources = new Map<string, string[]>();
    const counts = new Map<string, number>();
    for (const element of elements) {
      const value = element.getAttribute('data-src');
      check(value !== null, `<${element.tag}> carries data-src`);
      const stamp = parseSourceStamp(value ?? '');
      check(stamp !== null, `${String(value)} parses`);
      if (stamp === null) continue;
      check(/^src\/[\w/]+\.tsx$/.test(stamp.file), `${stamp.file} is relative to the app folder`);
      let lines = sources.get(stamp.file);
      if (lines === undefined) {
        lines = (await readFile(join(appRoot, stamp.file), 'utf8')).split('\n');
        sources.set(stamp.file, lines);
      }
      const at = (lines[stamp.line - 1] ?? '').slice(stamp.column - 1);
      check(at.startsWith(`<${element.tag}`), `${String(value)} points at <${element.tag}`);
      counts.set(value ?? '', (counts.get(value ?? '') ?? 0) + 1);
    }
    const roots = elements.filter((element) => element.getAttribute('data-component') !== null);
    const named = roots.map((element) => element.getAttribute('data-component'));
    for (const name of [
      'SiteHeader',
      'Hero',
      'Features',
      'Steps',
      'Testimonial',
      'CallToAction',
      'SiteFooter',
    ]) {
      check(named.includes(name), `the root of ${name} carries data-component`);
    }
    check(
      roots.every(
        (element) =>
          findStampedElement(element.parentElement)?.component !==
          element.getAttribute('data-component'),
      ),
      'only the outermost element of a component carries its name',
    );
    check(
      [...counts.values()].some((count) => count > 1),
      'an element rendered from a list shares one stamp across its copies',
    );
    console.log(
      `dev stamps: ${String(elements.length)} elements stamped, ${String(roots.length)} component roots, ${String(counts.size)} distinct stamps`,
    );

    const { stampSource } = (await server.ssrLoadModule('/frisket/plugins.ts')) as {
      stampSource: StampSource;
    };
    const stamp = (code: string) =>
      stampSource(code, '/app/src/Sample.tsx', 'src/Sample.tsx')?.toString() ?? null;
    const sample = stamp(
      [
        "const label = 'Żółć';",
        'export const Card = memo(function ({ on }) {',
        '  return on ? <article><motion.div><b /></motion.div><Icon /></article> : <p data-src="kept" />;',
        '});',
        'const Row = forwardRef((props, ref) => <>{[1].map((n) => <li key={n} />)}<hr /></>);',
        'function helper() { return <span title={<i />} />; }',
      ].join('\n'),
    );
    const expected = [
      '<article data-src={"src/Sample.tsx:3:15"} data-component={"Card"}>',
      '<motion.div>',
      '<b data-src={"src/Sample.tsx:3:36"} />',
      '<Icon />',
      '<p data-component={"Card"} data-src="kept" />',
      '<li data-src={"src/Sample.tsx:5:58"} key={n} />',
      '<hr data-src={"src/Sample.tsx:5:74"} data-component={"Row"} />',
      '<span data-src={"src/Sample.tsx:6:28"} title={<i data-src={"src/Sample.tsx:6:41"} />} />',
    ];
    for (const part of expected)
      check(sample?.includes(part) === true, `the transform writes ${part}`);
    check(stamp('export const x = 1;') === null, 'a module without JSX is left alone');
    console.log('stamp transform: memo, forwardRef, fragments, lists and member tags checked');
  } finally {
    await server.close();
  }
}

const keep = process.argv.includes('--keep');
const root = await mkdtemp(join(tmpdir(), 'frisket-template-smoke-'));
try {
  for (const template of TEMPLATES) await smoke(template, root);
} finally {
  if (keep) console.log(`kept ${root}`);
  else await rm(root, { recursive: true, force: true });
}
