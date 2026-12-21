import { isAbsolute, relative, resolve, sep } from 'node:path';

import { hasHiddenCharacters } from '@frisket/contracts';

import { isInsideFolder, isProtectedPath } from './project-paths.ts';

interface CommandRule {
  /** Short flag letters that take no value; a flag word may combine them (`-la`). */
  readonly flags: string;
  /** True when the command changes or removes what it names: never the project folder itself. */
  readonly writes: boolean;
  /** True when the command may run with no path at all (it then acts on the project folder). */
  readonly bare: boolean;
}

/**
 * The only commands that run without asking in `trust-project`, each with the flags it may
 * carry. Every one of them acts on the files it names and nothing else. Anything not listed,
 * including `git`, `cd`, `grep`, `find` and every package manager or interpreter, asks.
 */
const COMMANDS: ReadonlyMap<string, CommandRule> = new Map([
  ['ls', { flags: 'aAlhR1F', writes: false, bare: true }],
  ['pwd', { flags: '', writes: false, bare: true }],
  ['cat', { flags: 'n', writes: false, bare: false }],
  ['head', { flags: '', writes: false, bare: false }],
  ['tail', { flags: '', writes: false, bare: false }],
  ['wc', { flags: 'lwcm', writes: false, bare: false }],
  ['mkdir', { flags: 'p', writes: true, bare: false }],
  ['touch', { flags: '', writes: true, bare: false }],
  ['rm', { flags: 'rRf', writes: true, bare: false }],
  ['cp', { flags: 'rR', writes: true, bare: false }],
  ['mv', { flags: 'f', writes: true, bare: false }],
]);

/**
 * The characters a command may hold at all: letters, digits, spaces and the plain path
 * characters. Everything else (operators, redirections, expansions, globs, braces, quotes,
 * escapes, comments, line breaks, `~`, `=`) means the shell may do more than run one command on
 * the words it reads, so the command asks.
 */
const PLAIN = /^[A-Za-z0-9 ./_@%+,-]+$/;

/** True when `path` is the project folder itself or a folder above it. */
function isRootOrAbove(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

/**
 * The paths a shell command names, resolved against the project folder `root`, when it may run
 * without asking in `trust-project`; null when it must ask. It must be one simple command from
 * the short list above, written in plain characters only, with only the listed flags, and every
 * other word a relative path that stays inside `root` and outside its `.git` and `.frisket`
 * folders. A command that changes files may not name the project folder itself.
 *
 * The check reads the words only: the caller must still resolve the paths through links (the
 * broker does), because a link inside the project may point outside it.
 */
export function shellPaths(command: string, root: string): string[] | null {
  if (!PLAIN.test(command) || hasHiddenCharacters(command)) return null;
  const [name, ...args] = command.split(' ').filter((word) => word !== '');
  if (name === undefined) return null;
  const rule = COMMANDS.get(name);
  if (rule === undefined) return null;
  const base = resolve(root);
  const paths: string[] = [];
  for (const arg of args) {
    if (arg.startsWith('-')) {
      // Short flags from the list only: `-t/out`, `-f/etc/passwd` and every long flag ask.
      // The command is plain ASCII by now, so each UTF-16 unit is one letter.
      const letters = arg.slice(1);
      if (letters === '' || !new RegExp(`^[${rule.flags}]+$`).test(letters)) return null;
      continue;
    }
    if (isAbsolute(arg) || /^[A-Za-z]:/.test(arg)) return null;
    const target = resolve(base, arg);
    if (!isInsideFolder(base, target) || isProtectedPath(target, base)) return null;
    if (rule.writes && isRootOrAbove(base, target)) return null;
    paths.push(target);
  }
  if (paths.length === 0 && !rule.bare) return null;
  if (name === 'pwd' && paths.length > 0) return null;
  return paths;
}

/** True when {@link shellPaths} lets the command run: the lexical half of the check. */
export function shellStaysInside(command: string, root: string): boolean {
  return shellPaths(command, root) !== null;
}
