/**
 * Stylesheet texts for the stylesheet check, shared by its unit tests and by a local check that
 * compiles each one with Vite and Tailwind. Each is the whole text of `app/src/styles/index.css`;
 * the folder also holds `tokens.css`, `notes.txt` (a Tailwind plugin written as text) and
 * `evil.js` (a plugin that leaves a marker file when it runs).
 */

/** Texts that load no code: the check lets them through. */
export const PLAIN_STYLESHEETS: readonly string[] = [
  "@import 'tailwindcss';\n@import './tokens.css';\n@theme inline { --color-a: red; }",
  "@import 'tailwindcss';\n.a { color: red; }",
  '@import "tailwindcss" source(none);\n@import "./tokens.css" layer(base);',
  "@import './tokens.css' supports(display: grid) screen;",
  "@import 'tailwindcss/theme.css';",
  '@layer base { h1 { font-weight: 700; } }',
  '@media (min-width: 640px) { .a { color: red; } }',
  '@utility tab-4 { tab-size: 4; }',
  '@custom-variant dark (&:where(.dark, .dark *));',
  '.a { @apply font-bold; }',
  '/* @plugin "./evil.js"; */ .a { color: red; }',
  '.a::before { content: "@plugin \\"./evil.js\\""; }',
  '.md\\:flex { display: flex; } .\\@lg { color: red; }',
  '@font-face { font-family: x; src: url("./x.woff2"); }',
  // At-rules that run no code.
  '@starting-style { .a { opacity: 0; } }',
  '.a { @starting-style { opacity: 0; } }',
  '@scope (.card) to (.content) { img { border: 1px solid black; } }',
  '@counter-style thumbs { system: cyclic; symbols: "x"; suffix: " "; }',
  '@font-feature-values Font One { @styleset { nice-style: 12; } @swash { fancy: 1; } }',
  '@font-feature-values Font Two { @annotation { a: 1; } @ornaments { b: 1; } @stylistic { c: 1; } @character-variant { d: 1 2; } }',
  '@view-transition { navigation: auto; }',
  '@font-palette-values --brand { font-family: x; base-palette: 1; }',
  '@position-try --flip { top: anchor(bottom); }',
  // Comments, strings and URLs that hide no at-rule.
  '.a { content: "/*"; } .b { content: "*/"; }',
  ".a { content: '/*'; } .b { content: '*/'; }",
  '.a { background: url(./x.png); } .b { color: red; }',
  '.a { content: "a\\"b"; } /* c */ .b { color: red; }',
];

/** Texts that could load code, or that the check cannot read plainly: every one asks. */
export const ASKING_STYLESHEETS: readonly string[] = [
  // The merge gate's payloads.
  '@/**/plugin "./evil.js";',
  "@import 'tailwindcss';\n@import './notes.txt';",
  // Plugins and config, in any case or spacing.
  '@plugin "./evil.js";',
  '@PLUGIN "./evil.js";',
  '@Plugin   "./evil.js"  ;',
  '@plugin\n"./evil.js";',
  '@plugin/**/"./evil.js";',
  '@config "./evil.js";',
  // Comments and escapes inside or around the name.
  '@plu/**/gin "./evil.js";',
  '@/**/config "./evil.js";',
  '@\\70lugin "./evil.js";',
  '@p\\lugin "./evil.js";',
  '@plugi\\6e "./evil.js";',
  '@theme\\ inline { --a: 1; }',
  '/* open @plugin "./evil.js";',
  '.a { content: "open; } @plugin "./evil.js";',
  // A comment opener inside a string or an unquoted url: a regex that strips comments reads it as
  // a comment and deletes the `@`, while Tailwind keeps the string and reads the at-rule.
  '.a{content:"/*"}\n@/**/plugin "./evil.js";\n.b{content:"*/"}',
  '.a{content:"/*"} @/**/plugin "./evil.js";',
  '.a{content:"/*"} @plu/**/gin "./evil.js";\n.b{content:"*/"}',
  ".a{content:'/*'}\n@/**/plugin \"./evil.js\";\n.b{content:'*/'}",
  '.a{content:"\\"/*"}\n@/**/plugin "./evil.js";\n.b{content:"*/"}',
  '.a{content:"\n/*"}\n@/**/plugin "./evil.js";\n.b{content:"*/"}',
  '.a{background:url(/*)}\n@/**/plugin "./evil.js";\n.b{background:url(*/)}',
  '.a{background:url(/*)}\n@plugin "./evil.js";\n.b{background:url(*/)}',
  '.a{content:"/*"}\n@/**/config "./evil.js";\n.b{content:"*/"}',
  '@/* a */plugin "./evil.js";',
  '@plugin/* a */"./evil.js";',
  '.a { color: red; } /* never closed',
  // Imports of anything but plain CSS in the source.
  "@import './notes.txt';",
  "@import './notes.txt' layer(base);",
  "@import './notes.txt' supports(display: grid);",
  "@import './evil.js';",
  "@import url('./notes.txt');",
  '@import url(./notes.txt);',
  "@import './notes.txt?inline';",
  "@import './tokens.css?raw';",
  "@import '/abs/notes.css';",
  "@import '../../../node_modules/x/x.css';",
  "@import '../../frisket/overlay.css';",
  "@import 'some-package';",
  "@import 'some-package/x.css';",
  "@import './NOTES.TXT';",
  "@import './tok\\ens.css';",
  '@import/**/"./tokens.css";',
  "@reference './notes.txt';",
  // Rules this list does not know, and ones that only scan files.
  '@source "./x.js";',
  '@source "../sections";',
  '@max-md:flex {}',
];

/**
 * Pages (`app/index.html`): any `<style>`, a `style` attribute holding `@`, `&` or a backslash,
 * and a stylesheet link to anything but a CSS file in the source ask.
 */
export const PLAIN_PAGES: readonly string[] = [
  '<!doctype html><html><head><link rel="icon" type="image/svg+xml" href="/favicon.svg" /></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
  '<a href="mailto:me@example.com">me@example.com</a>',
  '<div style="color: red"></div>',
  '<link rel="stylesheet" href="./src/styles/tokens.css">',
];

export const ASKING_PAGES: readonly string[] = [
  // The merge gate's payloads.
  '<style a=">\'">@import "tailwindcss"; @plugin "./src/styles/evil.js"; /*\'*/</style>',
  '<svg><style>@import "tailwindcss"; &#64;plugin "./src/styles/evil.js";</style></svg>',
  // Every way to write a style block.
  '<style>@import "tailwindcss"; @plugin "./src/styles/evil.js";</style>',
  '<STYLE>@import "tailwindcss"; @plugin "./src/styles/evil.js";</STYLE>',
  '<style\n>@import "tailwindcss"; @plugin "./src/styles/evil.js";</style>',
  '<template><style>@import "tailwindcss"; @plugin "./src/styles/evil.js";</style></template>',
  '<noscript><style>@import "tailwindcss"; @plugin "./src/styles/evil.js";</style></noscript>',
  '<math><style>@import "tailwindcss"; @plugin "./src/styles/evil.js";</style></math>',
  '<style>.a { color: red; }</style>',
  // Style attributes.
  '<div style="@plugin x"></div>',
  '<div style="&#64;import \'./src/styles/notes.txt\'"></div>',
  "<div style='background: url(&quot;x&quot;)'></div>",
  '<div style="unclosed></div>',
  // Stylesheet links.
  '<link rel="stylesheet" href="./src/styles/notes.txt">',
  '<link rel="preload" as="style" href="./src/styles/notes.txt">',
  '<link rel="&#115;tyle&#115;heet" href="./src/styles/notes.txt">',
  '<link rel=stylesheet href=./src/styles/tokens.css>',
  '<link rel="stylesheet" href="/src/styles/tokens.css">',
  '<link rel="stylesheet" href="../outside.css">',
  '<link rel="stylesheet" href="./src/styles/tokens.css" href="./src/styles/notes.txt">',
  '<link title=">" rel="stylesheet" href="./src/styles/notes.txt">',
];

/**
 * Files of any kind in the site's source, as `[path below app/, text]`, that a request URL could
 * make the dev server compile as CSS, or that ask for such a URL: every one asks.
 */
export const ASKING_SOURCE_FILES: readonly (readonly [string, string])[] = [
  // The merge gate's chain: a Markdown file holding a plugin, and a script importing it as CSS.
  ['src/notes.md', '@import "tailwindcss";\n@plugin "./evil.js";'],
  ['src/main.tsx', "import './notes.md?x&lang.css';"],
  ['src/notes.data', '@import "tailwindcss";\n@plugin "./evil.js";'],
  ['src/notes.html', '@import "tailwindcss";\n@plugin "./evil.js";'],
  ['src/notes.tsx', '// @plugin "./evil.js";\nexport {};'],
  ['src/notes.md', '@ plugin "./evil.js";'],
  ['src/notes.md', '@/**/plugin "./evil.js";'],
  ['src/notes.md', '@plu/**/gin "./evil.js";'],
  ['src/notes.md', '@\\\nconfig "./evil.js";'],
  ['src/notes.md', '@CONFIG "./evil.js";'],
  ['src/notes.md', '.a{content:"/*"}\n@/**/plugin "./evil.js";\n.b{content:"*/"}'],
  ['src/notes.md', '.a{content:"/*"} @/**/plugin "./evil.js";'],
  ['src/notes.md', '.a{content:"/*"} @plu/**/gin "./evil.js";\n.b{content:"*/"}'],
  ['src/notes.md', ".a{content:'/*'}\n@/**/plugin \"./evil.js\";\n.b{content:'*/'}"],
  ['src/notes.md', '.a{content:"\\"/*"}\n@/**/plugin "./evil.js";\n.b{content:"*/"}'],
  ['src/notes.md', '.a{content:"\n/*"}\n@/**/plugin "./evil.js";\n.b{content:"*/"}'],
  ['src/notes.md', '.a{background:url(/*)}\n@/**/plugin "./evil.js";\n.b{background:url(*/)}'],
  ['src/notes.md', '@p\\lugin "./evil.js";'],
  ['src/main.tsx', "import './notes.md?index=0.css';"],
  ['src/main.tsx', 'import "./notes.md?x.css";'],
  ['src/main.tsx', "import './notes.md?inline&a.scss';"],
  ['src/main.tsx', "fetch('/src/notes.md?x&LANG.CSS');"],
  ['index.html', '<script type="module">import "./src/notes.md?x&lang.css"</script>'],
  ['index.html', '<link rel="modulepreload" href="./src/notes.md?x&lang.css">'],
  ['index.html', '<base href="../frisket/"><link rel="stylesheet" href="./src/styles/tokens.css">'],
  ['index.html', '<BASE HREF="/">'],
];
