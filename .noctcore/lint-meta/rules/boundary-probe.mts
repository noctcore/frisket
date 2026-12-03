import { join } from 'node:path';

import { ESLint } from 'eslint';
import type { IMetaCtx, IMetaRule, IViolation } from '@noctcore/harness';

const RULE = 'boundary-probe';
const BOUNDARY_RULES: ReadonlySet<string> = new Set([
  'noctcore-architecture/no-restricted-imports-layered',
  'frisket/desktop-import-allowlist',
  'no-eval',
  'no-new-func',
]);
const REEXPORT_FIXTURE_MANIFEST = '.noctcore/lint-meta/fixtures/reexport-banned/package.json';

interface IProbe {
  /** A repo-relative path the probe pretends to live at. It is never written to disk. */
  readonly file: string;
  readonly label: string;
  /** Literal TypeScript/JavaScript source to lint at `file`. */
  readonly code: string;
}

function staticImportProbe(file: string, specifier: string): IProbe {
  return {
    file,
    label: specifier,
    code: `import * as probe from '${specifier}';\nexport { probe };\n`,
  };
}

/**
 * Imports and loader patterns that must never pass lint. Each one is linted as text at a virtual
 * path inside the layer, so a config change that silently drops a guard fails the gate.
 */
export const BOUNDARY_PROBES: readonly IProbe[] = [
  staticImportProbe('apps/desktop/src/boundary-probe.ts', '@frisket/sidecar'),
  staticImportProbe('apps/desktop/src/boundary-probe.ts', '../../sidecar/src/registry.ts'),
  staticImportProbe('apps/desktop/src/boundary-probe.ts', '@frisket/providers'),
  staticImportProbe('apps/desktop/src/boundary-probe.ts', '@anthropic-ai/claude-agent-sdk'),
  staticImportProbe('apps/desktop/src/boundary-probe.ts', 'node:fs'),
  staticImportProbe(
    'apps/desktop/src/boundary-probe.ts',
    '../../../packages/providers/src/index.ts',
  ),
  staticImportProbe(
    'apps/desktop/src/boundary-probe.ts',
    'react/../../packages/providers/src/index.ts',
  ),
  staticImportProbe(
    'apps/desktop/src/boundary-probe.ts',
    'lucide-react/../../../../packages/providers/src/index.ts',
  ),
  // Exact Tauri package allowlist (no @tauri-apps/* wildcard) and prefix lookalikes.
  staticImportProbe('apps/desktop/src/boundary-probe.ts', '@tauri-apps/plugin-fs'),
  staticImportProbe('apps/desktop/src/boundary-probe.ts', 'tailwind-merge-evil'),
  staticImportProbe('apps/desktop/src/boundary-probe.ts', '@tanstack/react-router-evil'),
  // Test-only packages and test files must not be allowed in plain src files.
  staticImportProbe('apps/desktop/src/boundary-probe.ts', 'vitest'),
  staticImportProbe('apps/desktop/src/boundary-probe.ts', '@testing-library/react'),
  staticImportProbe('apps/desktop/src/boundary-probe.ts', './lib/sidecar-client.test.ts'),
  staticImportProbe('apps/desktop/src/boundary-probe.ts', './test-setup.ts'),
  // Dynamic import(), new URL(..., import.meta.url), TS import = require, import.meta.glob, eval/Function.
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'dynamic import(expr)',
    code: 'export const probe = (specifier: string) => import(specifier);\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'new Worker(new URL(..., import.meta.url))',
    code: "export const probe = new Worker(new URL('../../../sidecar/src/cli.ts', import.meta.url), { type: 'module' });\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'new SharedWorker(new URL(..., import.meta.url))',
    code: "export const probe = new SharedWorker(new URL('../../../sidecar/src/cli.ts', import.meta.url), { type: 'module' });\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'new URL(..., import.meta.url)',
    code: "export const probe = new URL('../../../../packages/providers/src/errors.ts', import.meta.url);\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'new URL(expr, import.meta.url)',
    code: 'export const probe = (target: string) => new URL(target, import.meta.url);\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: "import x = require('node:fs')",
    code: "import x = require('node:fs');\nexport { x };\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'import.meta.glob',
    code: "export const probe = import.meta.glob('../../../packages/**/*.ts');\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'import.meta.globEager',
    code: "export const probe = import.meta.globEager('../../../packages/**/*.ts');\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'eval',
    code: "export const probe = eval('1');\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'new Function',
    code: "export const probe = new Function('return 1');\n",
  },
  // Banned Node/CJS globals: unresolved, declared, aliased, and cast/unwrapped on global objects.
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'declare const require + call',
    code: "declare const require: (s: string) => unknown;\nexport const probe = require('../../../packages/providers/src/errors.ts');\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'declare function require + call',
    code: "declare function require(s: string): unknown;\nexport const probe = require('../../../packages/providers/src/errors.ts');\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'parameter named require',
    code: 'export function probe(require: unknown) {\n  return require;\n}\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'require (alias)',
    code: 'const r = require;\nexport { r };\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'process',
    code: "export const m = process.getBuiltinModule('node:fs');\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'createRequire',
    code: 'export const probe = () => createRequire(import.meta.url);\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'Buffer',
    code: "export const probe = Buffer.from('a');\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'global',
    code: 'export const probe = global;\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'setImmediate',
    code: 'export const probe = setImmediate(() => undefined);\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'clearImmediate',
    code: 'export const probe = clearImmediate;\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: "globalThis['require']",
    code: "export const r = globalThis['require'];\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'globalThis[key]',
    code: 'export const r = (key: string) => globalThis[key];\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: '(globalThis as unknown as Record).require',
    code: 'export const r = (globalThis as unknown as Record<string, unknown>).require;\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: "(globalThis as Record)['process']",
    code: "export const r = (globalThis as Record<string, unknown>)['process'];\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: '(window as unknown as { require }).require',
    code: 'export const r = (window as unknown as { require: unknown }).require;\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'globalThis!.require',
    code: 'export const r = globalThis!.require;\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: "(globalThis satisfies object)['process']",
    code: "export const r = (globalThis satisfies object)['process'];\n",
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'const g = globalThis',
    code: 'const g = globalThis;\nexport { g };\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    label: 'destructure require from globalThis',
    code: 'const { require: r } = globalThis;\nexport { r };\n',
  },
  // Desktop src is .ts/.tsx only: every other JS/TS extension must fail even without imports.
  {
    file: 'apps/desktop/src/boundary-probe.js',
    label: 'plain .js',
    code: 'export const probe = 1;\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.mjs',
    label: 'plain .mjs',
    code: 'export const probe = 1;\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.cjs',
    label: 'plain .cjs',
    code: 'const probe = 1;\nvoid probe;\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.jsx',
    label: 'plain .jsx',
    code: 'export const Probe = () => <div />;\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.mts',
    label: 'plain .mts',
    code: 'export const probe = 1;\n',
  },
  {
    file: 'apps/desktop/src/boundary-probe.cts',
    label: 'plain .cts',
    code: 'export const probe = 1;\n',
  },
  staticImportProbe('apps/desktop/src/boundary-probe.tsx', 'node:fs'),
  staticImportProbe('apps/desktop/src/boundary-probe.test.ts', 'node:fs'),
  staticImportProbe('apps/desktop/vite-plugins/boundary-probe.ts', '@frisket/sidecar'),
  staticImportProbe('apps/sidecar/src/boundary-probe.ts', '@frisket/desktop'),
  staticImportProbe('apps/sidecar/src/boundary-probe.ts', '../../desktop/src/App.tsx'),
  staticImportProbe('apps/sidecar/src/boundary-probe.ts', 'react'),
  staticImportProbe('packages/core/src/boundary-probe.ts', 'node:fs'),
  staticImportProbe('packages/core/src/boundary-probe.ts', '@frisket/contracts'),
  staticImportProbe('packages/contracts/src/boundary-probe.ts', 'node:path'),
  staticImportProbe('packages/providers/src/boundary-probe.ts', '@frisket/sidecar'),
  staticImportProbe('packages/providers/src/boundary-probe.ts', '@frisket/tokens'),
  staticImportProbe('packages/providers/src/boundary-probe.ts', '@anthropic-ai/claude-agent-sdk'),
  staticImportProbe('packages/templates/src/boundary-probe.ts', '@frisket/providers'),
  staticImportProbe('packages/templates/src/boundary-probe.ts', '@frisket/providers/testing'),
  staticImportProbe('packages/templates/src/boundary-probe.ts', '../../providers/src/index.ts'),
  staticImportProbe('packages/templates/src/boundary-probe.ts', '@frisket/contracts'),
  staticImportProbe('packages/templates/src/boundary-probe.ts', '../../contracts/src/index.ts'),
  staticImportProbe('packages/templates/src/boundary-probe.ts', '@frisket/tokens'),
  staticImportProbe('packages/templates/src/boundary-probe.ts', 'react'),
  staticImportProbe('packages/templates/src/boundary-probe.ts', '@anthropic-ai/claude-agent-sdk'),
  staticImportProbe('packages/templates/src/boundary-probe.ts', '@frisket/desktop'),
  staticImportProbe('packages/templates/src/boundary-probe.ts', '@frisket/sidecar'),
  staticImportProbe(
    'packages/templates/src/boundary-probe.ts',
    '../../../apps/sidecar/src/registry.ts',
  ),
  staticImportProbe('packages/templates/src/boundary-probe.ts', 'apps/sidecar/src/registry.ts'),
  staticImportProbe(
    'packages/templates/src/boundary-probe.ts',
    '../../../packages/core/src/index.ts',
  ),
  staticImportProbe('packages/templates/src/boundary-probe.ts', '../../core/src/index.ts'),
  staticImportProbe('packages/templates/src/boundary-probe.ts', '../../tokens/src/index.ts'),
  staticImportProbe('packages/templates/src/boundary-probe.ts', '../../other-package/src/index.ts'),
  staticImportProbe('packages/templates/scripts/boundary-probe.ts', '@frisket/providers'),
  staticImportProbe('packages/templates/scripts/boundary-probe.ts', '../../core/src/index.ts'),
];

function loadFixtureProbes(ctx: IMetaCtx): { probes: IProbe[]; violations: IViolation[] } {
  const raw = ctx.read(REEXPORT_FIXTURE_MANIFEST);
  if (raw === null) {
    return {
      probes: [],
      violations: [
        {
          file: REEXPORT_FIXTURE_MANIFEST,
          rule: RULE,
          message: 're-export fixture manifest is missing',
        },
      ],
    };
  }
  const parsed = JSON.parse(raw) as { name?: unknown };
  if (typeof parsed.name !== 'string' || parsed.name.length === 0) {
    return {
      probes: [],
      violations: [
        {
          file: REEXPORT_FIXTURE_MANIFEST,
          rule: RULE,
          message: 're-export fixture manifest must declare a package name',
        },
      ],
    };
  }
  return {
    probes: [
      staticImportProbe('apps/desktop/src/boundary-probe.ts', parsed.name),
      {
        file: 'apps/desktop/src/boundary-probe.ts',
        label: `import('${parsed.name}')`,
        code: `export const probe = () => import('${parsed.name}');\n`,
      },
      staticImportProbe('apps/desktop/src/boundary-probe.tsx', parsed.name),
      staticImportProbe('apps/desktop/src/boundary-probe.test.ts', parsed.name),
    ],
    violations: [],
  };
}

export const boundaryProbe: IMetaRule = {
  id: RULE,
  category: 'source-text',
  ciCritical: true,
  description: 'Every forbidden cross-layer import is rejected by the lint config.',
  async runAsync(ctx: IMetaCtx): Promise<IViolation[]> {
    // Only the boundary rules run, without type information: the probe files are virtual, so the
    // TypeScript project service cannot see them, and these rules inspect AST syntax and scopes.
    const eslint = new ESLint({
      cwd: ctx.root,
      ruleFilter: ({ ruleId }) => BOUNDARY_RULES.has(ruleId),
      overrideConfig: {
        files: ['**/boundary-probe.*'],
        languageOptions: { parserOptions: { projectService: false, project: null } },
      },
    });
    const fixture = loadFixtureProbes(ctx);
    const violations: IViolation[] = [...fixture.violations];
    for (const probe of [...BOUNDARY_PROBES, ...fixture.probes]) {
      const [result] = await eslint.lintText(probe.code, { filePath: join(ctx.root, probe.file) });
      const messages = result?.messages ?? [];
      const broken = messages.find((message) => message.ruleId === null);
      if (broken !== undefined) {
        violations.push({
          file: probe.file,
          rule: RULE,
          message: `probe did not lint (${probe.label}): ${broken.message}`,
        });
        continue;
      }
      if (
        !messages.some((message) => message.ruleId !== null && BOUNDARY_RULES.has(message.ruleId))
      ) {
        violations.push({
          file: probe.file,
          rule: RULE,
          message: `'${probe.label}' passes lint here; update the layer rules in eslint.config.js`,
        });
      }
    }
    return violations;
  },
};
