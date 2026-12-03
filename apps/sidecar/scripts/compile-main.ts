/**
 * The build entry. It runs unconditionally: a "was I started directly" guard compares paths and
 * silently skips the build when the script is reached through a symlink, a junction or a subst
 * drive. `--dry-run` prints the output path without compiling.
 */
import { compileSidecar } from './compile.ts';

compileSidecar(process.argv.includes('--dry-run'));
