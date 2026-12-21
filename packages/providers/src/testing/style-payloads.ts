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
  '@starting-style { .a { opacity: 0; } }',
  '@max-md:flex {}',
];

/** Pages: only the `<style>` blocks and `style` attributes are judged. */
export const PLAIN_PAGES: readonly string[] = [
  '<div id="root"></div><script type="module" src="/src/main.tsx"></script>',
  '<style>.a { color: red; }</style><a href="mailto:me@example.com">me@example.com</a>',
  '<div style="color: red"></div>',
];

export const ASKING_PAGES: readonly string[] = [
  '<style>@plugin "./src/styles/evil.js";</style>',
  '<STYLE type="text/css">@/**/plugin "./src/styles/evil.js";</STYLE>',
  '<style>.a { color: red; }',
  '<div style="@plugin x"></div>',
  '<div style=\'@import "./src/styles/notes.txt"\'></div>',
];
