import { isAbsolute, resolve } from 'node:path';

import { hasHiddenCharacters } from '@frisket/contracts';

import { isInsideFolder, isProtectedPath } from './project-paths.ts';

interface CommandRule {
  /** Short flag letters that take no value; a flag word may combine them (`-la`). */
  readonly flags: string;
  /** True when the command may run with no path at all (it then acts on the project folder). */
  readonly bare: boolean;
}

/**
 * The only commands that run without asking in `trust-project`, each with the flags it may
 * carry. Every one of them only reads the files it names. Anything not listed asks: every
 * command that changes files (they go through the file tools and proposals instead), `git`,
 * `cd`, `grep`, `find` and every package manager or interpreter.
 */
const COMMANDS: ReadonlyMap<string, CommandRule> = new Map([
  ['ls', { flags: 'aAlhR1F', bare: true }],
  ['pwd', { flags: '', bare: true }],
  ['cat', { flags: 'n', bare: false }],
  ['head', { flags: '', bare: false }],
  ['tail', { flags: '', bare: false }],
  ['wc', { flags: 'lwcm', bare: false }],
]);

/**
 * The characters a command may hold at all: letters, digits, spaces and the plain path
 * characters. Everything else (operators, redirections, expansions, globs, braces, quotes,
 * escapes, comments, line breaks, `~`, `=`) means the shell may do more than run one command on
 * the words it reads, so the command asks.
 */
const PLAIN = /^[A-Za-z0-9 ./_@%+,-]+$/;

/**
 * The paths a shell command names, resolved against the project folder `root`, when it may run
 * without asking in `trust-project`; null when it must ask. It must be one simple command from
 * the short list above, written in plain characters only, with only the listed flags, and every
 * other word a relative path that stays inside `root` and outside its `.git` and `.frisket`
 * folders.
 *
 * The check reads the words only: the caller must still resolve the paths through links and
 * refuse folders (the broker does), because a link inside the project may point outside it.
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
