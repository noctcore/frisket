import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  applyEdits,
  isSiteSourcePath,
  localStylesheet,
  sourceTextIsPlain,
  withoutComments,
  STYLED_FILE,
  styledFileLoads,
  styledTextIsPlain,
} from './site-source.ts';
import {
  ASKING_PAGES,
  ASKING_SOURCE_FILES,
  ASKING_STYLESHEETS,
  PLAIN_PAGES,
  PLAIN_STYLESHEETS,
} from './testing/style-payloads.ts';

const ROOT = resolve('/work/site');

const SOURCE = [
  'app/src/App.tsx',
  'app/src/sections/Hero.tsx',
  'app/src/styles/index.css',
  'app/src/.hidden.ts',
  'app/public/favicon.svg',
  'app/public/img/hero.png',
  'app/index.html',
  resolve(ROOT, 'app/src/a.tsx'),
];

const NOT_SOURCE = [
  'app',
  'app/src',
  'app/public',
  'app/frisket/plugins.ts',
  'app/frisket',
  'app/vite.config.ts',
  'app/package.json',
  'app/pnpm-lock.yaml',
  'app/pnpm-workspace.yaml',
  'app/.npmrc',
  'app/.postcssrc.json',
  'app/.yarnrc.yml',
  'app/bunfig.toml',
  'app/tsconfig.json',
  'app/.env',
  'app/node_modules/x/index.js',
  'app/src/node_modules/tailwindcss/index.css',
  'app/src/x/node_modules/y.css',
  'app/other.html',
  'app/index.html/x',
  'package.json',
  'README.md',
  'src/a.tsx',
  'app/SRC~1/a.tsx',
  'app/src/a.tsx:stream',
  '../app/src/a.tsx',
  '.git/config',
];

describe('isSiteSourcePath', () => {
  it("takes files under app/src and app/public, and app/index.html, as the site's source", () => {
    expect(SOURCE.filter((path) => !isSiteSourcePath(path, ROOT))).toEqual([]);
  });

  it('takes nothing else: config, tooling, node_modules, folders, short and stream names', () => {
    expect(NOT_SOURCE.filter((path) => isSiteSourcePath(path, ROOT))).toEqual([]);
  });
});

const SHEET = resolve(ROOT, 'app/src/styles/index.css');
const PAGE = resolve(ROOT, 'app/index.html');

describe('styledTextIsPlain', () => {
  it('passes stylesheets that load no code', () => {
    expect(PLAIN_STYLESHEETS.filter((text) => !styledTextIsPlain(SHEET, text, ROOT))).toEqual([]);
  });

  it('asks for every stylesheet that could load code, the merge gate payloads included', () => {
    expect(ASKING_STYLESHEETS.filter((text) => styledTextIsPlain(SHEET, text, ROOT))).toEqual([]);
  });

  it('judges a page by its style blocks and attributes', () => {
    expect(PLAIN_PAGES.filter((text) => !styledTextIsPlain(PAGE, text, ROOT))).toEqual([]);
    expect(ASKING_PAGES.filter((text) => styledTextIsPlain(PAGE, text, ROOT))).toEqual([]);
  });

  it('lets an import or a link load only Tailwind or a CSS file in the source', () => {
    expect(localStylesheet('./tokens.css', SHEET, ROOT)).toBe(
      resolve(ROOT, 'app/src/styles/tokens.css'),
    );
    expect(localStylesheet('../x.css', SHEET, ROOT)).toBe(resolve(ROOT, 'app/src/x.css'));
    expect(localStylesheet('../../frisket/x.css', SHEET, ROOT)).toBeNull();
    expect(localStylesheet('./notes.txt', SHEET, ROOT)).toBeNull();
  });

  it('names the local stylesheets a file loads, for the broker to follow through links', () => {
    expect(styledFileLoads(SHEET, "@import 'tailwindcss';\n@import './a.css';", ROOT)).toEqual([
      resolve(ROOT, 'app/src/styles/a.css'),
    ]);
    expect(
      styledFileLoads(PAGE, '<link rel="stylesheet" href="./src/styles/a.css">', ROOT),
    ).toEqual([resolve(ROOT, 'app/src/styles/a.css')]);
    expect(styledFileLoads(PAGE, '<link rel="icon" href="/favicon.svg">', ROOT)).toEqual([]);
  });
});

describe('applyEdits', () => {
  it('applies replacements in order, the first match or all', () => {
    expect(
      applyEdits('@pluXgin X', [
        { before: 'X', after: '', all: false },
        { before: 'g', after: 'G', all: true },
      ]),
    ).toBe('@pluGin X');
    expect(applyEdits('aXbX', [{ before: 'X', after: '$&', all: true }])).toBe('a$&b$&');
  });

  it('gives no result when a replacement finds nothing or replaces nothing', () => {
    expect(applyEdits('abc', [{ before: 'z', after: 'y', all: false }])).toBeNull();
    expect(applyEdits('abc', [{ before: '', after: 'y', all: false }])).toBeNull();
  });
});

/** The template's own files as it ships them, below its folder. */
const TEMPLATE = resolve(import.meta.dirname, '../../../templates/landing');
const templateFiles = (): string[] =>
  readdirSync(TEMPLATE, { recursive: true, encoding: 'utf8' })
    .map((name) => name.split('\\').join('/'))
    .filter(
      (name) => name === 'index.html' || name.startsWith('src/') || name.startsWith('public/'),
    )
    .filter((name) => statSync(join(TEMPLATE, name)).isFile());

describe('sourceTextIsPlain', () => {
  it('keeps the template as shipped running unasked', () => {
    const files = templateFiles();
    expect(files).toContain('src/main.tsx');
    expect(files).toContain('src/styles/index.css');
    const asking = files.filter((name) => {
      const text = readFileSync(join(TEMPLATE, name), 'utf8');
      const file = resolve(ROOT, 'app', name);
      return (
        !sourceTextIsPlain(text) || (STYLED_FILE.test(name) && !styledTextIsPlain(file, text, ROOT))
      );
    });
    expect(asking).toEqual([]);
  });

  it('asks for any file that names a module for Tailwind or asks for a file as CSS', () => {
    const passing = ASKING_SOURCE_FILES.filter(([name, text]) =>
      /\.html?$/.test(name)
        ? sourceTextIsPlain(text) && styledTextIsPlain(resolve(ROOT, 'app', name), text, ROOT)
        : sourceTextIsPlain(text),
    );
    expect(passing).toEqual([]);
  });

  it('passes the plain stylesheets and pages', () => {
    expect(
      [...PLAIN_STYLESHEETS, ...PLAIN_PAGES].filter((text) => !sourceTextIsPlain(text)),
    ).toEqual(PLAIN_STYLESHEETS.filter((text) => text.includes('@plugin')));
  });

  it('asks for a comment opener hidden in a string or an unquoted url, whatever follows', () => {
    const hidden = ASKING_STYLESHEETS.filter((text) => /\/\*["')]|\\"\/\*/.test(text));
    expect(hidden.length).toBeGreaterThan(5);
    expect(hidden.filter((text) => sourceTextIsPlain(text))).toEqual([]);
  });

  it('keeps @plugin and @config out of the at-rules added to the plain list', () => {
    const nested = [
      '@font-feature-values X { @plugin "./evil.js"; }',
      '@scope (.a) { @config "./x.js"; }',
    ];
    expect(nested.filter((text) => styledTextIsPlain(SHEET, text, ROOT))).toEqual([]);
    expect(nested.filter((text) => sourceTextIsPlain(text))).toEqual([]);
  });

  it('stays linear on hostile text of a megabyte', () => {
    const size = 1_000_000;
    const hostile = [
      '/*'.repeat(size / 2),
      '"'.repeat(size),
      '"\n'.repeat(size / 2),
      'url('.repeat(size / 4),
      "'\\".repeat(size / 2),
      '@'.repeat(size),
      `@${' '.repeat(size)}`,
      '@ '.repeat(size / 2),
      '@a'.repeat(size / 2),
      `@${'a'.repeat(size)}`,
      `/*${'*/'.repeat(size / 2)}`,
    ];
    const start = performance.now();
    for (const text of hostile) {
      sourceTextIsPlain(text);
      styledTextIsPlain(SHEET, text, ROOT);
    }
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('removes comments the way the toolchain reads them, strings and urls kept whole', () => {
    expect(withoutComments('a/* x */b')).toBe('ab');
    expect(withoutComments('.a{content:"/*"} @/**/plugin "x"; .b{content:"*/"}')).toBe(
      '.a{content:"/*"} @plugin "x"; .b{content:"*/"}',
    );
    expect(withoutComments(".a{content:'\\'/*'} /* c */ b")).toBe(".a{content:'\\'/*'}  b");
    expect(withoutComments('url( ./a.png ) /* c */')).toBe('url( ./a.png ) ');
    expect(withoutComments('"open\n/* c */ x')).toBe('"open\n x');
    expect(withoutComments('a /* open')).toBeNull();
    expect(withoutComments('url(/*) x url(*/)')).toBeNull();
    expect(withoutComments('url(open')).toBeNull();
  });
});
