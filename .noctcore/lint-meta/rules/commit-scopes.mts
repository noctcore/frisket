import type { IMetaCtx, IMetaRule, IViolation } from '@noctcore/harness';

const RULE = 'commit-scopes-cover-workspaces';

/** Every workspace folder name is an allowed commit scope, so a new package gets one too. */
export const commitScopesCoverWorkspaces: IMetaRule = {
  id: RULE,
  category: 'config',
  ciCritical: true,
  description: 'commitlint scope-enum lists every apps/* and packages/* folder name.',
  run(ctx: IMetaCtx): IViolation[] {
    const config = ctx.read('commitlint.config.js');
    if (config === null) {
      return [
        { file: 'commitlint.config.js', rule: RULE, message: 'commitlint config is missing' },
      ];
    }
    const workspaces = ctx
      .glob('{apps,packages}/*/package.json')
      .map((file) => file.split('/')[1] ?? '');
    return workspaces
      .filter((name) => !config.includes(`'${name}'`))
      .map((name) => ({
        file: 'commitlint.config.js',
        rule: RULE,
        message: `scope-enum is missing the workspace scope '${name}'`,
      }));
  },
};
