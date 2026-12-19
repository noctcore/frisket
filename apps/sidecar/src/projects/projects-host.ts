import { randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath as nativeRealpath,
  rm,
  rmdir,
  stat,
} from 'node:fs/promises';
import { join } from 'node:path';

import type { ProjectEntry, ProjectSummary, ProjectUnavailableReason } from '@frisket/contracts';
import {
  createProjectManifest,
  PROJECT_LAYOUT,
  type ProjectManifest,
  renameProject,
  setProjectSession,
} from '@frisket/core';

import { writeFileAtomic } from '../fs/atomic-write.ts';
import { ProjectOperationError } from './errors.ts';
import { type Identity, identityChain, identityOf } from './identity.ts';
import { GitError, type GitRunner } from './git.ts';
import { manifestPath, type ReadManifestResult, readProjectManifest } from './manifest.ts';
import {
  checkPathShape,
  checkPickedLocation,
  checkProjectsFolder,
  folderNameFor,
  isSameOrInside,
  isSamePath,
  type PathRules,
} from './path-safety.ts';
import {
  emptyRecents,
  FORGOTTEN_MAX,
  type RecentEntry,
  type RecentsFile,
  type RecentsStore,
} from './recents.ts';
import type { TemplateRef, TemplateWriter } from './templates.ts';

/** The settings the projects host reads on every call, so a changed projects folder applies at once. */
export interface ProjectsSettings {
  readonly projectsFolder: string | null;
  readonly defaultProviderId: string;
}

export interface ProjectsHostDeps {
  readonly settings: () => ProjectsSettings;
  readonly recents: RecentsStore;
  readonly templates: TemplateWriter;
  readonly git: GitRunner;
  readonly rules: PathRules;
  readonly home: string;
  readonly now: () => Date;
  readonly newId?: () => string;
  readonly log?: (message: string) => void;
  /**
   * Resolves links to a real path; the native `fs.promises.realpath` unless a test swaps in one
   * that misses an alias. The guards never trust its spelling: they compare folder identities.
   */
  readonly realpath?: (path: string) => Promise<string>;
  /**
   * Makes and removes a uniquely named empty folder, for the writable check; the native
   * `mkdtemp` and `rmdir` unless a test swaps in ones that fail the way a locked folder does.
   */
  readonly writeProbe?: {
    readonly make: (prefix: string) => Promise<string>;
    readonly remove: (path: string) => Promise<void>;
  };
  /** Reads a folder's manifest; injected so a test can see which folders are read. */
  readonly readManifest?: (root: string) => Promise<ReadManifestResult>;
  /** Deletes a project's stored transcripts; called when the project is removed. */
  readonly removeTranscripts?: (root: string) => Promise<void>;
}

/**
 * Where create puts the project: the projects folder, or a folder the person picked. The handler
 * resolves a picked folder's grant to its path; the host never sees a grant.
 */
export type HostLocation =
  { readonly kind: 'default' } | { readonly kind: 'picked'; readonly path: string };

export interface CreateProjectInput {
  readonly name: string;
  readonly templateId: string;
  readonly location?: HostLocation | undefined;
}

export interface OpenedProject {
  readonly project: ProjectSummary;
  readonly manifest: ProjectManifest;
}

export interface ProjectsHost {
  create(input: CreateProjectInput): Promise<OpenedProject>;
  list(): Promise<ProjectEntry[]>;
  open(projectId: string): Promise<OpenedProject>;
  /**
   * The root folder of a project the index knows and whose manifest reads, for the dev server.
   * Read only: no lock, no scan, nothing saved (unlike `open`, which records the open).
   */
  rootOf(projectId: string): Promise<string>;
  rename(projectId: string, name: string): Promise<OpenedProject>;
  /**
   * Forget a project and delete its stored transcripts. The project folder and its files stay
   * where they are: they are the person's.
   */
  remove(projectId: string): Promise<void>;
  /** Check the saved projects folder again (it can be deleted or locked after it was chosen). */
  checkSavedProjectsFolder(): Promise<void>;
  /** The folder and manifest of a project that can be opened, without counting as an open. */
  locate(
    projectId: string,
  ): Promise<{ readonly rootPath: string; readonly manifest: ProjectManifest }>;
  /** Save the provider session the next turn of the project resumes, in its manifest. */
  saveSession(projectId: string, sessionId: string): Promise<void>;
  /**
   * Refuse a projects folder that new projects could not safely be created in: a network or
   * foreign path, or one at or inside a known project. Called before the setting is saved.
   */
  checkProjectsFolder(folder: string): Promise<void>;
}

/** The most folders a scan of the projects folder reads, so a huge folder cannot stall the list. */
export const SCAN_MAX_FOLDERS = 500;
/** How many `name-2`, `name-3` folder names create tries before giving up. */
const FOLDER_SUFFIX_MAX = 100;

const UNAVAILABLE_MESSAGES: Record<ProjectUnavailableReason, string> = {
  'folder-missing': 'The project folder is gone or was moved.',
  'manifest-missing': 'The folder has no project.json.',
  'manifest-unreadable': 'project.json cannot be read.',
  'manifest-invalid': 'project.json is damaged.',
  'newer-version': 'A newer version of Frisket made this project.',
  'id-mismatch': 'The folder now holds a different project.',
};

const errnoOf = (error: unknown): string | undefined =>
  (error as NodeJS.ErrnoException | null)?.code;

const isMissing = (error: unknown): boolean => {
  const errno = errnoOf(error);
  return errno === 'ENOENT' || errno === 'ENOTDIR';
};

/** A path resolved to real form: the nearest existing folder and the missing segments below it. */
interface ResolvedTarget {
  readonly real: string;
  readonly existing: string;
  readonly rest: readonly string[];
}

const intersects = (chain: readonly (Identity | null)[], ids: ReadonlySet<Identity>): boolean =>
  chain.some((id) => id !== null && ids.has(id));

/** A folder created for a new project, and what to remove if the rest of create fails. */
interface ClaimedFolder {
  readonly root: string;
  /** The first folder create made, removed whole on failure; null when the folder was there. */
  readonly created: string | null;
}

/** What a recents entry points at right now. */
interface Described {
  entry: RecentEntry;
  manifest: ProjectManifest | null;
  reason: ProjectUnavailableReason | null;
}

function unavailableReason(
  read: Exclude<ReadManifestResult, { ok: true }>,
): ProjectUnavailableReason {
  switch (read.code) {
    case 'missing':
      return 'manifest-missing';
    case 'unreadable':
    case 'too-large':
      return 'manifest-unreadable';
    case 'newer-version':
      return 'newer-version';
    default:
      return 'manifest-invalid';
  }
}

function summaryOf(
  manifest: ProjectManifest,
  rootPath: string,
  lastOpenedAt: string,
): ProjectSummary {
  return {
    status: 'available',
    id: manifest.id,
    name: manifest.name,
    rootPath,
    stage: manifest.stage,
    createdAt: manifest.createdAt,
    updatedAt: manifest.updatedAt,
    lastOpenedAt,
  };
}

const manifestJson = (manifest: ProjectManifest): string =>
  `${JSON.stringify(manifest, null, 2)}\n`;

/**
 * Projects on disk: creating a folder from a template, the recent list, opening, renaming and
 * forgetting. The recents index is a cache of what this machine knows; every call checks it
 * against the manifests on disk and the projects folder, and rewrites it when it drifted.
 * Calls run one at a time, so two windows cannot interleave index writes.
 */
export function createProjectsHost(deps: ProjectsHostDeps): ProjectsHost {
  const { rules } = deps;
  const newId = deps.newId ?? randomUUID;
  const log = deps.log ?? (() => undefined);
  const nowIso = (): string => deps.now().toISOString();
  const realpath = deps.realpath ?? nativeRealpath;
  const dirnameOf = (path: string): string => rules.path.dirname(path);
  const readManifest = deps.readManifest ?? readProjectManifest;

  /** The real path of `path`, refused when it resolves to a network path (a link to a share). */
  async function resolveLocal(path: string): Promise<string> {
    const real = await realpath(path);
    const shape = checkPathShape(rules, real);
    if (shape !== null) throw new ProjectOperationError(shape.code, shape.message);
    return real;
  }

  /** True when `folder` holds a project: a `.frisket` folder, or a manifest this build knows. */
  async function holdsProject(folder: string): Promise<boolean> {
    const data = await stat(join(folder, ...PROJECT_LAYOUT.data)).then(
      (info) => info.isDirectory(),
      () => false,
    );
    if (data) return true;
    const read = await readManifest(folder);
    return read.ok || read.code === 'newer-version';
  }

  /**
   * Walk from `real` up to the filesystem root and throw when any of those folders holds a
   * project. This catches projects the index does not know: forgotten ones, ones past the index
   * cap, an index that was deleted, a project copied in from elsewhere.
   */
  async function refuseUnderAnyProject(real: string): Promise<void> {
    let current = real;
    for (;;) {
      if (await holdsProject(current)) {
        throw new ProjectOperationError(
          'unsafe-location',
          'A project cannot be created inside another project.',
        );
      }
      const parent = rules.path.dirname(current);
      if (parent === current) return;
      current = parent;
    }
  }

  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(operation: () => Promise<T>): Promise<T> => {
    const run = queue.then(operation, operation);
    queue = run.catch(() => undefined);
    return run;
  };

  /** The real path of the configured projects folder, or a typed error. */
  async function projectsFolderReal(): Promise<string> {
    const folder = deps.settings().projectsFolder;
    if (folder === null) {
      throw new ProjectOperationError(
        'projects-folder-unset',
        'Choose a projects folder before creating a project.',
      );
    }
    const shape = checkPathShape(rules, folder);
    if (shape !== null) throw new ProjectOperationError(shape.code, shape.message);
    try {
      const real = await resolveLocal(folder);
      if ((await stat(real)).isDirectory()) return real;
    } catch (error) {
      if (error instanceof ProjectOperationError || !isMissing(error)) throw error;
    }
    throw new ProjectOperationError(
      'projects-folder-missing',
      'The projects folder does not exist. Choose it again in settings.',
    );
  }

  /** The projects folder's real path, or null when none is set or it is gone. */
  async function projectsFolderIfPresent(): Promise<string | null> {
    try {
      return await projectsFolderReal();
    } catch (error) {
      if (error instanceof ProjectOperationError) return null;
      throw error;
    }
  }

  /**
   * Throw when `folder` (a real path) cannot be the projects folder: a filesystem root, home, at
   * or inside a known project, or under any folder that holds a project.
   */
  async function refuseInsideProject(folder: ResolvedTarget): Promise<void> {
    const home = await realpath(deps.home).catch(() => deps.home);
    const projectRoots = await knownRoots();
    // The string rules are the fast path and cover known projects whose folder is gone.
    const problem = checkProjectsFolder(rules, { folder: folder.real, home, projectRoots });
    if (problem !== null) throw new ProjectOperationError(problem.code, problem.message);
    const chain = await identityChain(folder.existing, dirnameOf);
    if (folder.rest.length === 0) {
      const self = chain[0] ?? null;
      const isRoot = chain.length === 1 || (self !== null && self === chain.at(-1));
      if (isRoot || (self !== null && self === (await identityOf(home)))) {
        throw new ProjectOperationError(
          'unsafe-location',
          'The projects folder cannot be a drive or the home folder; pick a folder in it.',
        );
      }
    }
    if (intersects(chain, await rootIdentities(projectRoots))) {
      throw new ProjectOperationError(
        'unsafe-location',
        'The projects folder cannot be inside a project.',
      );
    }
    await refuseUnderAnyProject(folder.real);
  }

  /** Throw when `folder` is not an existing folder this app can write to. */
  async function requireWritableFolder(folder: ResolvedTarget): Promise<void> {
    const isFolder =
      folder.rest.length === 0 &&
      (await stat(folder.real).then(
        (s) => s.isDirectory(),
        () => false,
      ));
    if (!isFolder) {
      throw new ProjectOperationError(
        'projects-folder-missing',
        'That folder does not exist. Pick a folder that is there.',
      );
    }
    // A real write, not a permission bit: on Windows access() ignores ACLs, so a folder the
    // person cannot write to would pass. The folder is unique and empty, and removed with rmdir
    // (never a recursive delete) whatever happens.
    const probe = deps.writeProbe ?? { make: mkdtemp, remove: rmdir };
    let made: string | null = null;
    try {
      made = await probe.make(join(folder.real, '.frisket-write-check-'));
    } catch {
      throw new ProjectOperationError(
        'projects-folder-not-writable',
        'Frisket cannot write to that folder. Pick another one, or change its permissions.',
      );
    } finally {
      if (made !== null) {
        const probeFolder = made;
        // A scanner can hold the folder for a moment: retry once, then say so (errno only).
        await probe.remove(probeFolder).catch(() =>
          probe.remove(probeFolder).catch((error: unknown) => {
            log(
              `projects: could not remove the write check folder (${errnoOf(error) ?? 'unknown'})`,
            );
          }),
        );
      }
    }
  }

  /** The identities of the known project roots that still exist. */
  async function rootIdentities(roots: readonly string[]): Promise<Set<Identity>> {
    const ids = await Promise.all(
      roots.filter((root) => checkPathShape(rules, root) === null).map(identityOf),
    );
    return new Set(ids.filter((id) => id !== null));
  }

  /**
   * The identity rules for a picked location, after the string rules. For an existing target the
   * target itself is compared; a missing target cannot be home, a root or the projects folder
   * (those exist, and the file system would have found them under this spelling), so only its
   * existing ancestors are compared.
   */
  async function refusePickedByIdentity(
    target: ResolvedTarget,
    projectsFolder: string | null,
    home: string,
    projectRoots: readonly string[],
  ): Promise<void> {
    const takeOver = 'A project cannot take over a drive, the home folder or the projects folder.';
    const chain = await identityChain(target.existing, dirnameOf);
    const exists = target.rest.length === 0;
    const self = exists ? (chain[0] ?? null) : null;
    const parents = exists ? chain.slice(1) : chain;
    // The folder directly above the target, when it exists.
    const parent = exists
      ? (chain[1] ?? null)
      : target.rest.length === 1
        ? (chain[0] ?? null)
        : null;
    // The root by spelling, or any other spelling of it (a link to `/`, a `subst` drive).
    if (exists && (chain.length === 1 || (self !== null && self === chain.at(-1)))) {
      throw new ProjectOperationError('unsafe-location', takeOver);
    }
    if (self !== null && self === (await identityOf(home))) {
      throw new ProjectOperationError('unsafe-location', takeOver);
    }
    if (projectsFolder !== null) {
      const folderChain = await identityChain(projectsFolder, dirnameOf);
      const folderId = folderChain[0] ?? null;
      if (self !== null && folderChain.includes(self)) {
        throw new ProjectOperationError('unsafe-location', takeOver);
      }
      if (folderId !== null && parents.includes(folderId) && parent !== folderId) {
        throw new ProjectOperationError(
          'unsafe-location',
          'Inside the projects folder, a project goes directly in it.',
        );
      }
    }
    if (intersects(chain, await rootIdentities(projectRoots))) {
      throw new ProjectOperationError(
        'unsafe-location',
        'A project cannot be created inside another project.',
      );
    }
  }

  async function claimDefaultFolder(name: string): Promise<ClaimedFolder> {
    const folder = await projectsFolderReal();
    // The setting is checked when it is saved; a settings file edited by hand is checked here.
    await refuseInsideProject({ real: folder, existing: folder, rest: [] });
    const base = folderNameFor(name);
    for (let attempt = 1; attempt <= FOLDER_SUFFIX_MAX; attempt += 1) {
      const candidate = join(folder, attempt === 1 ? base : `${base}-${String(attempt)}`);
      try {
        await mkdir(candidate);
      } catch (error) {
        if (errnoOf(error) === 'EEXIST') continue;
        throw error;
      }
      // Defence in depth: the name has no separators and the folder is a real path, so this only
      // fires if something swaps the new folder for a link between mkdir and realpath.
      const real = await realpath(candidate);
      if (isSamePath(rules, real, folder) || !isSameOrInside(rules, real, folder)) {
        await rm(candidate, { recursive: true, force: true });
        throw new ProjectOperationError(
          'outside-projects-folder',
          'The new folder resolved outside the projects folder.',
        );
      }
      return { root: real, created: real };
    }
    throw new ProjectOperationError('not-empty', 'Every folder name for this project is taken.');
  }

  /**
   * The real path a picked location points at: `..` is resolved by `resolve`, symlinks by
   * `realpath` on the nearest part that exists, so the safety check sees where files would land.
   */
  async function realTarget(picked: string): Promise<ResolvedTarget> {
    const resolved = rules.path.resolve(picked);
    const rest: string[] = [];
    let current = resolved;
    for (;;) {
      try {
        const existing = await resolveLocal(current);
        rest.reverse();
        return { real: rules.path.join(existing, ...rest), existing, rest };
      } catch (error) {
        if (!isMissing(error)) throw error;
        // Missing, or a link whose target is missing: a dangling link is never written through.
        if (
          await lstat(current).then(
            () => true,
            () => false,
          )
        ) {
          throw new ProjectOperationError(
            'not-empty',
            'The folder is a link to a folder that does not exist (ENOENT).',
          );
        }
        const parent = rules.path.dirname(current);
        if (parent === current) throw error;
        rest.push(rules.path.basename(current));
        current = parent;
      }
    }
  }

  async function claimPickedFolder(picked: string): Promise<ClaimedFolder> {
    const shape = checkPathShape(rules, picked);
    if (shape !== null) throw new ProjectOperationError(shape.code, shape.message);
    const target = await realTarget(picked);
    const { real } = target;
    const home = await realpath(deps.home).catch(() => deps.home);
    const projectsFolder = await projectsFolderIfPresent();
    const projectRoots = await knownRoots();
    // The string rules are the fast path and cover known projects whose folder is gone.
    const problem = checkPickedLocation(rules, {
      target: real,
      home,
      projectsFolder,
      projectRoots,
    });
    if (problem !== null) throw new ProjectOperationError(problem.code, problem.message);
    await refusePickedByIdentity(target, projectsFolder, home, projectRoots);
    await refuseUnderAnyProject(real);
    // One mkdir decides who owns the folder: it returns the first folder it made, or undefined
    // when the target was already there. Only a folder this call made is ever removed whole.
    let created: string | undefined;
    try {
      created = await mkdir(real, { recursive: true });
    } catch (error) {
      if (errnoOf(error) === 'EEXIST' || errnoOf(error) === 'ENOTDIR') {
        throw new ProjectOperationError('not-empty', 'Pick an empty folder for the new project.');
      }
      throw error;
    }
    if (created === undefined && (await readdir(real)).length > 0) {
      throw new ProjectOperationError('not-empty', 'Pick an empty folder for the new project.');
    }
    return { root: real, created: created ?? null };
  }

  /** Undo a failed create: only what create made, never a file that was there before. */
  async function release(claimed: ClaimedFolder): Promise<void> {
    if (claimed.created !== null) {
      await rm(claimed.created, { recursive: true, force: true });
      return;
    }
    const made = [
      '.git',
      PROJECT_LAYOUT.app[0],
      PROJECT_LAYOUT.data[0],
      PROJECT_LAYOUT.manifest[0],
    ];
    await Promise.all(
      made.map((entry) => rm(join(claimed.root, entry), { recursive: true, force: true })),
    );
  }

  async function fill(
    root: string,
    manifest: ProjectManifest,
    template: TemplateRef,
  ): Promise<void> {
    await deps.git.init(root);
    const written = await deps.templates.write({
      template,
      projectRoot: root,
      projectName: manifest.name,
      projectId: manifest.id,
    });
    if (!written.ok) {
      // The writer's message names paths: the log keeps it, the UI gets a message of its own.
      // Files the writer left behind (unsafe for it to remove) go with the folder create made:
      // `rm` removes links inside it as links and never follows them.
      const left = written.leftFiles?.length ?? 0;
      log(
        `projects: template ${template.id} failed (${written.code}), ${String(left)} files left: ${written.message}`,
      );
      throw new ProjectOperationError(
        'template-failed',
        `The template could not be written (${written.code}).`,
      );
    }
    for (const segments of [
      PROJECT_LAYOUT.references,
      PROJECT_LAYOUT.tokens,
      PROJECT_LAYOUT.transcripts,
      PROJECT_LAYOUT.proposals,
    ]) {
      await mkdir(join(root, ...segments), { recursive: true });
    }
    // The manifest goes last: a folder without one is never listed as a project.
    await writeFileAtomic(manifestPath(root), manifestJson(manifest));
  }

  async function describe(entry: RecentEntry): Promise<Described> {
    // Never touch a network path, not even to see whether it is there.
    if (checkPathShape(rules, entry.rootPath) !== null) {
      return { entry, manifest: null, reason: 'folder-missing' };
    }
    const read = await readManifest(entry.rootPath);
    if (read.ok) {
      if (read.manifest.id === entry.id) return { entry, manifest: read.manifest, reason: null };
      return { entry, manifest: null, reason: 'id-mismatch' };
    }
    let reason = unavailableReason(read);
    if (read.code === 'missing') {
      const isFolder = await stat(entry.rootPath).then(
        (info) => info.isDirectory(),
        () => false,
      );
      if (!isFolder) reason = 'folder-missing';
    }
    return { entry, manifest: null, reason };
  }

  /** Every project folder directly inside the projects folder with a usable manifest. */
  async function scan(): Promise<{ root: string; manifest: ProjectManifest }[]> {
    const folder = await projectsFolderIfPresent();
    if (folder === null) return [];
    let names: string[];
    try {
      names = (await readdir(folder, { withFileTypes: true }))
        // Symlinked folders are skipped: a scan never follows a link out of the projects folder.
        .filter((dirent) => dirent.isDirectory() && !dirent.name.startsWith('.'))
        .map((dirent) => dirent.name)
        .sort()
        .slice(0, SCAN_MAX_FOLDERS);
    } catch (error) {
      log(`projects: cannot scan the projects folder (${errnoOf(error) ?? 'unknown'})`);
      return [];
    }
    const found = await Promise.all(
      names.map(async (name) => {
        const root = join(folder, name);
        const read = await readManifest(root);
        return read.ok ? { root, manifest: read.manifest } : null;
      }),
    );
    return found.filter((item) => item !== null);
  }

  /**
   * The index checked against the disk: each entry described, projects found in the projects
   * folder added (unless the person removed them), a moved folder followed when the scan finds
   * its id at a new path, and names refreshed from the manifests. Saves when anything changed.
   */
  async function reconcile(): Promise<{ recents: RecentsFile; described: Map<string, Described> }> {
    const loaded = await deps.recents.load();
    const recents = loaded.ok ? loaded.recents : emptyRecents();
    let dirty = !loaded.ok;
    if (!loaded.ok) log(`projects: rebuilding the recents index (${loaded.reason})`);

    const described = new Map<string, Described>();
    for (const entry of recents.projects) {
      if (!described.has(entry.id)) described.set(entry.id, await describe(entry));
      else dirty = true;
    }
    const forgotten = new Set(recents.forgotten);
    for (const found of await scan()) {
      const known = described.get(found.manifest.id);
      if (known === undefined) {
        if (forgotten.has(found.manifest.id)) continue;
        described.set(found.manifest.id, {
          entry: {
            id: found.manifest.id,
            rootPath: found.root,
            name: found.manifest.name,
            lastOpenedAt: found.manifest.updatedAt,
          },
          manifest: found.manifest,
          reason: null,
        });
        dirty = true;
      } else if (known.manifest === null) {
        known.entry = { ...known.entry, rootPath: found.root };
        known.manifest = found.manifest;
        known.reason = null;
        dirty = true;
      }
    }
    for (const item of described.values()) {
      if (item.manifest !== null && item.manifest.name !== item.entry.name) {
        item.entry = { ...item.entry, name: item.manifest.name };
        dirty = true;
      }
    }
    const next: RecentsFile = {
      ...recents,
      projects: [...described.values()].map((item) => item.entry),
    };
    if (dirty) await deps.recents.save(next);
    return { recents: next, described };
  }

  /** A project that can be opened right now, or the typed reason it cannot. */
  async function resolve(
    projectId: string,
  ): Promise<{ recents: RecentsFile; item: Described & { manifest: ProjectManifest } }> {
    const { recents, described } = await reconcile();
    const item = described.get(projectId);
    if (item === undefined) {
      throw new ProjectOperationError('unknown-project', 'No project with this id is known.');
    }
    if (item.manifest === null) {
      const reason = item.reason ?? 'manifest-invalid';
      throw new ProjectOperationError(
        reason === 'folder-missing' ? 'folder-missing' : 'manifest-unusable',
        UNAVAILABLE_MESSAGES[reason],
      );
    }
    return { recents, item: { ...item, manifest: item.manifest } };
  }

  /** The root folder of every project this machine knows, from the index and the scan. */
  async function knownRoots(): Promise<string[]> {
    const { described } = await reconcile();
    // Every root, network paths included: comparing paths touches no disk.
    return [...described.values()].map((item) => item.entry.rootPath);
  }

  const withEntry = (recents: RecentsFile, entry: RecentEntry): RecentsFile => ({
    ...recents,
    projects: [entry, ...recents.projects.filter((other) => other.id !== entry.id)],
  });

  return {
    create(input) {
      return exclusive(async () => {
        const template = deps.templates.find(input.templateId);
        if (template === null) {
          throw new ProjectOperationError(
            'invalid-input',
            `There is no template "${input.templateId}".`,
          );
        }
        const missing = (await deps.templates.ready?.(template)) ?? null;
        if (missing !== null) {
          log(`projects: template ${template.id} is not available: ${missing}`);
          throw new ProjectOperationError(
            'templates-missing',
            'The template files are missing from this install of Frisket. Reinstall the app.',
          );
        }
        const now = nowIso();
        const built = createProjectManifest({
          id: newId(),
          name: input.name,
          providerId: deps.settings().defaultProviderId,
          templateId: input.templateId,
          now,
        });
        if (!built.ok) throw new ProjectOperationError('invalid-input', built.error.message);
        const { manifest } = built;

        const location = input.location ?? { kind: 'default' };
        const claimed =
          location.kind === 'default'
            ? await claimDefaultFolder(manifest.name)
            : await claimPickedFolder(location.path);
        try {
          await fill(claimed.root, manifest, template);
        } catch (error) {
          await release(claimed);
          if (error instanceof GitError) throw new ProjectOperationError(error.code, error.message);
          throw error;
        }

        const { recents } = await reconcile();
        await deps.recents.save(
          withEntry(recents, {
            id: manifest.id,
            rootPath: claimed.root,
            name: manifest.name,
            lastOpenedAt: now,
          }),
        );
        return { project: summaryOf(manifest, claimed.root, now), manifest };
      });
    },

    list() {
      return exclusive(async () => {
        const { described } = await reconcile();
        return [...described.values()]
          .sort((a, b) => b.entry.lastOpenedAt.localeCompare(a.entry.lastOpenedAt))
          .map(({ entry, manifest, reason }): ProjectEntry =>
            manifest === null
              ? {
                  status: 'unavailable',
                  id: entry.id,
                  name: entry.name,
                  rootPath: entry.rootPath,
                  lastOpenedAt: entry.lastOpenedAt,
                  reason: reason ?? 'manifest-invalid',
                  message: UNAVAILABLE_MESSAGES[reason ?? 'manifest-invalid'],
                }
              : summaryOf(manifest, entry.rootPath, entry.lastOpenedAt),
          );
      });
    },

    async rootOf(projectId) {
      const loaded = await deps.recents.load();
      const entry = loaded.ok
        ? loaded.recents.projects.find((project) => project.id === projectId)
        : undefined;
      if (entry === undefined) {
        throw new ProjectOperationError('unknown-project', 'No project with this id is known.');
      }
      const item = await describe(entry);
      if (item.manifest === null) {
        const reason = item.reason ?? 'manifest-invalid';
        throw new ProjectOperationError(
          reason === 'folder-missing' ? 'folder-missing' : 'manifest-unusable',
          UNAVAILABLE_MESSAGES[reason],
        );
      }
      return item.entry.rootPath;
    },

    open(projectId) {
      return exclusive(async () => {
        const { recents, item } = await resolve(projectId);
        const now = nowIso();
        await deps.recents.save(withEntry(recents, { ...item.entry, lastOpenedAt: now }));
        return {
          project: summaryOf(item.manifest, item.entry.rootPath, now),
          manifest: item.manifest,
        };
      });
    },

    rename(projectId, name) {
      return exclusive(async () => {
        const { recents, item } = await resolve(projectId);
        const renamed = renameProject(item.manifest, name, nowIso());
        if (!renamed.ok) throw new ProjectOperationError('invalid-input', renamed.error.message);
        await writeFileAtomic(manifestPath(item.entry.rootPath), manifestJson(renamed.manifest));
        const entry = { ...item.entry, name: renamed.manifest.name };
        await deps.recents.save({
          ...recents,
          projects: recents.projects.map((other) => (other.id === projectId ? entry : other)),
        });
        return {
          project: summaryOf(renamed.manifest, entry.rootPath, entry.lastOpenedAt),
          manifest: renamed.manifest,
        };
      });
    },

    remove(projectId) {
      return exclusive(async () => {
        const { recents, described } = await reconcile();
        if (!described.has(projectId)) {
          throw new ProjectOperationError('unknown-project', 'No project with this id is known.');
        }
        // A transcript that cannot be deleted (a link in place of its folder, a lock) is logged
        // and never keeps the project in the list.
        // Only a folder whose manifest was read and carries this id is touched: a missing or
        // network folder is never reached, and a folder that now holds another project keeps
        // that project's transcripts.
        const item = described.get(projectId);
        if (item?.manifest != null) {
          await deps.removeTranscripts?.(item.entry.rootPath).catch((error: unknown) => {
            log(`sidecar: transcripts of a removed project were not deleted: ${String(error)}`);
          });
        } else {
          log(
            'sidecar: transcripts of a removed project were left alone: its folder is not readable',
          );
        }
        await deps.recents.save({
          ...recents,
          projects: recents.projects.filter((entry) => entry.id !== projectId),
          forgotten: [...recents.forgotten.filter((id) => id !== projectId), projectId].slice(
            -FORGOTTEN_MAX,
          ),
        });
      });
    },

    checkSavedProjectsFolder() {
      return exclusive(async () => {
        const folder = deps.settings().projectsFolder;
        if (folder === null) {
          throw new ProjectOperationError(
            'projects-folder-unset',
            'Choose a projects folder before creating a project.',
          );
        }
        const shape = checkPathShape(rules, folder);
        if (shape !== null) throw new ProjectOperationError(shape.code, shape.message);
        const target = await realTarget(folder);
        await refuseInsideProject(target);
        await requireWritableFolder(target);
      });
    },

    locate(projectId) {
      return exclusive(async () => {
        const { item } = await resolve(projectId);
        return { rootPath: item.entry.rootPath, manifest: item.manifest };
      });
    },

    saveSession(projectId, sessionId) {
      return exclusive(async () => {
        const { item } = await resolve(projectId);
        if (item.manifest.sessionId === sessionId) return;
        const saved = setProjectSession(item.manifest, sessionId, nowIso());
        if (!saved.ok) throw new ProjectOperationError('invalid-input', saved.error.message);
        await writeFileAtomic(manifestPath(item.entry.rootPath), manifestJson(saved.manifest));
      });
    },

    checkProjectsFolder(folder) {
      return exclusive(async () => {
        const shape = checkPathShape(rules, folder);
        if (shape !== null) throw new ProjectOperationError(shape.code, shape.message);
        const target = await realTarget(folder);
        await refuseInsideProject(target);
        await requireWritableFolder(target);
      });
    },
  };
}
