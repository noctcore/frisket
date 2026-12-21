import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { applyEdits, isSiteSourcePath, stylesRunCode } from './site-source.ts';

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

const PLAIN_STYLES = [
  "@import 'tailwindcss';\n@import './tokens.css';\n@theme inline { --color-a: red; }",
  '.a { color: red; }',
  '@import url("https://fonts.example/x.css");',
  '<div id="root"></div><style>.a { color: red; }</style>',
  '@source "../sections";',
];

const CODE_STYLES = [
  '@plugin "./evil.js";',
  '@PLUGIN "./evil.js";',
  '@config "../../tailwind.config.js";',
  "@import './x.ts';",
  "@import './x.mjs' layer(base);",
  "@import url('./x.cjs');",
  '@import "./x.tsx"',
  '@source "./x.jsx";',
  '@reference "./x.mts";',
  '@\\70lugin "./evil.js";',
  '.a { color: red; }\n@plugin "@tailwindcss/typography";',
  '<style>@plugin "./evil.js";</style>',
];

describe('stylesRunCode', () => {
  it('passes plain stylesheets', () => {
    expect(PLAIN_STYLES.filter(stylesRunCode)).toEqual([]);
  });

  it('flags every rule that makes the CSS toolchain load a module', () => {
    expect(CODE_STYLES.filter((text) => !stylesRunCode(text))).toEqual([]);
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
