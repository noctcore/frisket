import { isAbsolute, relative, resolve, sep } from 'node:path';

import { hasHiddenCharacters } from '@frisket/contracts';

import { isInsideFolder, isProtectedPath } from './project-paths.ts';

/**
 * Commands that act on the files they name and nothing else. Anything that runs other code
 * (package scripts, `xargs`, `sh`, interpreters), reaches the network or can execute through a
 * flag (`sed`, `awk`, `sort`, `rg --pre`) is left out on purpose: such a command always asks.
 */
const FILE_COMMANDS = new Set([
  'cat',
  'cp',
  'diff',
  'echo',
  'find',
  'grep',
  'head',
  'ls',
  'mkdir',
  'mv',
  'pwd',
  'rm',
  'stat',
  'tail',
  'touch',
  'tree',
  'wc',
]);

/** Commands whose path arguments are changed or removed: never the project folder itself. */
const WRITING_COMMANDS = new Set(['cp', 'mv', 'rm', 'touch', 'mkdir']);

/** `git` subcommands that only read the repository. */
const GIT_READS = new Set(['status', 'diff', 'log', 'show', 'ls-files']);

/** `find` actions that run a command, delete or write a file. */
const FIND_ACTIONS = /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/;

/**
 * Characters that make the shell do more than run the words it reads: expansions, command
 * substitution, process substitution, escapes, line breaks, background jobs and home folders.
 * A command holding any of them is not judged at all; it asks.
 */
const UNSAFE = /[$`\\\n\r~]|<\(|>\(/;

/** The ways one command is chained to the next. A lone `&` (background job) is refused above. */
const CHAIN = new Set(['&&', '||', ';', '|']);

/** Redirections; the word after them is a path the shell opens. */
const REDIRECT = /^(\d?>>?|&>>?|<)$/;

/** Split a command into words and operators. Null when the quoting does not close. */
function words(command: string): string[] | null {
  const out: string[] = [];
  let current = '';
  let has = false;
  let quote: '"' | "'" | null = null;
  const push = (): void => {
    if (has) out.push(current);
    current = '';
    has = false;
  };
  for (let index = 0; index < command.length; index += 1) {
    const char = command.charAt(index);
    if (quote !== null) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      has = true;
      continue;
    }
    if (char === ' ' || char === '\t') {
      push();
      continue;
    }
    const two = command.slice(index, index + 2);
    if (two === '&&' || two === '||' || two === '>>') {
      push();
      out.push(two);
      index += 1;
      continue;
    }
    if (char === ';' || char === '|' || char === '<' || char === '&') {
      push();
      out.push(char);
      continue;
    }
    if (char === '>') {
      // `2>` and `2>>` keep their stream number.
      const stream = has && /^\d$/.test(current) ? current : '';
      if (stream !== '') {
        current = '';
        has = false;
      } else push();
      const append = command.charAt(index + 1) === '>';
      out.push(`${stream}>${append ? '>' : ''}`);
      if (append) index += 1;
      // `2>&1` duplicates a stream: its target is the `&1`, not a background job.
      const duplicate = /^&\d/.exec(command.slice(index + 1, index + 3));
      if (duplicate !== null) {
        out.push(duplicate[0]);
        index += 2;
      }
      continue;
    }
    current += char;
    has = true;
  }
  if (quote !== null) return null;
  push();
  return out;
}

/** True when the word names a place outside `root`, or the project's `.git` or `.frisket`. */
function reachesOut(root: string, cwd: string, word: string): boolean {
  if (word === '') return false;
  const target = resolve(cwd, word);
  if (!isInsideFolder(root, target)) return true;
  return isProtectedPath(target, root);
}

/** True when `path` is the project folder itself (or contains it). */
function isRootOrAbove(root: string, path: string): boolean {
  const rel = relative(resolve(root), path);
  return rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

/** The arguments of one command, with flag values (`--out=x`) split off so they are judged too. */
function argumentsOf(args: readonly string[]): { paths: string[]; flags: string[] } {
  const paths: string[] = [];
  const flags: string[] = [];
  for (const arg of args) {
    if (arg.startsWith('-') && arg.length > 1) {
      flags.push(arg);
      const equals = arg.indexOf('=');
      if (equals !== -1) paths.push(arg.slice(equals + 1));
    } else paths.push(arg);
  }
  return { paths, flags };
}

/**
 * Judge one simple command (no operators) run in `cwd`. Returns the new working folder for a
 * `cd`, the same one for a command that stays inside, or null when it may reach outside.
 */
function judgeSimple(root: string, cwd: string, segment: readonly string[]): string | null {
  const [name, ...args] = segment;
  if (name === undefined) return null;
  if (name === 'cd') {
    if (args.length !== 1 || args[0] === undefined || args[0] === '-') return null;
    const target = resolve(cwd, args[0]);
    return isInsideFolder(root, target) && !isProtectedPath(target, root) ? target : null;
  }
  const { paths, flags } = argumentsOf(args);
  if (name === 'git') {
    // Nothing may come before the subcommand: `-c` and `-C` change what git runs and where.
    if (paths[0] === undefined || !GIT_READS.has(paths[0]) || args[0] !== paths[0]) return null;
    // `--output` writes a file and `--ext-diff` runs a configured program.
    if (flags.some((flag) => /^--(output|ext-diff|textconv)/.test(flag))) return null;
    return paths.slice(1).some((word) => reachesOut(root, cwd, word)) ? null : cwd;
  }
  if (!FILE_COMMANDS.has(name)) return null;
  if (name === 'find' && args.some((arg) => FIND_ACTIONS.test(arg))) return null;
  if (paths.some((word) => reachesOut(root, cwd, word))) return null;
  if (WRITING_COMMANDS.has(name)) {
    // A glob or the project folder itself would sweep up `.git` and `.frisket` with it.
    if (paths.some((word) => /[*?[\]{}]/.test(word))) return null;
    if (paths.some((word) => isRootOrAbove(root, resolve(cwd, word)))) return null;
  }
  return cwd;
}

/**
 * True only when a shell command can be shown to stay inside the project folder `root`: every
 * command in it is a plain file command (or a read-only `git`), every path it names (arguments,
 * flag values, redirections, `cd` targets) lies inside `root` and outside its `.git` and
 * `.frisket` folders, and nothing in it expands, substitutes or escapes. Anything this check
 * cannot read is treated as reaching outside, so the call asks. The check is lexical: a link
 * inside the project that points outside it is not followed.
 */
export function shellStaysInside(command: string, root: string): boolean {
  if (command.trim() === '' || UNSAFE.test(command) || hasHiddenCharacters(command)) return false;
  const tokens = words(command);
  if (tokens === null) return false;
  let cwd = resolve(root);
  let segment: string[] = [];
  const finish = (): boolean => {
    const next = judgeSimple(root, cwd, segment);
    segment = [];
    if (next === null) return false;
    cwd = next;
    return true;
  };
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? '';
    if (token === '&') return false;
    if (CHAIN.has(token)) {
      if (!finish()) return false;
      continue;
    }
    if (REDIRECT.test(token)) {
      const target = tokens[index + 1];
      if (target === undefined || CHAIN.has(target) || REDIRECT.test(target)) return false;
      index += 1;
      // `2>&1` style duplication and the null device go nowhere.
      if (/^&\d$/.test(target) || target === '/dev/null') continue;
      if (reachesOut(root, cwd, target) || isRootOrAbove(root, resolve(cwd, target))) return false;
      continue;
    }
    segment.push(token);
  }
  return finish();
}
