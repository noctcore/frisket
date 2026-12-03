/** The stages a design project moves through, in order. */
export const PROJECT_STAGES = ['references', 'direction', 'blocks', 'design', 'export'] as const;

export type ProjectStage = (typeof PROJECT_STAGES)[number];

/**
 * The manifest format this build reads and writes. Any change to the manifest shape, including a
 * new field, bumps it; `parseProjectManifest` in contracts refuses a newer one.
 */
export const PROJECT_MANIFEST_VERSION = 1;

/** The longest project name, in UTF-16 code units. */
export const PROJECT_NAME_MAX_LENGTH = 120;

/**
 * Where things live inside a project folder, relative to its root, as path segments so the
 * sidecar joins them with the platform separator.
 */
export const PROJECT_LAYOUT = {
  /** The manifest, `project.json`. */
  manifest: ['project.json'],
  /** The generated Vite project the proofs render. */
  app: ['app'],
  /** Frisket's own data, kept out of the generated app. */
  data: ['.frisket'],
  references: ['.frisket', 'references'],
  tokens: ['.frisket', 'tokens'],
  transcripts: ['.frisket', 'transcripts'],
  proposals: ['.frisket', 'proposals'],
} as const satisfies Record<string, readonly string[]>;

/** One viewport the proofs render at, such as the mobile proof. */
export interface ProofDevice {
  readonly id: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

/** Desktop, tablet and mobile, side by side on every screen that shows proofs. */
export const DEFAULT_PROOF_DEVICES: readonly ProofDevice[] = [
  { id: 'desktop', label: 'Desktop', width: 1280, height: 800 },
  { id: 'tablet', label: 'Tablet', width: 768, height: 1024 },
  { id: 'mobile', label: 'Mobile', width: 390, height: 844 },
];

/**
 * `project.json`: everything needed to reopen a project from its folder alone, so a project is
 * portable and the recent list can be rebuilt from disk. Timestamps are ISO 8601 in UTC.
 */
export interface ProjectManifest {
  readonly version: typeof PROJECT_MANIFEST_VERSION;
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly stage: ProjectStage;
  /** The provider the project's agent runs on. */
  readonly providerId: string;
  /** The provider's session to resume, or null before the first turn. */
  readonly sessionId: string | null;
  /** The template the project was created from. */
  readonly templateId: string;
  readonly devices: readonly ProofDevice[];
}

/** A local design project as the recent list shows it. Paths are absolute. */
export interface Project {
  readonly id: string;
  readonly name: string;
  readonly rootPath: string;
  readonly stage: ProjectStage;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type ProjectErrorCode =
  | 'invalid-name'
  | 'invalid-timestamps'
  | 'invalid-devices'
  | 'last-stage'
  | 'stage-mismatch'
  | 'not-an-earlier-stage';

export interface ProjectError {
  readonly code: ProjectErrorCode;
  readonly message: string;
}

export type ProjectResult =
  | { readonly ok: true; readonly manifest: ProjectManifest }
  | { readonly ok: false; readonly error: ProjectError };

const ok = (manifest: ProjectManifest): ProjectResult => ({ ok: true, manifest });
const fail = (code: ProjectErrorCode, message: string): ProjectResult => ({
  ok: false,
  error: { code, message },
});

/** Control characters would break the title bar, file names and the recent list. */
function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** A trimmed name, or the reason it cannot be a project name. */
function checkName(raw: string): { name: string } | { problem: string } {
  const name = raw.trim();
  if (name.length === 0) return { problem: 'the name is empty' };
  if (name.length > PROJECT_NAME_MAX_LENGTH) {
    return { problem: `the name is longer than ${String(PROJECT_NAME_MAX_LENGTH)} characters` };
  }
  if (hasControlCharacter(name)) return { problem: 'the name contains a control character' };
  return { name };
}

function checkDevices(devices: readonly ProofDevice[]): string | null {
  if (devices.length === 0) return 'a project needs at least one proof device';
  const ids = new Set<string>();
  for (const device of devices) {
    if (ids.has(device.id)) return `the device id "${device.id}" is used twice`;
    ids.add(device.id);
    const sizes = [device.width, device.height];
    if (!sizes.every((size) => Number.isInteger(size) && size > 0)) {
      return `the device "${device.id}" needs a positive whole width and height`;
    }
  }
  return null;
}

const stageIndex = (stage: ProjectStage): number => PROJECT_STAGES.indexOf(stage);

/** The stage after `stage`, or `null` when the project is at the last stage. */
export function nextStage(stage: ProjectStage): ProjectStage | null {
  return PROJECT_STAGES[stageIndex(stage) + 1] ?? null;
}

export interface CreateProjectManifestInput {
  readonly id: string;
  readonly name: string;
  readonly providerId: string;
  readonly templateId: string;
  /** ISO 8601 creation time; the caller owns the clock. */
  readonly now: string;
  readonly devices?: readonly ProofDevice[];
}

/** A new project at the first stage, with no session yet. */
export function createProjectManifest(input: CreateProjectManifestInput): ProjectResult {
  const checked = checkName(input.name);
  if ('problem' in checked) return fail('invalid-name', checked.problem);
  const devices = input.devices ?? DEFAULT_PROOF_DEVICES;
  const deviceProblem = checkDevices(devices);
  if (deviceProblem !== null) return fail('invalid-devices', deviceProblem);
  return ok({
    version: PROJECT_MANIFEST_VERSION,
    id: input.id,
    name: checked.name,
    createdAt: input.now,
    updatedAt: input.now,
    stage: PROJECT_STAGES[0],
    providerId: input.providerId,
    sessionId: null,
    templateId: input.templateId,
    devices: [...devices],
  });
}

/**
 * Move one stage forward. `from` is the stage the caller saw: when the project has moved since
 * (a double click, a second window), it fails with `stage-mismatch` instead of advancing twice.
 * This is the only way forward, so a stage is never skipped.
 */
export function advanceStage(
  manifest: ProjectManifest,
  from: ProjectStage,
  now: string,
): ProjectResult {
  if (manifest.stage !== from) {
    return fail(
      'stage-mismatch',
      `the project is at "${manifest.stage}", not "${from}"; reload it before advancing`,
    );
  }
  const next = nextStage(manifest.stage);
  if (next === null) return fail('last-stage', `"${manifest.stage}" is the last stage`);
  return ok({ ...manifest, stage: next, updatedAt: now });
}

/**
 * Go back to an earlier stage, on purpose. Separate from `advanceStage` so no forward action can
 * move a project backwards; it refuses the current stage and every later one.
 */
export function returnToStage(
  manifest: ProjectManifest,
  target: ProjectStage,
  now: string,
): ProjectResult {
  if (stageIndex(target) >= stageIndex(manifest.stage)) {
    return fail(
      'not-an-earlier-stage',
      `"${target}" is not before the current stage "${manifest.stage}"`,
    );
  }
  return ok({ ...manifest, stage: target, updatedAt: now });
}

/** Rename a project. The name is trimmed; the folder name is not touched. */
export function renameProject(manifest: ProjectManifest, name: string, now: string): ProjectResult {
  const checked = checkName(name);
  if ('problem' in checked) return fail('invalid-name', checked.problem);
  return ok({ ...manifest, name: checked.name, updatedAt: now });
}

/** Record the provider session the next turn resumes. */
export function setProjectSession(
  manifest: ProjectManifest,
  sessionId: string | null,
  now: string,
): ProjectManifest {
  return { ...manifest, sessionId, updatedAt: now };
}

/**
 * The rules a manifest read from disk must meet beyond its shape: contracts' schema checks the
 * shape and version first, this checks what a schema cannot say, such as a name that is only
 * spaces, an update before the creation, or two devices with one id.
 */
export function validateManifest(manifest: ProjectManifest): ProjectResult {
  const checked = checkName(manifest.name);
  if ('problem' in checked) return fail('invalid-name', checked.problem);
  if (checked.name !== manifest.name) {
    return fail('invalid-name', 'the name has leading or trailing spaces');
  }
  const created = Date.parse(manifest.createdAt);
  const updated = Date.parse(manifest.updatedAt);
  if (Number.isNaN(created) || Number.isNaN(updated)) {
    return fail('invalid-timestamps', 'a timestamp is not a valid date');
  }
  if (updated < created) {
    return fail('invalid-timestamps', 'the project was updated before it was created');
  }
  const deviceProblem = checkDevices(manifest.devices);
  if (deviceProblem !== null) return fail('invalid-devices', deviceProblem);
  return ok(manifest);
}

/** The recent list entry for a manifest found at `rootPath`. */
export function projectFromManifest(manifest: ProjectManifest, rootPath: string): Project {
  return {
    id: manifest.id,
    name: manifest.name,
    rootPath,
    stage: manifest.stage,
    createdAt: manifest.createdAt,
    updatedAt: manifest.updatedAt,
  };
}
