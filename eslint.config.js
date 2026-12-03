// @ts-check
import path from 'node:path';

import js from '@eslint/js';
import architecture from '@noctcore/eslint-plugin-architecture';
import asyncSafety from '@noctcore/eslint-plugin-async-safety';
import codeQuality from '@noctcore/eslint-plugin-code-quality';
import monorepo from '@noctcore/eslint-plugin-monorepo';
import react from '@noctcore/eslint-plugin-react';
import security from '@noctcore/eslint-plugin-security';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const TS = ['**/*.{ts,tsx,mts}'];
const JS = ['**/*.{js,mjs,cjs}'];
const DESKTOP_SRC_ROOT = path.resolve(import.meta.dirname, 'apps', 'desktop', 'src');
const DESKTOP_SRC_FILES = ['apps/desktop/src/**/*.{ts,tsx,mts,cts,js,mjs,cjs,jsx}'];
const DESKTOP_TEST_FILES = [
  'apps/desktop/src/**/*.test.{ts,tsx,mts,cts,js,mjs,cjs,jsx}',
  'apps/desktop/src/test-setup.ts',
];

/**
 * Packages that `apps/desktop/src` may import. The desktop UI layer fails closed: any new UI
 * dependency must be added here on purpose (one entry per package or scope). Keep this list in
 * sync with runtime `dependencies` in `apps/desktop/package.json`.
 */
export const DESKTOP_ALLOWED_IMPORTS = [
  '@frisket/contracts',
  '@frisket/core',
  '@frisket/tokens',
  '@tauri-apps/*',
  'react',
  'react-dom',
  'lucide-react',
  '@fontsource-variable/geist',
  '@fontsource-variable/geist-mono',
  'tailwind-merge',
  '@tanstack/react-router',
];

/** Extra packages allowed only in `apps/desktop/src` test files (`*.test.{ts,tsx}`). */
export const DESKTOP_TEST_ALLOWED_IMPORTS = [
  'vitest',
  '@testing-library/react',
  '@testing-library/user-event',
  '@testing-library/dom',
  'happy-dom',
];

/**
 * Match a bare package specifier against an allowlist entry: exact package name (plus subpaths) or
 * a scope wildcard like `@tauri-apps/*`.
 *
 * @param {string} specifier
 * @param {readonly string[]} allowlist
 */
export function isDesktopImportAllowed(specifier, allowlist) {
  if (specifier.split(/[\\/]/).includes('..')) return false;
  return allowlist.some((entry) => {
    if (entry.endsWith('/*')) {
      const prefix = entry.slice(0, -1);
      return specifier.startsWith(prefix) && specifier.length > prefix.length;
    }
    return specifier === entry || specifier.startsWith(`${entry}/`);
  });
}

/** @param {string} specifier */
function isRelativeSpecifier(specifier) {
  return (
    specifier === '.' ||
    specifier === '..' ||
    specifier.startsWith('./') ||
    specifier.startsWith('../')
  );
}

/** @param {import('estree').Node | null | undefined} node */
function staticStringValue(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? null;
  }
  return null;
}

const PLAIN_JS_EXT = /\.(?:js|mjs|cjs|jsx)$/i;
const BANNED_GLOBALS = new Set([
  'require',
  'module',
  'exports',
  '__dirname',
  '__filename',
  'process',
  'createRequire',
]);
const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self']);

/**
 * Fail-closed import allowlist for `apps/desktop/src`. Enforces TypeScript-only sources (rejects
 * `.js`, `.mjs`, `.cjs`, `.jsx`), static imports, re-exports, dynamic `import()` (static string
 * literals only), TS `import = require(...)`, intra-`src` relative imports, and rejects global
 * references to Node/CJS loader globals (`require`, `module`, `exports`, `__dirname`,
 * `__filename`, `process`, `createRequire`) including static or computed access via
 * `globalThis`/`window`/`self`.
 */
const desktopImportAllowlistRule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Allow only TypeScript files, listed packages, and intra-src relative imports in apps/desktop/src.',
    },
    schema: [
      {
        type: 'object',
        additionalProperties: false,
        required: ['allow'],
        properties: {
          allow: { type: 'array', items: { type: 'string' }, uniqueItems: true },
        },
      },
    ],
    messages: {
      noPlainJs: 'Plain JavaScript files are not allowed in apps/desktop/src; use TypeScript.',
      notAllowed:
        '`{{source}}` is not in the desktop UI import allowlist (DESKTOP_ALLOWED_IMPORTS in eslint.config.js).',
      escapesSrc:
        'Relative import `{{source}}` escapes apps/desktop/src; import shared code through an allowlisted package.',
      dynamicImport:
        'Dynamic import() in apps/desktop/src must use a static string literal so it can be checked against DESKTOP_ALLOWED_IMPORTS.',
      bannedGlobal: 'Global `{{name}}` is not allowed in apps/desktop/src.',
      bannedGlobalAccess:
        'Accessing `{{name}}` on a global object is not allowed in apps/desktop/src.',
      dynamicGlobalAccess:
        'Computed property access on globalThis/window/self in apps/desktop/src must use a static string literal.',
    },
  },
  /** @param {import('eslint').Rule.RuleContext} context */
  create(context) {
    const option = /** @type {{ allow?: readonly string[] } | undefined} */ (context.options[0]);
    const allow = option?.allow ?? [];

    /**
     * @param {import('estree').Node} node
     * @param {import('eslint').Scope.Scope} scope
     */
    function isGlobalObject(node, scope) {
      if (node.type !== 'Identifier' || !GLOBAL_OBJECTS.has(node.name)) return false;
      /** @type {import('eslint').Scope.Scope | null} */
      let current = scope;
      while (current !== null) {
        const variable = current.set.get(node.name);
        if (variable !== undefined) return variable.defs.length === 0;
        current = current.upper;
      }
      return true;
    }

    /**
     * @param {import('estree').Node} node
     * @param {string} source
     */
    function check(node, source) {
      if (isRelativeSpecifier(source)) {
        const resolved = path.resolve(path.dirname(context.filename), source);
        const rel = path.relative(DESKTOP_SRC_ROOT, resolved);
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
          context.report({ node, messageId: 'escapesSrc', data: { source } });
        }
        return;
      }
      if (!isDesktopImportAllowed(source, allow)) {
        context.report({ node, messageId: 'notAllowed', data: { source } });
      }
    }

    return {
      Program(node) {
        if (PLAIN_JS_EXT.test(context.filename)) {
          context.report({ node, messageId: 'noPlainJs' });
        }
      },
      'Program:exit'(programNode) {
        /** @type {import('eslint').Scope.Scope} */
        let globalScope = context.sourceCode.getScope(programNode);
        while (globalScope.upper !== null) globalScope = globalScope.upper;
        const reported = new Set();
        for (const ref of globalScope.through) {
          if (BANNED_GLOBALS.has(ref.identifier.name) && !reported.has(ref.identifier)) {
            reported.add(ref.identifier);
            context.report({
              node: ref.identifier,
              messageId: 'bannedGlobal',
              data: { name: ref.identifier.name },
            });
          }
        }
        for (const variable of globalScope.variables) {
          if (variable.defs.length > 0 || !BANNED_GLOBALS.has(variable.name)) continue;
          for (const ref of variable.references) {
            if (!reported.has(ref.identifier)) {
              reported.add(ref.identifier);
              context.report({
                node: ref.identifier,
                messageId: 'bannedGlobal',
                data: { name: variable.name },
              });
            }
          }
        }
      },
      ImportDeclaration(node) {
        const source = staticStringValue(node.source);
        if (source !== null) check(node.source, source);
      },
      ExportNamedDeclaration(node) {
        const source = staticStringValue(node.source);
        if (source !== null && node.source) check(node.source, source);
      },
      ExportAllDeclaration(node) {
        const source = staticStringValue(node.source);
        if (source !== null) check(node.source, source);
      },
      ImportExpression(node) {
        const source = staticStringValue(node.source);
        if (source === null) {
          context.report({ node: node.source, messageId: 'dynamicImport' });
          return;
        }
        check(node.source, source);
      },
      MemberExpression(node) {
        if (!isGlobalObject(node.object, context.sourceCode.getScope(node))) return;
        if (!node.computed) {
          if (node.property.type === 'Identifier' && BANNED_GLOBALS.has(node.property.name)) {
            context.report({
              node: node.property,
              messageId: 'bannedGlobalAccess',
              data: { name: node.property.name },
            });
          }
          return;
        }
        const key = staticStringValue(node.property);
        if (key === null) {
          context.report({ node: node.property, messageId: 'dynamicGlobalAccess' });
          return;
        }
        if (BANNED_GLOBALS.has(key)) {
          context.report({
            node: node.property,
            messageId: 'bannedGlobalAccess',
            data: { name: key },
          });
        }
      },
      VariableDeclarator(node) {
        if (
          node.id.type !== 'ObjectPattern' ||
          !node.init ||
          !isGlobalObject(node.init, context.sourceCode.getScope(node))
        ) {
          return;
        }
        for (const prop of node.id.properties) {
          if (prop.type === 'RestElement') {
            context.report({ node: prop, messageId: 'dynamicGlobalAccess' });
            continue;
          }
          if (prop.computed) {
            const key = staticStringValue(prop.key);
            if (key === null) {
              context.report({ node: prop.key, messageId: 'dynamicGlobalAccess' });
            } else if (BANNED_GLOBALS.has(key)) {
              context.report({
                node: prop.key,
                messageId: 'bannedGlobalAccess',
                data: { name: key },
              });
            }
          } else {
            const name =
              prop.key.type === 'Identifier' ? prop.key.name : staticStringValue(prop.key);
            if (name !== null && BANNED_GLOBALS.has(name)) {
              context.report({
                node: prop.key,
                messageId: 'bannedGlobalAccess',
                data: { name },
              });
            }
          }
        }
      },
      TSImportEqualsDeclaration(/** @type {any} */ node) {
        if (node.moduleReference?.type === 'TSExternalModuleReference') {
          const source = staticStringValue(node.moduleReference.expression);
          if (source !== null) check(node.moduleReference.expression, source);
        }
      },
    };
  },
};

const frisketPlugin = {
  rules: {
    'desktop-import-allowlist': desktopImportAllowlistRule,
  },
};

/** Spread a noctcore preset onto the TypeScript files with the typescript-eslint parser. */
const onTs = (/** @type {Record<string, unknown>} */ preset) => ({
  ...preset,
  files: TS,
  languageOptions: { parser: tseslint.parser },
});

/**
 * The layer rules. Each named ban is a set of modules; each layer lists the bans that apply to
 * its files. Bans merge per file, so a file in two layers gets both sets.
 */
const layers = {
  bans: {
    noApps: [
      {
        modules: ['@frisket/desktop', '@frisket/sidecar', '**/apps/**'],
        message: 'Packages never depend on an app.',
      },
    ],
    // Apps are leaves: neither app imports the other, by package name or by relative path.
    notSidecar: [
      {
        modules: ['@frisket/sidecar', '@frisket/sidecar/*', '**/apps/**', '**/sidecar/**'],
        message:
          'Apps never import each other; the desktop reaches the sidecar over the wire protocol.',
      },
    ],
    notDesktop: [
      {
        modules: ['@frisket/desktop', '@frisket/desktop/*', '**/apps/**', '**/desktop/**'],
        message: 'Apps never import each other; shared code belongs in a package.',
      },
    ],
    noUi: [
      {
        modules: ['@frisket/tokens', '@frisket/tokens/*', 'react', 'react-dom', '@tauri-apps/*'],
        message: 'Providers and the sidecar never depend on the UI.',
      },
    ],
    noWorkspaceDeps: [
      {
        modules: ['@frisket/*'],
        message: 'This package is a leaf: it imports no other workspace package.',
      },
    ],
    noIo: [
      {
        modules: ['node:*', 'fs', 'path', 'child_process', 'os', 'http', 'https', 'net'],
        message:
          'No direct IO here: core and contracts stay pure, the UI reaches the machine through the sidecar.',
      },
    ],
    noPackageSources: [
      {
        modules: ['**/packages/**'],
        message: 'Import a package by its name and public entry point.',
      },
    ],
    noAgentSdk: [
      {
        modules: ['@anthropic-ai/claude-agent-sdk'],
        message: 'Only providers/src/claude/sdk.ts imports the Agent SDK; use its re-exports.',
      },
    ],
  },
  layers: [
    { files: ['packages/**'], bans: ['noApps'] },
    { files: ['packages/core/src/**'], bans: ['noWorkspaceDeps', 'noIo', 'noUi'] },
    { files: ['packages/contracts/src/**'], bans: ['noWorkspaceDeps', 'noIo', 'noUi'] },
    { files: ['packages/tokens/src/**'], bans: ['noWorkspaceDeps'] },
    { files: ['packages/providers/src/**'], bans: ['noUi'] },
    { files: ['apps/sidecar/**'], bans: ['noUi', 'noPackageSources', 'notDesktop'] },
    { files: ['apps/desktop/**'], bans: ['notSidecar'] },
    { files: ['packages/providers/src/**', 'apps/**'], bans: ['noAgentSdk'] },
  ],
};

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/.turbo/**',
      '**/coverage/**',
      'apps/desktop/src-tauri/target/**',
      'apps/desktop/src-tauri/gen/**',
      // The starter templates are standalone apps with their own dependencies and tsconfig; they
      // are type checked and built by the template smoke job, not linted with the repo's rules.
      'templates/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked.map((config) => ({ ...config, files: TS })),
  ...tseslint.configs.stylisticTypeChecked.map((config) => ({ ...config, files: TS })),
  {
    files: TS,
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    files: JS,
    languageOptions: { globals: { ...globals.node } },
  },

  // React
  {
    files: ['**/*.tsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },

  // The noctcore plugins. react and code-quality use their strict presets (house rules on).
  onTs(react.configs.strict),
  onTs(codeQuality.configs.strict),
  onTs(architecture.configs.recommended),
  onTs(monorepo.configs.recommended),
  onTs(security.configs.recommended),
  onTs(asyncSafety.configs.recommended),
  { ...codeQuality.configs.tests, languageOptions: { parser: tseslint.parser } },

  // Boundaries.
  {
    files: TS,
    rules: {
      'noctcore-architecture/barrel-purity': 'error',
      'noctcore-architecture/max-import-depth': ['error', { max: 2 }],
      'noctcore-architecture/no-restricted-imports-layered': ['error', layers],
      'noctcore-monorepo/no-deep-package-imports': [
        'error',
        { scopes: ['@frisket'], allowedSubpaths: ['testing', 'tokens.css', 'tailwind.css'] },
      ],
      'noctcore-monorepo/no-unexported-subpath-import': ['error', { scopes: ['@frisket'] }],
    },
  },
  // Fail-closed import allowlist for the desktop UI layer (every JS/TS extension under src/).
  {
    files: ['apps/desktop/src/**/*.cts'],
    languageOptions: { parser: tseslint.parser },
  },
  {
    files: ['apps/desktop/src/**/*.jsx'],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
  },
  {
    files: DESKTOP_SRC_FILES,
    ignores: DESKTOP_TEST_FILES,
    plugins: { frisket: frisketPlugin },
    rules: {
      'frisket/desktop-import-allowlist': ['error', { allow: DESKTOP_ALLOWED_IMPORTS }],
    },
  },
  {
    files: DESKTOP_TEST_FILES,
    plugins: { frisket: frisketPlugin },
    rules: {
      'frisket/desktop-import-allowlist': [
        'error',
        { allow: [...DESKTOP_ALLOWED_IMPORTS, ...DESKTOP_TEST_ALLOWED_IMPORTS] },
      ],
    },
  },
  // The sidecar's process entry owns its shutdown path, which ends with an explicit exit.
  {
    files: TS,
    rules: {
      'noctcore-code-quality/no-process-exit': [
        'error',
        {
          allowIn: [
            '**/scripts/**',
            '**/bin/**',
            '**/cli/**',
            '**/*.config.{ts,js,mjs,cjs,cts,mts}',
            'apps/sidecar/src/main.ts',
          ],
        },
      ],
    },
  },
  // The one file allowed to import the Agent SDK.
  {
    files: ['packages/providers/src/claude/sdk.ts'],
    rules: {
      'noctcore-architecture/no-restricted-imports-layered': [
        'error',
        { ...layers, layers: layers.layers.filter((layer) => !layer.bans.includes('noAgentSdk')) },
      ],
    },
  },
  // Plain JS config and tooling files are not in a tsconfig project.
  { files: JS, ...tseslint.configs.disableTypeChecked },
);
