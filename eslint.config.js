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

const TS = ['**/*.{ts,tsx,mts,cts}'];
const JS = ['**/*.{js,mjs,cjs}'];
const DESKTOP_SRC_ROOT = path.resolve(import.meta.dirname, 'apps', 'desktop', 'src');
const DESKTOP_SRC_FILES = ['apps/desktop/src/**/*.{ts,tsx,mts,cts,js,mjs,cjs,jsx}'];
const DESKTOP_TEST_FILES = [
  'apps/desktop/src/**/*.test.{ts,tsx,mts,cts,js,mjs,cjs,jsx}',
  'apps/desktop/src/test-setup.ts',
];

/**
 * Packages that `apps/desktop/src` may import. The desktop UI layer fails closed: any new UI
 * dependency must be added here on purpose (one entry per exact package). Keep this list in sync
 * with runtime `dependencies` in `apps/desktop/package.json`.
 */
export const DESKTOP_ALLOWED_IMPORTS = [
  '@frisket/contracts',
  '@frisket/core',
  '@frisket/tokens',
  '@tauri-apps/api',
  '@tauri-apps/plugin-opener',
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
  // The landing template's selection overlay, through the vitest alias in apps/desktop: the shell
  // tests run it against the message schema the shell accepts. Test files only.
  'landing-template-overlay',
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

const DISALLOWED_DESKTOP_EXT = /\.(?:js|mjs|cjs|jsx|mts|cts)$/i;
const DESKTOP_TEST_TARGET = /(?:^|[\\/])(?:test-setup(?:\.[^\\/]+)?|[^\\/]+\.test\.[^\\/]+)$/i;
const BANNED_GLOBALS = new Set([
  'require',
  'module',
  'exports',
  '__dirname',
  '__filename',
  'process',
  'createRequire',
  'Buffer',
  'global',
  'setImmediate',
  'clearImmediate',
]);
const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self']);

/**
 * Unwrap TypeScript type assertions, non-null assertions, satisfies, optional chain wrappers, and
 * parentheses so global-object checks cannot be bypassed by casts like `(globalThis as any)`.
 *
 * @param {any} node
 */
function unwrapExpression(node) {
  let current = node;
  while (
    current &&
    (current.type === 'TSAsExpression' ||
      current.type === 'TSNonNullExpression' ||
      current.type === 'TSSatisfiesExpression' ||
      current.type === 'TSTypeAssertion' ||
      current.type === 'ChainExpression' ||
      current.type === 'ParenthesizedExpression')
  ) {
    current = current.expression;
  }
  return current;
}

/**
 * Return true when an AST subtree contains `import.meta` (e.g. `import.meta.url`).
 *
 * @param {any} root
 */
function containsImportMeta(root) {
  if (!root || typeof root !== 'object') return false;
  if (
    root.type === 'MetaProperty' &&
    root.meta?.name === 'import' &&
    root.property?.name === 'meta'
  ) {
    return true;
  }
  for (const [key, value] of Object.entries(root)) {
    if (key === 'parent' || value === null || typeof value !== 'object') continue;
    if (Array.isArray(value)) {
      if (value.some((item) => containsImportMeta(item))) return true;
    } else if (containsImportMeta(value)) {
      return true;
    }
  }
  return false;
}

/**
 * Fail-closed import allowlist for `apps/desktop/src`. Enforces `.ts`/`.tsx`-only sources (rejects
 * `.js`, `.mjs`, `.cjs`, `.jsx`, `.mts`, `.cts`), static imports, re-exports, dynamic `import()`
 * (static string literals only), TS `import = require(...)`, intra-`src` relative imports, bans
 * `import.meta.glob` / `import.meta.globEager`, and rejects any reference, call, or declaration
 * named after a Node/CJS loader global (`require`, `module`, `exports`, `__dirname`, `__filename`,
 * `process`, `createRequire`, `Buffer`, `global`, `setImmediate`, `clearImmediate`) as well as
 * static/computed access, destructuring, or aliasing of `globalThis`/`window`/`self`.
 */
const desktopImportAllowlistRule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Allow only .ts/.tsx files, listed packages, and intra-src relative imports in apps/desktop/src.',
    },
    schema: [
      {
        type: 'object',
        additionalProperties: false,
        required: ['allow'],
        properties: {
          allow: { type: 'array', items: { type: 'string' }, uniqueItems: true },
          allowTestImports: { type: 'boolean' },
        },
      },
    ],
    messages: {
      noDisallowedExt: 'Only .ts and .tsx files are allowed in apps/desktop/src.',
      notAllowed:
        '`{{source}}` is not in the desktop UI import allowlist (DESKTOP_ALLOWED_IMPORTS in eslint.config.js).',
      escapesSrc:
        'Relative import `{{source}}` escapes apps/desktop/src; import shared code through an allowlisted package.',
      noTestImport:
        'Non-test files in apps/desktop/src may not import test files or test-setup (`{{source}}`).',
      dynamicImport:
        'Dynamic import() in apps/desktop/src must use a static string literal so it can be checked against DESKTOP_ALLOWED_IMPORTS.',
      dynamicImportMetaUrl:
        'new URL(..., import.meta.url) in apps/desktop/src must use a static string literal so it can be checked against DESKTOP_ALLOWED_IMPORTS.',
      noImportMetaGlob:
        'import.meta.glob and import.meta.globEager are not allowed in apps/desktop/src.',
      bannedGlobal: 'Identifier `{{name}}` is not allowed in apps/desktop/src.',
      bannedGlobalDecl: 'Declaring `{{name}}` is not allowed in apps/desktop/src.',
      bannedGlobalAccess:
        'Accessing `{{name}}` on a global object is not allowed in apps/desktop/src.',
      dynamicGlobalAccess:
        'Computed property access on globalThis/window/self in apps/desktop/src must use a static string literal.',
      noGlobalAlias: 'Aliasing globalThis/window/self is not allowed in apps/desktop/src.',
    },
  },
  /** @param {import('eslint').Rule.RuleContext} context */
  create(context) {
    const option =
      /** @type {{ allow?: readonly string[]; allowTestImports?: boolean } | undefined} */ (
        context.options[0]
      );
    const allow = option?.allow ?? [];
    const allowTestImports = option?.allowTestImports === true;

    /**
     * @param {any} node
     * @param {import('eslint').Scope.Scope} scope
     */
    function isGlobalObject(node, scope) {
      const target = unwrapExpression(node);
      if (!target || target.type !== 'Identifier' || !GLOBAL_OBJECTS.has(target.name)) return false;
      /** @type {import('eslint').Scope.Scope | null} */
      let current = scope;
      while (current !== null) {
        const variable = current.set.get(target.name);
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
      const cleanSource = source.split(/[?#]/, 1)[0] ?? source;
      if (isRelativeSpecifier(cleanSource)) {
        const resolved = path.resolve(path.dirname(context.filename), cleanSource);
        const rel = path.relative(DESKTOP_SRC_ROOT, resolved);
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
          context.report({ node, messageId: 'escapesSrc', data: { source } });
          return;
        }
        if (!allowTestImports && DESKTOP_TEST_TARGET.test(rel)) {
          context.report({ node, messageId: 'noTestImport', data: { source } });
        }
        return;
      }
      if (!isDesktopImportAllowed(cleanSource, allow)) {
        context.report({ node, messageId: 'notAllowed', data: { source } });
      }
    }

    /**
     * Walk every scope in the file so both unresolved globals (`through`) and any local or ambient
     * declaration (`declare const require`, `declare function require`, variables, parameters,
     * import aliases) named after a banned global are reported.
     *
     * @param {import('eslint').Scope.Scope} scope
     * @param {Set<unknown>} reported
     */
    function visitScope(scope, reported) {
      for (const variable of scope.variables) {
        if (!BANNED_GLOBALS.has(variable.name)) continue;
        for (const def of variable.defs) {
          if (def.name && !reported.has(def.name)) {
            reported.add(def.name);
            context.report({
              node: def.name,
              messageId: 'bannedGlobalDecl',
              data: { name: variable.name },
            });
          }
        }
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
      for (const child of scope.childScopes) {
        visitScope(child, reported);
      }
    }

    return {
      Program(node) {
        if (DISALLOWED_DESKTOP_EXT.test(context.filename)) {
          context.report({ node, messageId: 'noDisallowedExt' });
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
        visitScope(globalScope, reported);
      },
      CallExpression(node) {
        const callee = unwrapExpression(node.callee);
        if (!callee || callee.type !== 'Identifier' || !BANNED_GLOBALS.has(callee.name)) return;
        context.report({ node, messageId: 'bannedGlobal', data: { name: callee.name } });
        if (callee.name === 'require') {
          const arg = node.arguments[0];
          const source = arg && arg.type !== 'SpreadElement' ? staticStringValue(arg) : null;
          if (source !== null) check(arg, source);
        }
      },
      NewExpression(node) {
        const callee = unwrapExpression(node.callee);
        const isUrlCtor =
          (callee?.type === 'Identifier' && callee.name === 'URL') ||
          (callee?.type === 'MemberExpression' &&
            !callee.computed &&
            callee.property.type === 'Identifier' &&
            callee.property.name === 'URL' &&
            isGlobalObject(callee.object, context.sourceCode.getScope(node)));
        if (!isUrlCtor || node.arguments.length < 2 || !containsImportMeta(node.arguments[1])) {
          return;
        }
        const arg0 = node.arguments[0];
        const source = arg0 && arg0.type !== 'SpreadElement' ? staticStringValue(arg0) : null;
        if (source === null) {
          context.report({ node: arg0 ?? node, messageId: 'dynamicImportMetaUrl' });
          return;
        }
        check(arg0, source);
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
        const obj = unwrapExpression(node.object);
        if (
          obj &&
          obj.type === 'MetaProperty' &&
          obj.meta.name === 'import' &&
          obj.property.name === 'meta'
        ) {
          const propName = node.computed
            ? staticStringValue(node.property)
            : node.property.type === 'Identifier'
              ? node.property.name
              : null;
          if (propName === null || propName === 'glob' || propName === 'globEager') {
            context.report({ node, messageId: 'noImportMetaGlob' });
          }
          return;
        }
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
        if (!node.init || !isGlobalObject(node.init, context.sourceCode.getScope(node))) return;
        if (node.id.type !== 'ObjectPattern') {
          context.report({ node, messageId: 'noGlobalAlias' });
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
      AssignmentExpression(node) {
        if (isGlobalObject(node.right, context.sourceCode.getScope(node))) {
          context.report({ node, messageId: 'noGlobalAlias' });
        }
      },
      AssignmentPattern(node) {
        if (isGlobalObject(node.right, context.sourceCode.getScope(node))) {
          context.report({ node, messageId: 'noGlobalAlias' });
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
        message: 'Non-UI packages and the sidecar never depend on the UI.',
      },
    ],
    noProviders: [
      {
        modules: ['@frisket/providers', '@frisket/providers/*', '**/providers/**'],
        message: 'Templates never depend on the provider layer.',
      },
    ],
    noContracts: [
      {
        modules: ['@frisket/contracts', '@frisket/contracts/*', '**/contracts/**'],
        message:
          'Templates stay below the wire contracts layer; share domain types through @frisket/core.',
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
    // One named exception: packages/templates tests import the landing template's
    // frisket/plugins.ts through the `#landing-plugins` vitest alias (vitest.config.ts), so the
    // source stamp transform runs in the gate. Nothing else crosses this boundary.
    noTemplatesEscape: [
      {
        modules: ['../..', '**/tokens/**'],
        message:
          'Stay inside packages/templates; import allowed dependencies by package name instead of relative path.',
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
    {
      files: ['packages/templates/**'],
      bans: [
        'noUi',
        'noProviders',
        'noContracts',
        'noPackageSources',
        'noTemplatesEscape',
        'noAgentSdk',
      ],
    },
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
      // Generated by `pnpm showcase`: a scratch copy of the landing template and the raw captures.
      'showcase-out/**',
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
    files: ['apps/desktop/src/**/*.jsx'],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
  },
  {
    files: DESKTOP_SRC_FILES,
    ignores: DESKTOP_TEST_FILES,
    plugins: { frisket: frisketPlugin },
    rules: {
      'frisket/desktop-import-allowlist': ['error', { allow: DESKTOP_ALLOWED_IMPORTS }],
      'no-eval': 'error',
      'no-new-func': 'error',
    },
  },
  {
    files: DESKTOP_TEST_FILES,
    plugins: { frisket: frisketPlugin },
    rules: {
      'frisket/desktop-import-allowlist': [
        'error',
        {
          allow: [...DESKTOP_ALLOWED_IMPORTS, ...DESKTOP_TEST_ALLOWED_IMPORTS],
          allowTestImports: true,
        },
      ],
      'no-eval': 'error',
      'no-new-func': 'error',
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
