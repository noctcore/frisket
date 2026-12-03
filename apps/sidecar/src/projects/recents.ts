import { join } from 'node:path';

import { AbsolutePathSchema, ProjectIdSchema } from '@frisket/contracts';
import { z } from 'zod';

import { writeFileAtomic } from '../fs/atomic-write.ts';
import { readBounded } from '../fs/bounded-read.ts';

export const RECENTS_FILE = 'projects.json';
export const RECENTS_VERSION = 1;
/** A recents file is a few KB; the cap keeps a corrupt or hostile one from exhausting memory. */
export const RECENTS_MAX_BYTES = 4 * 1024 * 1024;
/** Forgotten ids are kept so a scan of the projects folder does not bring them back. */
export const FORGOTTEN_MAX = 1000;
/** The most projects the index remembers; saving drops the least recently opened beyond it. */
export const RECENTS_PROJECTS_MAX = 500;
/** Caps that keep a full index (500 projects, 1000 forgotten ids) far below `RECENTS_MAX_BYTES`. */
const ROOT_PATH_MAX = 4096;
const NAME_MAX = 200;

const RecentEntrySchema = z.strictObject({
  id: ProjectIdSchema,
  rootPath: AbsolutePathSchema.max(ROOT_PATH_MAX),
  /** The last name seen, so an unavailable project still shows a name the person knows. */
  name: z.string().min(1).max(NAME_MAX),
  lastOpenedAt: z.iso.datetime(),
});
export type RecentEntry = z.infer<typeof RecentEntrySchema>;

/**
 * `projects.json` in the app config dir: the projects this machine knows, and the ids the person
 * removed. A cache, not the source of truth: every manifest lives in its own folder, and a
 * missing or corrupt index is rebuilt by scanning the projects folder.
 */
const RecentsFileSchema = z.strictObject({
  version: z.literal(RECENTS_VERSION),
  projects: z.array(RecentEntrySchema),
  forgotten: z.array(ProjectIdSchema).max(FORGOTTEN_MAX),
});
export type RecentsFile = z.infer<typeof RecentsFileSchema>;

export const emptyRecents = (): RecentsFile => ({
  version: RECENTS_VERSION,
  projects: [],
  forgotten: [],
});

export type RecentsLoad =
  | { readonly ok: true; readonly recents: RecentsFile }
  /** No usable index: missing, unreadable, too large, not JSON or the wrong shape. */
  | { readonly ok: false; readonly reason: string };

export interface RecentsStore {
  load(): Promise<RecentsLoad>;
  save(recents: RecentsFile): Promise<void>;
}

export interface RecentsStoreOptions {
  /** The size cap for reading and writing; tests lower it. */
  readonly maxBytes?: number;
}

/**
 * The index as it is saved: the most recently opened `RECENTS_PROJECTS_MAX` projects and the
 * last `FORGOTTEN_MAX` forgotten ids, so a save never writes a file the next load refuses (which
 * would rebuild the index and lose the forgotten ids).
 */
export function trimRecents(recents: RecentsFile): RecentsFile {
  return {
    ...recents,
    projects: [...recents.projects]
      .sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))
      .slice(0, RECENTS_PROJECTS_MAX),
    forgotten: recents.forgotten.slice(-FORGOTTEN_MAX),
  };
}

export function createRecentsStore(
  configDir: string,
  options: RecentsStoreOptions = {},
): RecentsStore {
  const path = join(configDir, RECENTS_FILE);
  const maxBytes = options.maxBytes ?? RECENTS_MAX_BYTES;
  return {
    async load() {
      let text: string;
      try {
        const read = await readBounded(path, maxBytes);
        if ('tooLarge' in read) return { ok: false, reason: 'the index is too large' };
        text = read.text;
      } catch (error) {
        const errno = (error as NodeJS.ErrnoException | null)?.code ?? 'unknown';
        return { ok: false, reason: errno === 'ENOENT' ? 'no index yet' : `unreadable (${errno})` };
      }
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return { ok: false, reason: 'the index is not valid JSON' };
      }
      const parsed = RecentsFileSchema.safeParse(raw);
      if (!parsed.success) return { ok: false, reason: 'the index has the wrong shape' };
      return { ok: true, recents: parsed.data };
    },
    async save(recents) {
      const text = `${JSON.stringify(RecentsFileSchema.parse(trimRecents(recents)), null, 2)}\n`;
      if (Buffer.byteLength(text, 'utf8') > maxBytes) {
        throw new Error(`the recents index would be larger than ${String(maxBytes)} bytes`);
      }
      await writeFileAtomic(path, text);
    },
  };
}
