import type { IMetaCtx, IMetaRule, IViolation } from '@noctcore/harness';

const RULE = 'no-agent-instruction-files';

/**
 * The repo carries no per-repo agent instruction files (CLAUDE.md, .claude/). Contributor rules
 * live in CONTRIBUTING.md and are enforced by this gate, not by prose an agent may skip.
 */
export const noAgentInstructionFiles: IMetaRule = {
  id: RULE,
  category: 'config',
  ciCritical: true,
  description: 'No CLAUDE.md files and no .claude/ folder are committed.',
  run(ctx: IMetaCtx): IViolation[] {
    const tracked = ctx.exec('git ls-files');
    const files = tracked.code === 0 ? tracked.stdout.split('\n') : [];
    return files
      .filter((file) => /(^|\/)CLAUDE\.md$/.test(file) || /(^|\/)\.claude\//.test(file))
      .map((file) => ({
        file,
        rule: RULE,
        message: 'agent instruction files are not committed here',
      }));
  },
};
