import { describe, expect, it } from 'vitest';

import { frisketPlugins, stylesheetRefusal } from '#landing-plugins';

/** A comment opener inside a string or an unquoted url must not hide the at-rule that follows. */
const STRING_PAYLOADS = [
  '.a{content:"/*"}\n@/**/plugin "./evil.js";\n.b{content:"*/"}',
  '.a{content:"/*"} @/**/plugin "./evil.js";',
  '.a{content:"/*"} @plu/**/gin "./evil.js";\n.b{content:"*/"}',
  ".a{content:'/*'}\n@/**/plugin \"./evil.js\";\n.b{content:'*/'}",
  '.a{content:"\\"/*"}\n@/**/plugin "./evil.js";\n.b{content:"*/"}',
  '.a{content:"\n/*"}\n@/**/plugin "./evil.js";\n.b{content:"*/"}',
  '.a{background:url(/*)}\n@/**/plugin "./evil.js";\n.b{background:url(*/)}',
  '.a{background:url(/*)}\n@plugin "./evil.js";\n.b{background:url(*/)}',
  '.a{content:"/*"}\n@/**/config "./evil.js";\n.b{content:"*/"}',
  '.a { color: red; } /* never closed',
];

const PLUGIN = '@import "tailwindcss";\n@plugin "./evil.js";';

describe('the dev server stylesheet guard', () => {
  it('runs first, before Tailwind and the other Frisket plugins', () => {
    const [first] = frisketPlugins() as { name?: string; enforce?: string }[];
    expect(first).toMatchObject({ name: 'frisket:css-guard', enforce: 'pre' });
  });

  it('compiles the template stylesheets and every module that is not a stylesheet', () => {
    expect(
      stylesheetRefusal('/app/src/styles/index.css', "@import 'tailwindcss';\n@theme {}"),
    ).toBeNull();
    expect(stylesheetRefusal('/app/src/styles/index.css?direct', '.a { color: red; }')).toBeNull();
    expect(stylesheetRefusal('/app/src/styles/index.css?inline', '.a { color: red; }')).toBeNull();
    expect(stylesheetRefusal('/app/src/main.tsx', "import './styles/index.css';")).toBeNull();
    // A script or a page is not compiled as CSS, so its text is not judged here.
    expect(stylesheetRefusal('/app/src/notes.tsx', '// @plugin "./evil.js"')).toBeNull();
    expect(stylesheetRefusal('/app/src/logo.svg?url', '<svg/>')).toBeNull();
    expect(stylesheetRefusal('/app/index.html?html-proxy&direct&index=0.css', '.a {}')).toBeNull();
  });

  it('refuses any other file asked for as a stylesheet', () => {
    for (const id of [
      '/app/src/notes.md?x&lang.css',
      '/app/src/notes.md?index=0.css',
      '/app/src/notes.data?x&lang.css',
      '/app/src/notes.html?x&lang.css',
      '/app/src/notes.tsx?index=1.css',
      '/app/src/notes.md?x.css',
      '/app/src/notes.md?inline&a.scss',
      '/app/src/notes.md?x&LANG.CSS',
    ]) {
      expect(stylesheetRefusal(id, '.a {}'), id).toMatch(/only stylesheet files/);
    }
  });

  it('refuses a stylesheet that names a module for Tailwind to load', () => {
    for (const code of [
      PLUGIN,
      '@config "./evil.js";',
      '@PLUGIN "./evil.js";',
      '@/**/plugin "./evil.js";',
      '@plu/**/gin "./evil.js";',
      '@ plugin "./evil.js";',
      '@\\\nconfig "./evil.js";',
      '@p\\lugin "./evil.js";',
      '@/* a */plugin "./evil.js";',
      ...STRING_PAYLOADS,
    ]) {
      expect(stylesheetRefusal('/app/src/styles/a.css', code), code).toMatch(/@plugin and @config/);
    }
    expect(stylesheetRefusal('/app/index.html?html-proxy&direct&index=0.css', PLUGIN)).toMatch(
      /@plugin and @config/,
    );
  });

  it('compiles a stylesheet whose strings and comments hide no at-rule', () => {
    for (const code of [
      '.a { content: "/*"; } .b { content: "*/"; }',
      '.a { background: url(./x.png); } /* @ plain */ .b { color: red; }',
      '@scope (.card) { img { border: 0; } } @starting-style { .a { opacity: 0; } }',
    ]) {
      expect(stylesheetRefusal('/app/src/styles/a.css', code), code).toBeNull();
    }
  });

  it('judges a stylesheet of a megabyte of hostile text quickly', () => {
    const size = 500_000;
    const hostile = [
      '/*'.repeat(size),
      '"'.repeat(size),
      'url('.repeat(size),
      `@${' '.repeat(size)}`,
    ];
    const start = performance.now();
    for (const code of hostile) stylesheetRefusal('/app/src/styles/a.css', code);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
