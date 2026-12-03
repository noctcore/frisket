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

const RecentEntrySchema = z.strictObject({
  id: ProjectIdSchema,
  rootPath: AbsolutePathSchema,
  /** The last name seen, so an unavailable project still shows a name the person knows. */
  name: z.string().min(1),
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

export function createRecentsStore(configDir: string): RecentsStore {
  const path = join(configDir, RECENTS_FILE);
  return {
    async load() {
      let text: string;
      try {
        const read = await readBounded(path, RECENTS_MAX_BYTES);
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
      const checked = RecentsFileSchema.parse(recents);
      await writeFileAtomic(path, `${JSON.stringify(checked, null, 2)}\n`);
    },
  };
}
