import type { IMetaCtx, IMetaRule, IViolation } from '@noctcore/harness';

const RULE = 'apps-not-importable';
const ENTRY_FIELDS = ['exports', 'main', 'module', 'types'] as const;

interface IManifest {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

/**
 * Apps are leaves of the graph: they expose no entry point and nothing depends on them, so one
 * app can never reach into another (the desktop UI into the sidecar's provider registry, say).
 */
export const appsNotImportable: IMetaRule = {
  id: RULE,
  category: 'config',
  ciCritical: true,
  description: 'Apps declare no package entry point and no workspace depends on an app.',
  run(ctx: IMetaCtx): IViolation[] {
    const violations: IViolation[] = [];
    const appNames = new Set<string>();
    for (const manifestPath of ctx.glob('apps/*/package.json')) {
      const manifest = JSON.parse(ctx.read(manifestPath) ?? '{}') as Record<string, unknown>;
      if (typeof manifest.name === 'string') appNames.add(manifest.name);
      for (const field of ENTRY_FIELDS) {
        if (field in manifest) {
          violations.push({
            file: manifestPath,
            rule: RULE,
            message: `an app must not declare "${field}"; move shared code into a package`,
          });
        }
      }
    }
    for (const manifestPath of ctx.glob('{apps,packages}/*/package.json')) {
      const manifest = JSON.parse(ctx.read(manifestPath) ?? '{}') as IManifest;
      const declared = {
        ...manifest.dependencies,
        ...manifest.devDependencies,
        ...manifest.peerDependencies,
      };
      for (const name of Object.keys(declared)) {
        if (appNames.has(name) && name !== manifest.name) {
          violations.push({
            file: manifestPath,
            rule: RULE,
            message: `depends on the app ${name}; apps are not importable`,
          });
        }
      }
    }
    return violations;
  },
};
