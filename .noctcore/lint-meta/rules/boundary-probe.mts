import { join } from 'node:path';

import { ESLint } from 'eslint';
import type { IMetaCtx, IMetaRule, IViolation } from '@noctcore/harness';

const RULE = 'boundary-probe';
const LAYER_RULE = 'noctcore-architecture/no-restricted-imports-layered';

interface IProbe {
  /** A repo-relative path the probe pretends to live at. It is never written to disk. */
  readonly file: string;
  readonly specifier: string;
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

export const boundaryProbe: IMetaRule = {
  id: RULE,
  category: 'source-text',
  ciCritical: true,
  description: 'Every forbidden cross-layer import is rejected by the lint config.',
  async runAsync(ctx: IMetaCtx): Promise<IViolation[]> {
    // Only the layer rule runs, without type information: the probe files are virtual, so the
    // TypeScript project service cannot see them, and the layer rule reads only the specifier.
    const eslint = new ESLint({
      cwd: ctx.root,
      ruleFilter: ({ ruleId }) => ruleId === LAYER_RULE,
      overrideConfig: {
        files: ['**/boundary-probe.ts'],
        languageOptions: { parserOptions: { projectService: false, project: null } },
      },
    });
    const violations: IViolation[] = [];
    for (const probe of BOUNDARY_PROBES) {
      const code = `import * as probe from '${probe.specifier}';\nexport { probe };\n`;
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
      if (!messages.some((message) => message.ruleId === LAYER_RULE)) {
        violations.push({
          file: probe.file,
          rule: RULE,
          message: `importing '${probe.specifier}' here passes lint; add a layer ban in eslint.config.js`,
        });
      }
    }
    return violations;
  },
};
