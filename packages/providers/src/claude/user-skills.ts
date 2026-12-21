import { createHash, randomBytes } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

import { isNetworkShape } from '../process/check-executable.ts';

/** The most skill folders, files, depth and bytes one load takes; anything past it is left out. */
export const SKILL_LIMITS = {
  skills: 100,
  files: 1000,
  depth: 5,
  bytes: 16 * 1024 * 1024,
} as const;

/** The name the skills plugin goes by; the model sees each skill as `frisket-user:<skill>`. */
export const USER_SKILLS_PLUGIN = 'frisket-user';

/** A skill folder name safe to use as a path segment and a skill name. */
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** A copy older than this that no current load uses is removed on the next load. */
const STALE_MS = 24 * 60 * 60 * 1000;

export interface UserSkillsInput {
  readonly env: NodeJS.ProcessEnv;
  /** Frisket's own folder to build the plugin in. Never the person's Claude folder. */
  readonly cacheDir: string;
  readonly platform?: NodeJS.Platform;
  /** The person's home folder; a linked skill must resolve inside it. */
  readonly home?: string;
  readonly now?: () => number;
}

const nonEmpty = (value: string | undefined): value is string =>
  value !== undefined && value.length > 0;

/**
 * The folder the Claude CLI keeps the person's skills in: `skills` under `CLAUDE_CONFIG_DIR` when
 * that is set to an absolute path, else under `~/.claude` (`%USERPROFILE%\.claude` on Windows).
 */
export function userSkillsDir(input: Pick<UserSkillsInput, 'env' | 'platform' | 'home'>): string {
  const configured = input.env.CLAUDE_CONFIG_DIR;
  if (nonEmpty(configured) && isAbsolute(configured)) return join(configured, 'skills');
  return join(homeOf(input), '.claude', 'skills');
}

/** The person's home folder: `USERPROFILE` on Windows, else the given or the OS home. */
function homeOf(input: Pick<UserSkillsInput, 'env' | 'platform' | 'home'>): string {
  const profile =
    (input.platform ?? process.platform) === 'win32' ? input.env.USERPROFILE : undefined;
  return nonEmpty(profile) ? profile : (input.home ?? homedir());
}

function realOrNull(path: string): string | null {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
}

const inside = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel);
};

/** One file to copy: its resolved source and its path inside the skill folder. */
interface Planned {
  readonly from: string;
  readonly to: string;
  readonly size: number;
  readonly mtimeMs: number;
}

interface Budget {
  files: number;
  bytes: number;
}

/**
 * The files of one skill folder, bounded. Every entry is resolved with the native realpath and
 * must land inside the skill's own folder, so a link that leaves it (to a secret, to another
 * drive, to a network share) is skipped. Hidden entries are skipped too.
 */
function planFolder(
  root: string,
  folder: string,
  target: string,
  depth: number,
  budget: Budget,
  out: Planned[],
): void {
  if (depth > SKILL_LIMITS.depth) return;
  let names: string[];
  try {
    names = readdirSync(folder).sort();
  } catch {
    return;
  }
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const real = realOrNull(join(folder, name));
    if (real === null || isNetworkShape(real) || !inside(root, real)) continue;
    let info;
    try {
      info = statSync(real);
    } catch {
      continue;
    }
    if (info.isDirectory()) {
      planFolder(root, real, join(target, name), depth + 1, budget, out);
    } else if (info.isFile()) {
      if (budget.files >= SKILL_LIMITS.files || budget.bytes + info.size > SKILL_LIMITS.bytes) {
        continue;
      }
      budget.files += 1;
      budget.bytes += info.size;
      out.push({ from: real, to: join(target, name), size: info.size, mtimeMs: info.mtimeMs });
    }
  }
}

/** True when `folder` holds a regular `SKILL.md` that stays inside that folder. */
function hasSkillFile(folder: string): boolean {
  const real = realOrNull(join(folder, 'SKILL.md'));
  if (real === null || isNetworkShape(real) || !inside(folder, real)) return false;
  try {
    return statSync(real).isFile();
  } catch {
    return false;
  }
}

function plan(root: string, homeReal: string | null): Planned[] {
  let names: string[];
  try {
    names = readdirSync(root).sort();
  } catch {
    return [];
  }
  const out: Planned[] = [];
  const budget: Budget = { files: 0, bytes: 0 };
  const seen = new Set<string>();
  let skills = 0;
  for (const name of names) {
    if (skills >= SKILL_LIMITS.skills) break;
    if (!SKILL_NAME.test(name)) continue;
    const real = realOrNull(join(root, name));
    if (real === null || isNetworkShape(real) || seen.has(real)) continue;
    // A top-level entry may be a link (the skills installer makes them) to a local folder inside
    // the person's home; one that resolves anywhere else is skipped.
    if (!inside(root, real) && !(homeReal !== null && inside(homeReal, real))) continue;
    try {
      if (!statSync(real).isDirectory()) continue;
    } catch {
      continue;
    }
    if (!hasSkillFile(real)) continue;
    seen.add(real);
    skills += 1;
    // Inside the skill folder no entry may reach out of the skill's own real folder.
    planFolder(real, real, join('skills', name), 1, budget, out);
  }
  return out;
}

function removeStale(cacheDir: string, keep: string, now: number): void {
  try {
    for (const entry of readdirSync(cacheDir)) {
      if (!entry.startsWith('plugin-') || entry === keep) continue;
      const path = join(cacheDir, entry);
      if (now - statSync(path).mtimeMs > STALE_MS) rmSync(path, { recursive: true, force: true });
    }
  } catch {
    // A copy that cannot be removed now is tried again on a later load.
  }
}

/**
 * Builds the plugin that gives a session the person's installed skills, and nothing else of their
 * Claude setup. A top-level entry may be a link to a local folder inside the home folder. Returns its folder, or null when there is no skills folder, it is on a network
 * or mapped drive, it holds no skill, or the copy cannot be made (a session then starts without
 * skills; this never throws).
 *
 * The plugin is a Frisket-owned copy in `cacheDir` that holds a manifest and `skills/<name>/...`
 * only: no hooks, agents, commands, MCP configuration or settings, so loading it cannot run the
 * person's code or change a session's tools. The person's own folder is only read. A copy is
 * named by the content of what it holds, so unchanged skills are not copied again and a running
 * session's copy is never rewritten.
 */
export function prepareUserSkills(input: UserSkillsInput): string | null {
  try {
    const dir = userSkillsDir(input);
    if (!existsSync(dir)) return null;
    const root = realOrNull(dir);
    if (root === null || isNetworkShape(root)) return null;
    try {
      if (lstatSync(root).isFile() || !statSync(root).isDirectory()) return null;
    } catch {
      return null;
    }
    const homeReal = realOrNull(homeOf(input));
    const files = plan(root, homeReal === null || isNetworkShape(homeReal) ? null : homeReal);
    if (files.length === 0) return null;
    const key = createHash('sha256')
      .update(files.map((f) => `${f.to}\0${String(f.size)}\0${String(f.mtimeMs)}`).join('\n'))
      .digest('hex')
      .slice(0, 16);
    const cache = resolve(input.cacheDir);
    const finalDir = join(cache, `plugin-${key}`);
    const now = (input.now ?? Date.now)();
    if (existsSync(finalDir)) {
      utimesSync(finalDir, new Date(now), new Date(now));
      removeStale(cache, `plugin-${key}`, now);
      return finalDir;
    }
    mkdirSync(cache, { recursive: true });
    const temp = join(cache, `building-${randomBytes(6).toString('hex')}`);
    try {
      mkdirSync(join(temp, '.claude-plugin'), { recursive: true });
      writeFileSync(
        join(temp, '.claude-plugin', 'plugin.json'),
        `${JSON.stringify({ name: USER_SKILLS_PLUGIN, description: 'Skills installed for the person using Frisket' })}\n`,
      );
      for (const file of files) {
        const to = join(temp, file.to);
        if (!inside(temp, to) || to.split(sep).includes('..')) continue;
        mkdirSync(join(to, '..'), { recursive: true });
        copyFileSync(file.from, to);
      }
      try {
        renameSync(temp, finalDir);
      } catch (error) {
        // Another session built the same copy first; use it.
        if (!existsSync(finalDir)) throw error;
        rmSync(temp, { recursive: true, force: true });
      }
    } catch (error) {
      rmSync(temp, { recursive: true, force: true });
      throw error;
    }
    removeStale(cache, `plugin-${key}`, now);
    return finalDir;
  } catch {
    return null;
  }
}
