import { createHash, randomBytes } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import {
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

import { isNetworkShape } from '../process/check-executable.ts';
import { sanitizeSkill, stripInlineShell } from './skill-frontmatter.ts';

/** What one load may take. Anything past a limit is left out, never an error. */
export interface SkillLimits {
  /** Skill folders in all. */
  readonly skills: number;
  /** Files copied in all, and bytes of them. */
  readonly files: number;
  readonly bytes: number;
  /** Directory entries looked at in all (a `node_modules` tree must not cost seconds). */
  readonly visited: number;
  /** Files, bytes and entries looked at in one skill, so one big skill cannot starve the next. */
  readonly perSkillFiles: number;
  readonly perSkillBytes: number;
  readonly perSkillVisited: number;
  readonly depth: number;
}

export const SKILL_LIMITS: SkillLimits = {
  skills: 100,
  files: 1000,
  bytes: 16 * 1024 * 1024,
  visited: 10_000,
  perSkillFiles: 200,
  perSkillBytes: 4 * 1024 * 1024,
  perSkillVisited: 1000,
  depth: 5,
};

/** The name the skills plugin goes by; the model sees each skill as `frisket-user:<skill>`. */
export const USER_SKILLS_PLUGIN = 'frisket-user';

/** A skill folder name safe to use as a path segment and a skill name. */
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Folders never walked inside a skill. */
const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(['node_modules']);

/** A copy older than this that no current load uses is removed on the next load. */
const STALE_MS = 24 * 60 * 60 * 1000;
/** A half-built copy older than this was left by a crash. */
const STALE_BUILD_MS = 60 * 60 * 1000;
/** Written into a copy used where it was built (the move failed): it then ages like a finished copy. */
const IN_PLACE_MARKER = '.in-place';
/** How long a scan is reused when the skills folder looks unchanged. */
const REUSE_MS = 5 * 60 * 1000;

export interface UserSkillsInput {
  readonly env: NodeJS.ProcessEnv;
  /** Frisket's own folder to build the plugin in. Never the person's Claude folder. */
  readonly cacheDir: string;
  readonly platform?: NodeJS.Platform;
  /** The person's home folder; a linked skill must resolve inside it. */
  readonly home?: string;
  readonly now?: () => number;
  readonly limits?: Partial<SkillLimits>;
  /** Told why a load gave no skills when something failed (not when there are none). */
  readonly log?: (message: string) => void;
  /** Moves the built copy into place, and the waits between tries. For tests. */
  readonly rename?: typeof rename;
  readonly renameBackoffMs?: readonly number[];
  /** Counts the entries a scan looked at. For tests. */
  readonly stats?: { visited: number };
}

const nonEmpty = (value: string | undefined): value is string =>
  value !== undefined && value.length > 0;

/** The person's home folder: `USERPROFILE` on Windows, else the given or the OS home. */
function homeOf(input: Pick<UserSkillsInput, 'env' | 'platform' | 'home'>): string {
  const windows = (input.platform ?? process.platform) === 'win32';
  const profile = windows ? input.env.USERPROFILE : undefined;
  return nonEmpty(profile) ? profile : (input.home ?? homedir());
}

/**
 * The folder the Claude CLI keeps the person's skills in: `skills` under `CLAUDE_CONFIG_DIR` when
 * that is set to an absolute path, else under `~/.claude` (`%USERPROFILE%\.claude` on Windows).
 */
export function userSkillsDir(input: Pick<UserSkillsInput, 'env' | 'platform' | 'home'>): string {
  const configured = input.env.CLAUDE_CONFIG_DIR;
  if (nonEmpty(configured) && isAbsolute(configured)) return join(configured, 'skills');
  return join(homeOf(input), '.claude', 'skills');
}

async function realOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}

async function statOrNull(path: string) {
  try {
    return await stat(path);
  } catch {
    return null;
  }
}

const inside = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel);
};

/** One file to copy: its resolved source, where it goes, and what it was when scanned. */
interface Planned {
  readonly from: string;
  readonly to: string;
  readonly size: number;
  readonly dev: number;
  readonly ino: number;
  readonly mtimeMs: number;
}

interface Budget {
  files: number;
  bytes: number;
  visited: number;
}

const plannedOf = (from: string, to: string, info: Stats): Planned => ({
  from,
  to,
  size: info.size,
  dev: info.dev,
  ino: info.ino,
  mtimeMs: info.mtimeMs,
});

/**
 * The files of one skill folder past its SKILL.md, bounded by the skill's own budget and the
 * whole load's. Every entry is resolved with the native realpath and must land inside the
 * skill's own real folder, so a link that leaves it is skipped. Hidden entries and `node_modules`
 * are skipped, and a real folder is walked once.
 */
async function planFolder(
  skillReal: string,
  folder: string,
  target: string,
  depth: number,
  limits: SkillLimits,
  total: Budget,
  own: Budget,
  walked: Set<string>,
  stats: { visited: number } | undefined,
  out: Planned[],
): Promise<void> {
  if (depth > limits.depth || walked.has(folder)) return;
  walked.add(folder);
  let names: string[];
  try {
    names = (await readdir(folder)).sort();
  } catch {
    return;
  }
  for (const name of names) {
    if (own.visited >= limits.perSkillVisited || total.visited >= limits.visited) return;
    own.visited += 1;
    total.visited += 1;
    if (stats !== undefined) stats.visited += 1;
    if (name.startsWith('.') || (SKIPPED_FOLDERS.has(name) && depth >= 1)) continue;
    const real = await realOrNull(join(folder, name));
    if (real === null || isNetworkShape(real) || !inside(skillReal, real)) continue;
    const info = await statOrNull(real);
    if (info === null) continue;
    if (info.isDirectory()) {
      await planFolder(
        skillReal,
        real,
        join(target, name),
        depth + 1,
        limits,
        total,
        own,
        walked,
        stats,
        out,
      );
    } else if (info.isFile() && !(depth === 1 && name === 'SKILL.md')) {
      const size = info.size;
      const fits =
        own.files < limits.perSkillFiles &&
        own.bytes + size <= limits.perSkillBytes &&
        total.files < limits.files &&
        total.bytes + size <= limits.bytes;
      if (!fits) continue;
      for (const budget of [own, total]) {
        budget.files += 1;
        budget.bytes += size;
      }
      out.push(plannedOf(real, join(target, name), info));
    }
  }
}

interface FoundSkill {
  readonly name: string;
  readonly real: string;
}

/**
 * The skills to copy. First every skill's SKILL.md (so a big skill cannot crowd out the next
 * skill's), then the rest of each skill's files within its own budget.
 */
async function plan(
  root: string,
  homeReal: string | null,
  limits: SkillLimits,
  stats: { visited: number } | undefined,
): Promise<{ files: Planned[]; skills: number }> {
  let names: string[];
  try {
    names = (await readdir(root)).sort();
  } catch {
    return { files: [], skills: 0 };
  }
  const found: FoundSkill[] = [];
  const seen = new Set<string>();
  const out: Planned[] = [];
  const total: Budget = { files: 0, bytes: 0, visited: 0 };
  for (const name of names) {
    if (found.length >= limits.skills || total.visited >= limits.visited) break;
    total.visited += 1;
    if (stats !== undefined) stats.visited += 1;
    if (!SKILL_NAME.test(name)) continue;
    const real = await realOrNull(join(root, name));
    if (real === null || isNetworkShape(real) || seen.has(real)) continue;
    // A top-level entry may be a link (the skills installer makes them) to a local folder inside
    // the person's home; one that resolves anywhere else is skipped.
    if (!inside(root, real) && !(homeReal !== null && inside(homeReal, real))) continue;
    if (!(await statOrNull(real))?.isDirectory()) continue;
    const skillFile = await realOrNull(join(real, 'SKILL.md'));
    if (skillFile === null || isNetworkShape(skillFile) || !inside(real, skillFile)) continue;
    const info = await statOrNull(skillFile);
    if (info === null || !info.isFile() || total.files >= limits.files) continue;
    seen.add(real);
    found.push({ name, real });
    total.files += 1;
    total.bytes += info.size;
    out.push(plannedOf(skillFile, join('skills', name, 'SKILL.md'), info));
  }
  for (const skill of found) {
    const own: Budget = { files: 1, bytes: 0, visited: 0 };
    await planFolder(
      skill.real,
      skill.real,
      join('skills', skill.name),
      1,
      limits,
      total,
      own,
      new Set(),
      stats,
      out,
    );
  }
  return { files: out, skills: found.length };
}

const O_NOFOLLOW = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
const O_NONBLOCK = (constants as { O_NONBLOCK?: number }).O_NONBLOCK ?? 0;

/**
 * Reads a planned file the way the scan saw it: opened without following a link or blocking on a
 * pipe, a regular file with one name, the same device, inode and size as planned, and no more
 * bytes read than planned. Returns null for a file that changed since the scan.
 */
async function readPlanned(file: Planned): Promise<Buffer | null> {
  const handle = await open(file.from, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (
      !info.isFile() ||
      info.nlink > 1 ||
      info.size !== file.size ||
      info.dev !== file.dev ||
      info.ino !== file.ino
    ) {
      return null;
    }
    const buffer = Buffer.alloc(file.size);
    const { bytesRead } = await handle.read(buffer, 0, file.size, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function removeStale(
  cache: string,
  keep: string,
  now: number,
  inUse: ReadonlySet<string>,
): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(cache);
  } catch {
    return;
  }
  for (const entry of entries) {
    const isPlugin = entry.startsWith('plugin-');
    if ((!isPlugin && !entry.startsWith('building-')) || entry === keep) continue;
    try {
      const path = join(cache, entry);
      if (inUse.has(path)) continue;
      const info = await stat(path);
      // A building-* folder that holds the in-place marker is a copy a turn uses: the 24 h rule.
      const inPlace = !isPlugin && (await statOrNull(join(path, IN_PLACE_MARKER))) !== null;
      if (now - info.mtimeMs > (isPlugin || inPlace ? STALE_MS : STALE_BUILD_MS)) {
        await rm(path, { recursive: true, force: true });
      }
    } catch {
      // One copy that cannot be removed now must not stop the rest; it is tried again later.
    }
  }
}

const delay = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** How long a rename waits between tries: about 5 s in all, for a folder Windows holds open. */
const RENAME_BACKOFF_MS = [100, 200, 400, 800, 1500, 2000];

/** Renames, backing off where Windows holds a folder open (antivirus, indexers). */
async function renameWithRetry(
  from: string,
  to: string,
  move: typeof rename,
  backoff: readonly number[],
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await move(from, to);
      return;
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      const busy = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
      const wait = backoff[attempt];
      if (!busy || wait === undefined) throw error;
      await delay(wait);
    }
  }
}

const isMarkdown = (path: string): boolean => path.toLowerCase().endsWith('.md');

/**
 * Builds the copy in a temp folder and moves it to `finalDir`. Returns the folder to use: that
 * one, or the temp folder itself when the move keeps failing (it is then used in place, marked with a
 * file so the age rules give it 24 h like a finished copy, and kept in the reuse map, so later
 * turns neither rebuild it nor wait through the backoff again; it is touched on every turn that
 * uses it and never removed while in the map), or null when no skill came through.
 */
async function build(
  files: Planned[],
  cache: string,
  finalDir: string,
  log: (m: string) => void,
  move: typeof rename,
  backoff: readonly number[],
): Promise<string | null> {
  await mkdir(cache, { recursive: true });
  const temp = join(cache, `building-${randomBytes(6).toString('hex')}`);
  try {
    await mkdir(join(temp, '.claude-plugin'), { recursive: true });
    await writeFile(
      join(temp, '.claude-plugin', 'plugin.json'),
      `${JSON.stringify({ name: USER_SKILLS_PLUGIN, description: 'Skills installed for the person using Frisket' })}\n`,
    );
    const dropped = new Set<string>();
    const kept = new Set<string>();
    for (const file of files) {
      const to = join(temp, file.to);
      if (!inside(temp, to)) continue;
      const parts = file.to.split(/[\\/]/);
      const skillName = parts[1] ?? '';
      if (dropped.has(skillName)) continue;
      const isSkillFile = parts.length === 3 && parts[2] === 'SKILL.md';
      let content: Buffer | null = null;
      try {
        content = await readPlanned(file);
      } catch (error) {
        log(
          `skill file ${file.to} not copied: ${error instanceof Error ? error.message : 'unreadable'}`,
        );
      }
      if (content === null) {
        if (isSkillFile) dropped.add(skillName);
        else log(`skill file ${file.to} not copied: it changed since the scan`);
        continue;
      }
      let out: Buffer = content;
      if (isSkillFile) {
        const clean = sanitizeSkill(content.toString('utf8'));
        if (!clean.ok) {
          dropped.add(skillName);
          log(`skill ${skillName} left out: ${clean.reason}`);
          continue;
        }
        for (const key of clean.skipped)
          log(`skill ${skillName}: ${key} left out, it is not well-formed text`);
        out = Buffer.from(clean.text, 'utf8');
      } else if (isMarkdown(file.to)) {
        out = Buffer.from(stripInlineShell(content.toString('utf8')), 'utf8');
      }
      kept.add(skillName);
      await mkdir(dirname(to), { recursive: true });
      await writeFile(to, out);
    }
    if (kept.size === 0) {
      await rm(temp, { recursive: true, force: true });
      return null;
    }
    try {
      await renameWithRetry(temp, finalDir, move, backoff);
      return finalDir;
    } catch (error) {
      if (await statOrNull(finalDir)) {
        // Another session built the same copy first; use it.
        await rm(temp, { recursive: true, force: true });
        return finalDir;
      }
      log(
        `skills copy could not be moved into place (${error instanceof Error ? error.message : 'unknown'}); using it where it was built until the folder changes or ${String(REUSE_MS / 60_000)} minutes pass`,
      );
      // Marked so the age rules treat it like a finished copy while turns keep using it.
      await writeFile(join(temp, IN_PLACE_MARKER), '').catch(() => undefined);
      return temp;
    }
  } catch (error) {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

interface Reuse {
  readonly fingerprint: string;
  readonly plugin: string;
  readonly at: number;
}

/** The last load per skills folder, so a turn start is a cheap check and not a full walk. */
const reuse = new Map<string, Reuse>();
/** Loads in flight, so two turns starting together share one scan. */
const loading = new Map<string, Promise<string | null>>();

/** A cheap summary of the skills folder: the top-level names and each SKILL.md's size and time. */
async function fingerprintOf(root: string, limits: SkillLimits): Promise<string> {
  const names = (await readdir(root)).sort().slice(0, limits.skills * 2);
  const parts: string[] = [];
  for (const name of names) {
    const info = await statOrNull(join(root, name, 'SKILL.md'));
    parts.push(`${name}:${info === null ? '-' : `${String(info.size)}:${String(info.mtimeMs)}`}`);
  }
  return parts.join('|');
}

async function load(input: UserSkillsInput): Promise<string | null> {
  const limits: SkillLimits = { ...SKILL_LIMITS, ...input.limits };
  const dir = userSkillsDir(input);
  const root = await realOrNull(dir);
  if (root === null || isNetworkShape(root)) return null;
  if (!(await statOrNull(root))?.isDirectory()) return null;
  const now = (input.now ?? Date.now)();
  const cache = resolve(input.cacheDir);
  const fingerprint = await fingerprintOf(root, limits);
  const last = reuse.get(`${cache}\0${root}`);
  if (
    last?.fingerprint === fingerprint &&
    now - last.at < REUSE_MS &&
    (await statOrNull(last.plugin)) !== null
  ) {
    // Touched so a copy a long session still uses is never taken for stale.
    await utimes(last.plugin, new Date(now), new Date(now)).catch(() => undefined);
    return last.plugin;
  }
  const homeReal = await realOrNull(homeOf(input));
  const { files, skills } = await plan(
    root,
    homeReal === null || isNetworkShape(homeReal) ? null : homeReal,
    limits,
    input.stats,
  );
  if (skills === 0) return null;
  const key = createHash('sha256')
    .update(files.map((f) => `${f.to}\0${String(f.size)}\0${String(f.mtimeMs)}`).join('\n'))
    .digest('hex')
    .slice(0, 16);
  const finalDir = join(cache, `plugin-${key}`);
  let plugin: string | null = finalDir;
  if (await statOrNull(finalDir)) {
    await utimes(finalDir, new Date(now), new Date(now));
  } else {
    plugin = await build(
      files,
      cache,
      finalDir,
      input.log ?? (() => undefined),
      input.rename ?? rename,
      input.renameBackoffMs ?? RENAME_BACKOFF_MS,
    );
  }
  if (plugin === null) return null;
  reuse.set(`${cache}\0${root}`, { fingerprint, plugin, at: now });
  const inUse = new Set([...reuse.values()].map((entry) => entry.plugin));
  await removeStale(cache, `plugin-${key}`, now, inUse);
  return plugin;
}

/**
 * Builds the plugin that gives a session the person's installed skills, and nothing else of their
 * Claude setup. Returns its folder, or null when there is no skills folder, it is on a network
 * or mapped drive, it holds no skill, or the copy cannot be made (a session then starts without
 * skills and the reason is logged; this never throws).
 *
 * The plugin is a Frisket-owned copy in `cacheDir` that holds a manifest and `skills/<name>/...`
 * only: no hooks, agents, commands, MCP configuration or settings, so loading it cannot run the
 * person's code or change a session's tools. Each SKILL.md keeps only descriptive frontmatter
 * keys: `allowed-tools`, `hooks`, `shell` and the like are dropped (see `sanitizeSkill`). A
 * top-level entry may be a link to a local folder inside the home folder; inside a skill no
 * link may leave the skill's own folder. The person's own folder is only read. A copy is named
 * by the content of what it holds, so unchanged skills are not copied again and a running
 * session's copy is never rewritten. A load whose skills folder looks unchanged is reused for a
 * few minutes without a walk.
 */
export function prepareUserSkills(input: UserSkillsInput): Promise<string | null> {
  const id = `${resolve(input.cacheDir)}\0${userSkillsDir(input)}`;
  const running = loading.get(id);
  if (running !== undefined) return running;
  const started = load(input)
    .catch((error: unknown) => {
      input.log?.(
        `no skills for this turn: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    })
    .finally(() => {
      loading.delete(id);
    });
  loading.set(id, started);
  return started;
}
