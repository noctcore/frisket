// @ts-check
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
const JS = ['**/*.{js,mjs}'];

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
    noProviders: [
      {
        modules: ['@frisket/providers', '@frisket/providers/*', '@anthropic-ai/*'],
        message: 'The UI talks to providers only through the sidecar and the contracts.',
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
    { files: ['apps/desktop/src/**'], bans: ['noProviders', 'noIo', 'noPackageSources'] },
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
