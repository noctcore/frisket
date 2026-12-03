import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { IMetaCtx, IMetaRule, IViolation } from '@noctcore/harness';

const RULE = 'desktop-deps-allowlisted';
const DESKTOP_MANIFEST = 'apps/desktop/package.json';

interface IManifest {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

interface IEslintConfigExports {
  DESKTOP_ALLOWED_IMPORTS?: readonly string[];
  isDesktopImportAllowed?: (specifier: string, allowlist: readonly string[]) => boolean;
}

/**
 * Every runtime dependency declared in `apps/desktop/package.json` (including optional and peer
 * dependencies) must be listed in `DESKTOP_ALLOWED_IMPORTS` in `eslint.config.js`, so adding a
 * dependency fails the gate until it is allowlisted on purpose.
 */
export const desktopDepsAllowlisted: IMetaRule = {
  id: RULE,
  category: 'config',
  ciCritical: true,
  description: 'Every apps/desktop runtime dependency is in DESKTOP_ALLOWED_IMPORTS.',
  async runAsync(ctx: IMetaCtx): Promise<IViolation[]> {
    const raw = ctx.read(DESKTOP_MANIFEST);
    if (raw === null) {
      return [{ file: DESKTOP_MANIFEST, rule: RULE, message: 'apps/desktop/package.json missing' }];
    }
    const configUrl = pathToFileURL(join(ctx.root, 'eslint.config.js')).href;
    const mod = (await import(configUrl)) as IEslintConfigExports;
    const allowlist = mod.DESKTOP_ALLOWED_IMPORTS;
    const matcher = mod.isDesktopImportAllowed;
    if (!Array.isArray(allowlist) || typeof matcher !== 'function') {
      return [
        {
          file: 'eslint.config.js',
          rule: RULE,
          message:
            'eslint.config.js must export DESKTOP_ALLOWED_IMPORTS and isDesktopImportAllowed',
        },
      ];
    }
    const manifest = JSON.parse(raw) as IManifest;
    const deps = new Set([
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.optionalDependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}),
    ]);
    return [...deps]
      .filter((dep) => !matcher(dep, allowlist))
      .map((dep) => ({
        file: DESKTOP_MANIFEST,
        rule: RULE,
        message: `dependency '${dep}' is not in DESKTOP_ALLOWED_IMPORTS in eslint.config.js`,
      }));
  },
};
