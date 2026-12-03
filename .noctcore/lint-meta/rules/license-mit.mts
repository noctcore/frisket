import type { IMetaCtx, IMetaRule, IViolation } from '@noctcore/harness';

const RULE = 'license-mit';

/** The repo is MIT licensed and every workspace says so. */
export const licenseMit: IMetaRule = {
  id: RULE,
  category: 'config',
  ciCritical: true,
  description: 'The repo has an MIT LICENSE file and every package is "license": "MIT".',
  run(ctx: IMetaCtx): IViolation[] {
    const violations: IViolation[] = [];
    if (ctx.read('LICENSE')?.startsWith('MIT License') !== true) {
      violations.push({ file: 'LICENSE', rule: RULE, message: 'the MIT LICENSE file is missing' });
    }
    for (const file of ['package.json', ...ctx.glob('{apps,packages}/*/package.json')]) {
      const text = ctx.read(file);
      if (text === null) continue;
      if ((JSON.parse(text) as { license?: string }).license !== 'MIT') {
        violations.push({ file, rule: RULE, message: 'must be "license": "MIT"' });
      }
    }
    return violations;
  },
};
