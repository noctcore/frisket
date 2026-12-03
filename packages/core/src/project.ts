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
 * The id rules, mirrored by the contract schemas (a sidecar test holds them together). Ids that
 * end up in file names or URLs (the project id, the session id that keys transcript files, the
 * template id) use a safe charset with a length cap, so none can carry a path.
 */
export const PROJECT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
export const TEMPLATE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const PROVIDER_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
export const DEVICE_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
/** An ISO 8601 UTC timestamp as `Date.prototype.toISOString` writes it (fraction optional). */
export const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
export const DEVICE_LABEL_MAX_LENGTH = 40;
export const DEVICE_SIZE_MAX = 10_000;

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
  | 'invalid-shape'
  | 'invalid-id'
  | 'invalid-provider'
  | 'invalid-template'
  | 'invalid-session'
  | 'invalid-stage'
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

/**
 * Characters that would break the title bar, file names or the recent list, or make a name read
 * differently from how it is stored: C0 and C1 controls, the line and paragraph separators, the
 * bidirectional marks, overrides and isolates, zero width characters, the byte order mark, and
 * lone surrogate halves.
 */
function isUnsafeCode(code: number): boolean {
  return (
    code < 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x061c ||
    (code >= 0x200b && code <= 0x200f) ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2069) ||
    code === 0xfeff
  );
}

function hasUnsafeCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (isUnsafeCode(code)) return true;
    if (code >= 0xd800 && code <= 0xdbff) {
      const low = value.charCodeAt(index + 1);
      if (!(low >= 0xdc00 && low <= 0xdfff)) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/**
 * A trimmed name, or the reason it cannot be a project name. The one name rule: the manifest
 * checks use it, and so does anything that writes the name elsewhere (the starter template).
 */
export function checkProjectName(raw: string): { name: string } | { problem: string } {
  const name = raw.trim();
  if (name.length === 0) return { problem: 'the name is empty' };
  if (name.length > PROJECT_NAME_MAX_LENGTH) {
    return { problem: `the name is longer than ${String(PROJECT_NAME_MAX_LENGTH)} characters` };
  }
  if (hasUnsafeCharacter(name)) {
    return { problem: 'the name contains an invisible, control or text direction character' };
  }
  return { name };
}

const isSize = (size: number): boolean =>
  Number.isInteger(size) && size > 0 && size <= DEVICE_SIZE_MAX;

const DEVICE_KEYS = ['id', 'label', 'width', 'height'] as const;
const MANIFEST_KEYS = [
  'version',
  'id',
  'name',
  'createdAt',
  'updatedAt',
  'stage',
  'providerId',
  'sessionId',
  'templateId',
  'devices',
] as const;

/** True when `value` has exactly these own keys, as the strict contract schema requires. */
function hasExactKeys(value: object, keys: readonly string[]): boolean {
  // `for in` also walks inherited enumerable keys, which a spread or JSON write would pick up.
  let count = 0;
  for (const key in value) {
    if (!Object.hasOwn(value, key) || !keys.includes(key)) return false;
    count += 1;
  }
  return count === keys.length;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isDeviceShape = (value: unknown): value is ProofDevice =>
  isRecord(value) &&
  hasExactKeys(value, DEVICE_KEYS) &&
  typeof value.id === 'string' &&
  typeof value.label === 'string' &&
  typeof value.width === 'number' &&
  typeof value.height === 'number';

/**
 * The manifest's field types, checked at runtime: the methods that reach core can carry untyped
 * input, and a number id would otherwise pass the id pattern through string coercion.
 */
function isManifestShape(value: unknown): value is ProjectManifest {
  if (!isRecord(value) || !hasExactKeys(value, MANIFEST_KEYS)) return false;
  const strings = ['id', 'name', 'createdAt', 'updatedAt', 'stage', 'providerId', 'templateId'];
  return (
    value.version === PROJECT_MANIFEST_VERSION &&
    strings.every((key) => typeof value[key] === 'string') &&
    (value.sessionId === null || typeof value.sessionId === 'string') &&
    Array.isArray(value.devices)
  );
}

/** A device with only its four fields, so a caller's extra keys never reach the manifest. */
const pickDevice = (device: ProofDevice): ProofDevice => ({
  id: device.id,
  label: device.label,
  width: device.width,
  height: device.height,
});

function checkDevices(devices: readonly ProofDevice[]): string | null {
  if (devices.length === 0) return 'a project needs at least one proof device';
  const ids = new Set<string>();
  for (const device of devices as readonly unknown[]) {
    if (!isDeviceShape(device)) {
      return 'a device has only an id, a label, a width and a height';
    }
    if (!DEVICE_ID_PATTERN.test(device.id)) return `"${device.id}" is not a valid device id`;
    if (ids.has(device.id)) return `the device id "${device.id}" is used twice`;
    ids.add(device.id);
    const label = device.label;
    if (
      label.trim().length === 0 ||
      label.length > DEVICE_LABEL_MAX_LENGTH ||
      hasUnsafeCharacter(label)
    ) {
      return `the device "${device.id}" needs a label of 1 to ${String(DEVICE_LABEL_MAX_LENGTH)} plain characters`;
    }
    if (!isSize(device.width) || !isSize(device.height)) {
      return `the device "${device.id}" needs a whole width and height from 1 to ${String(DEVICE_SIZE_MAX)}`;
    }
  }
  return null;
}

/**
 * An ISO 8601 UTC timestamp that names a real instant. `Date.parse` rolls impossible dates over
 * (February 30 becomes March 2, 24:00 becomes the next day), so the parsed date must print back
 * as the same date and time; only the fraction digits may differ.
 */
function isTimestamp(value: string): boolean {
  if (!TIMESTAMP_PATTERN.test(value)) return false;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return false;
  return new Date(time).toISOString().slice(0, 19) === value.slice(0, 19);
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

/**
 * A new project at the first stage, with no session yet. The result goes through
 * `validateManifest`, as does every manifest the functions below return, so an ok result always
 * meets the contract schema too.
 */
export function createProjectManifest(input: CreateProjectManifestInput): ProjectResult {
  return validateManifest({
    version: PROJECT_MANIFEST_VERSION,
    id: input.id,
    name: input.name.trim(),
    createdAt: input.now,
    updatedAt: input.now,
    stage: PROJECT_STAGES[0],
    providerId: input.providerId,
    sessionId: null,
    templateId: input.templateId,
    devices: (input.devices ?? DEFAULT_PROOF_DEVICES).map(pickDevice),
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
  return validateManifest({ ...manifest, stage: next, updatedAt: now });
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
  return validateManifest({ ...manifest, stage: target, updatedAt: now });
}

/** Rename a project. The name is trimmed; the folder name is not touched. */
export function renameProject(manifest: ProjectManifest, name: string, now: string): ProjectResult {
  return validateManifest({ ...manifest, name: name.trim(), updatedAt: now });
}

/** Record the provider session the next turn resumes. */
export function setProjectSession(
  manifest: ProjectManifest,
  sessionId: string | null,
  now: string,
): ProjectResult {
  return validateManifest({ ...manifest, sessionId, updatedAt: now });
}

/**
 * Every rule a manifest must meet: the contract schema's (ids, timestamps, devices) and what a
 * schema cannot say, such as a name that is only spaces, an update before the creation, or two
 * devices with one id. Used on manifests read from disk and on every manifest core builds.
 */
export function validateManifest(manifest: unknown): ProjectResult {
  if (!isManifestShape(manifest)) {
    return fail('invalid-shape', 'the manifest has missing, extra, unknown or mistyped fields');
  }
  if (!PROJECT_ID_PATTERN.test(manifest.id)) {
    return fail('invalid-id', 'the id must be 1 to 64 letters, digits, - or _');
  }
  const checked = checkProjectName(manifest.name);
  if ('problem' in checked) return fail('invalid-name', checked.problem);
  if (checked.name !== manifest.name) {
    return fail('invalid-name', 'the name has leading or trailing spaces');
  }
  if (!PROJECT_STAGES.includes(manifest.stage)) {
    return fail('invalid-stage', `"${manifest.stage}" is not a stage`);
  }
  if (!PROVIDER_ID_PATTERN.test(manifest.providerId)) {
    return fail('invalid-provider', `"${manifest.providerId}" is not a valid provider id`);
  }
  if (!TEMPLATE_ID_PATTERN.test(manifest.templateId)) {
    return fail('invalid-template', `"${manifest.templateId}" is not a valid template id`);
  }
  if (manifest.sessionId !== null && !SESSION_ID_PATTERN.test(manifest.sessionId)) {
    return fail('invalid-session', 'the session id must be 1 to 128 letters, digits, - or _');
  }
  if (!isTimestamp(manifest.createdAt) || !isTimestamp(manifest.updatedAt)) {
    return fail('invalid-timestamps', 'a timestamp is not an ISO 8601 UTC date');
  }
  if (Date.parse(manifest.updatedAt) < Date.parse(manifest.createdAt)) {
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
