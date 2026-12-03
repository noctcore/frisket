import { join } from 'node:path';

import { ESLint } from 'eslint';
import type { IMetaCtx, IMetaRule, IViolation } from '@noctcore/harness';

const RULE = 'boundary-probe';
const BOUNDARY_RULES: ReadonlySet<string> = new Set([
  'noctcore-architecture/no-restricted-imports-layered',
  'frisket/desktop-import-allowlist',
]);
const REEXPORT_FIXTURE_MANIFEST = '.noctcore/lint-meta/fixtures/reexport-banned/package.json';

interface IProbe {
  /** A repo-relative path the probe pretends to live at. It is never written to disk. */
  readonly file: string;
  readonly specifier: string;
  readonly kind?: 'static' | 'dynamic' | 'dynamic-expr';
}

/**
 * Imports that must never pass lint. Each one is linted as text at a virtual path inside the
 * layer, so a config change that silently drops a ban fails the gate instead of passing it.
 */
export const BOUNDARY_PROBES: readonly IProbe[] = [
  { file: 'apps/desktop/src/boundary-probe.ts', specifier: '@frisket/sidecar' },
  { file: 'apps/desktop/src/boundary-probe.ts', specifier: '../../sidecar/src/registry.ts' },
  { file: 'apps/desktop/src/boundary-probe.ts', specifier: '@frisket/providers' },
  { file: 'apps/desktop/src/boundary-probe.ts', specifier: '@anthropic-ai/claude-agent-sdk' },
  { file: 'apps/desktop/src/boundary-probe.ts', specifier: 'node:fs' },
  {
    file: 'apps/desktop/src/boundary-probe.ts',
    specifier: '../../../packages/providers/src/index.ts',
  },
  { file: 'apps/desktop/src/boundary-probe.ts', specifier: '<dynamic>', kind: 'dynamic-expr' },
  { file: 'apps/desktop/src/boundary-probe.tsx', specifier: 'node:fs' },
  { file: 'apps/desktop/src/boundary-probe.test.ts', specifier: 'node:fs' },
  { file: 'apps/desktop/src/boundary-probe.mts', specifier: 'node:fs' },
  { file: 'apps/desktop/vite-plugins/boundary-probe.ts', specifier: '@frisket/sidecar' },
  { file: 'apps/sidecar/src/boundary-probe.ts', specifier: '@frisket/desktop' },
  { file: 'apps/sidecar/src/boundary-probe.ts', specifier: '../../desktop/src/App.tsx' },
  { file: 'apps/sidecar/src/boundary-probe.ts', specifier: 'react' },
  { file: 'packages/core/src/boundary-probe.ts', specifier: 'node:fs' },
  { file: 'packages/core/src/boundary-probe.ts', specifier: '@frisket/contracts' },
  { file: 'packages/contracts/src/boundary-probe.ts', specifier: 'node:path' },
  { file: 'packages/providers/src/boundary-probe.ts', specifier: '@frisket/sidecar' },
  { file: 'packages/providers/src/boundary-probe.ts', specifier: '@frisket/tokens' },
  { file: 'packages/providers/src/boundary-probe.ts', specifier: '@anthropic-ai/claude-agent-sdk' },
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
      { file: 'apps/desktop/src/boundary-probe.ts', specifier: parsed.name },
      { file: 'apps/desktop/src/boundary-probe.ts', specifier: parsed.name, kind: 'dynamic' },
      { file: 'apps/desktop/src/boundary-probe.tsx', specifier: parsed.name },
      { file: 'apps/desktop/src/boundary-probe.test.ts', specifier: parsed.name },
      { file: 'apps/desktop/src/boundary-probe.mts', specifier: parsed.name },
    ],
    violations: [],
  };
}

function sourceForProbe(probe: IProbe): string {
  if (probe.kind === 'dynamic-expr') {
    return 'export const probe = (specifier: string) => import(specifier);\n';
  }
  if (probe.kind === 'dynamic') {
    return `export const probe = () => import('${probe.specifier}');\n`;
  }
  return `import * as probe from '${probe.specifier}';\nexport { probe };\n`;
}

export const boundaryProbe: IMetaRule = {
  id: RULE,
  category: 'source-text',
  ciCritical: true,
  description: 'Every forbidden cross-layer import is rejected by the lint config.',
  async runAsync(ctx: IMetaCtx): Promise<IViolation[]> {
    // Only the boundary rules run, without type information: the probe files are virtual, so the
    // TypeScript project service cannot see them, and these rules read only the specifier.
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
      const code = sourceForProbe(probe);
      const [result] = await eslint.lintText(code, { filePath: join(ctx.root, probe.file) });
      const messages = result?.messages ?? [];
      const broken = messages.find((message) => message.ruleId === null);
      if (broken !== undefined) {
        violations.push({
          file: probe.file,
          rule: RULE,
          message: `probe did not lint: ${broken.message}`,
        });
        continue;
      }
      if (
        !messages.some((message) => message.ruleId !== null && BOUNDARY_RULES.has(message.ruleId))
      ) {
        violations.push({
          file: probe.file,
          rule: RULE,
          message: `importing '${probe.specifier}' here passes lint; update the layer rules in eslint.config.js`,
        });
      }
    }
    return violations;
  },
};
