import { z } from 'zod';

import { GrantIdSchema } from './grants.ts';
import { AbsolutePathSchema } from './paths.ts';
import {
  ProjectIdSchema,
  ProjectManifestSchema,
  ProjectStageSchema,
  TemplateIdSchema,
} from './project-manifest.ts';

/**
 * Why a project method failed, carried as `projectCode` on a `project-error` wire error so the UI
 * can explain it and offer the right next step.
 */
export const ProjectErrorCodeSchema = z.enum([
  /** No projects folder is configured yet (onboarding has not picked one). */
  'projects-folder-unset',
  /** The configured projects folder does not exist or is not a folder. */
  'projects-folder-missing',
  /** The projects folder exists but this app cannot write to it. */
  'projects-folder-not-writable',
  /** A default location resolved outside the projects folder (a symlink or `..` escape). */
  'outside-projects-folder',
  /** A picked location that is never allowed: a filesystem root, home, or the projects folder or a parent of it. */
  'unsafe-location',
  /** The target folder exists and is not empty, or is not a folder. */
  'not-empty',
  /** The name or template id is not valid. */
  'invalid-input',
  /** No project with this id is known. */
  'unknown-project',
  /** The project's folder is gone or was moved. */
  'folder-missing',
  /** The folder is there but its project.json cannot be used. */
  'manifest-unusable',
  /** git is not installed or not on PATH. */
  'git-missing',
  /** git ran and failed, or timed out. */
  'git-failed',
  /** The template could not be written into the project. */
  'template-failed',
  /** This install's template files are missing (a packaged app without its bundled templates). */
  'templates-missing',
  /**
   * The project has a proposal waiting for Apply or Discard, or a turn is still running in it: a
   * new turn is refused until the person decides.
   */
  'proposal-pending',
  /** No proposal with this id is waiting in the project. */
  'unknown-proposal',
  /**
   * The proposal cannot be applied, compared or discarded without losing work: files changed
   * after the turn, a commit after the turn touched the same files, or they have staged changes.
   * The message names the files.
   */
  'proposal-conflict',
  /**
   * `projects.readFile` cannot show the file: it is missing, not a plain file, a link, outside
   * the project, larger than the read cap, or not text.
   */
  'file-unavailable',
  /**
   * The project's comments file cannot be used: it is damaged, too large, of another version, a
   * link or not a plain file. Nothing is written over it.
   */
  'comments-unavailable',
  /** The project already keeps the most comments it can; remove some first. */
  'comments-full',
  /** No comment with this id is in the project. */
  'unknown-comment',
]);
export type ProjectErrorCode = z.infer<typeof ProjectErrorCodeSchema>;

/** Why a known project cannot be opened right now; the list shows it as unavailable. */
export const ProjectUnavailableReasonSchema = z.enum([
  'folder-missing',
  'manifest-missing',
  'manifest-unreadable',
  'manifest-invalid',
  'newer-version',
  'id-mismatch',
]);
export type ProjectUnavailableReason = z.infer<typeof ProjectUnavailableReasonSchema>;

/** A project that can be opened. */
export const ProjectSummarySchema = z.strictObject({
  status: z.literal('available'),
  id: ProjectIdSchema,
  name: z.string().min(1),
  rootPath: AbsolutePathSchema,
  stage: ProjectStageSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** When this machine last opened or created it. */
  lastOpenedAt: z.iso.datetime(),
});
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;

/** A project the recent list remembers but cannot open: shown, never dropped silently. */
export const UnavailableProjectSchema = z.strictObject({
  status: z.literal('unavailable'),
  id: ProjectIdSchema,
  /** The last name seen, so the person recognises it. */
  name: z.string().min(1),
  rootPath: AbsolutePathSchema,
  lastOpenedAt: z.iso.datetime(),
  reason: ProjectUnavailableReasonSchema,
  message: z.string(),
});
export type UnavailableProject = z.infer<typeof UnavailableProjectSchema>;

export const ProjectEntrySchema = z.discriminatedUnion('status', [
  ProjectSummarySchema,
  UnavailableProjectSchema,
]);
export type ProjectEntry = z.infer<typeof ProjectEntrySchema>;

/**
 * Where `projects.create` puts the folder. `default`: a new folder named after the project inside
 * the configured projects folder. `picked`: a folder the person chose; the sidecar still refuses a
 * filesystem root, home, the projects folder or its parents, and any folder that is not empty.
 */
export const ProjectLocationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('default') }),
  /** A folder the person picked in the shell's folder dialog, named by its `project-location` grant. */
  z.strictObject({ kind: z.literal('picked'), grantId: GrantIdSchema }),
]);
export type ProjectLocation = z.infer<typeof ProjectLocationSchema>;

export const ProjectsCreateParamsSchema = z.strictObject({
  name: z.string().min(1).max(200),
  templateId: TemplateIdSchema,
  location: ProjectLocationSchema.optional(),
});
export const ProjectsCreateResultSchema = z.object({
  project: ProjectSummarySchema,
  manifest: ProjectManifestSchema,
});

export const ProjectsListParamsSchema = z.strictObject({});
export const ProjectsListResultSchema = z.object({ projects: z.array(ProjectEntrySchema) });

export const ProjectRefParamsSchema = z.strictObject({ projectId: ProjectIdSchema });

export const ProjectsOpenResultSchema = z.object({
  project: ProjectSummarySchema,
  manifest: ProjectManifestSchema,
});

export const ProjectsRenameParamsSchema = z.strictObject({
  projectId: ProjectIdSchema,
  name: z.string().min(1).max(200),
});
export const ProjectsRenameResultSchema = ProjectsOpenResultSchema;

/** `projects.remove` forgets the project: it leaves the recent list and its folder is untouched. */
export const ProjectsRemoveResultSchema = z.object({});

/** Checks the saved projects folder again: it fails with a `project-error` when it cannot be used. */
export const ProjectsCheckFolderParamsSchema = z.strictObject({});
export const ProjectsCheckFolderResultSchema = z.object({});

/** The most bytes `projects.readFile` returns; a larger file is refused, not cut. */
export const PROJECT_FILE_MAX_BYTES = 256 * 1024;

/**
 * A file inside a project, relative to its root, with `/` separators: no absolute path, no `..`
 * or `.` segment, no backslash, and no segment that starts with a dot (so `.git`, `.env` and
 * `.frisket` stay out of reach).
 */
export const ProjectFilePathSchema = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (path) =>
      !path.includes('\\') &&
      !path.includes('\u0000') &&
      path.split('/').every((segment) => segment !== '' && !segment.startsWith('.')),
    { error: 'a relative path inside the project, with / separators and no dot segments' },
  );

/** Reads one text file of the project, read only, for the Code view. */
export const ProjectsReadFileParamsSchema = z.strictObject({
  projectId: ProjectIdSchema,
  path: ProjectFilePathSchema,
});
export const ProjectsReadFileResultSchema = z.object({
  /** The path that was read, as given. */
  path: z.string(),
  text: z.string(),
});

/**
 * Rewrites the project's selection overlay (`app/frisket/overlay.ts`) from the bundled template,
 * for a project made before the overlay learned to be switched off. Nothing else is touched: it
 * refuses a missing file, a link, a file that is not a plain file, and anything outside the
 * project.
 */
export const ProjectsUpdateOverlayResultSchema = z.object({});
