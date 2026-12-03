import type { IMetaCtx, IMetaRule, IViolation } from '@noctcore/harness';

const RULE = 'workspace-deps-declared';
const IMPORT = /from '(@frisket\/[a-z-]+)/g;

interface IManifest {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/**
 * A workspace may only import the @frisket packages it declares as `workspace:*` dependencies,
 * so the dependency graph in package.json is the real one and Turborepo orders builds correctly.
 */
export const workspaceDepsDeclared: IMetaRule = {
  id: RULE,
  category: 'config',
  ciCritical: true,
  description: 'Every imported @frisket/* package is a declared workspace:* dependency.',
  run(ctx: IMetaCtx): IViolation[] {
    const violations: IViolation[] = [];
    for (const manifestPath of ctx.glob('{apps,packages}/*/package.json')) {
      const manifest = JSON.parse(ctx.read(manifestPath) ?? '{}') as IManifest;
      const declared = { ...manifest.dependencies, ...manifest.devDependencies };
      const dir = manifestPath.slice(0, -'package.json'.length);
      for (const file of ctx.glob(`${dir}{src,scripts,vite-plugins}/**/*.{ts,tsx}`)) {
        for (const match of (ctx.read(file) ?? '').matchAll(IMPORT)) {
          const name = match[1] ?? '';
          if (name === manifest.name) continue;
          if (declared[name] !== 'workspace:*') {
            violations.push({
              file,
              rule: RULE,
              message: `imports ${name} but ${manifestPath} does not declare it as workspace:*`,
            });
          }
        }
      }
    }
    return violations;
  },
};
