/**
 * The codegen entry. It runs unconditionally: a "was I started directly" guard compares paths
 * and silently skips the run when the script is reached through a symlink, a junction, a subst
 * drive or a differently cased drive letter, which would let `codegen:check` pass unchecked.
 *
 *   pnpm codegen         write the generated files
 *   pnpm codegen:check   exit 1 when a generated file is missing or out of date
 */
import { runCodegen } from './codegen.ts';

process.exitCode = runCodegen(process.argv.includes('--check'));
