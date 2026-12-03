import type { IMetaRule } from '@noctcore/harness';
import {
  createLockfileRegistryResolutionsRule,
  createOnlyBuiltDependenciesHaveScriptsRule,
  createSingleVersionDependenciesRule,
} from '@noctcore/harness/rules';

import { appsNotImportable } from './rules/apps-not-importable.mts';
import { boundaryProbe } from './rules/boundary-probe.mts';
import { commitScopesCoverWorkspaces } from './rules/commit-scopes.mts';
import { desktopDepsAllowlisted } from './rules/desktop-deps-allowlist.mts';
import { licenseMit } from './rules/license-mit.mts';
import { noAgentInstructionFiles } from './rules/no-agent-instruction-files.mts';
import { workspaceDepsDeclared } from './rules/workspace-deps.mts';

export const META_RULES: IMetaRule[] = [
  createLockfileRegistryResolutionsRule(),
  createSingleVersionDependenciesRule({
    packages: ['typescript', 'react', 'react-dom', 'zod', 'vitest', 'tailwindcss'],
  }),
  createOnlyBuiltDependenciesHaveScriptsRule(),
  licenseMit,
  commitScopesCoverWorkspaces,
  workspaceDepsDeclared,
  noAgentInstructionFiles,
  appsNotImportable,
  desktopDepsAllowlisted,
  boundaryProbe,
];
