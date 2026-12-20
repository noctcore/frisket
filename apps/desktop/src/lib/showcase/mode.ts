/** The query parameter that turns the showcase fixture on: `?showcase=light` or `?showcase=dark`. */
export const SHOWCASE_PARAM = 'showcase';
/** With `?proposal=none` the demo project has no proposal waiting (the command field is free). */
export const PROPOSAL_PARAM = 'proposal';

const STORAGE_KEY = 'frisket:showcase';

export type ShowcaseTheme = 'light' | 'dark';

export interface ShowcaseMode {
  readonly theme: ShowcaseTheme;
  readonly proposalWaiting: boolean;
}

const isTheme = (value: unknown): value is ShowcaseTheme => value === 'light' || value === 'dark';

/**
 * The mode a showcase capture asks for, or null for a normal run. The query is kept in session
 * storage because the router drops it on the first navigation; a new query replaces the kept one.
 */
export function showcaseMode(
  search: string,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
): ShowcaseMode | null {
  const query = new URLSearchParams(search);
  const asked = query.get(SHOWCASE_PARAM);
  if (isTheme(asked)) {
    const mode = { theme: asked, proposalWaiting: query.get(PROPOSAL_PARAM) !== 'none' };
    storage.setItem(STORAGE_KEY, JSON.stringify(mode));
    return mode;
  }
  if (asked !== null) {
    // A showcase value that is no theme turns the mode off and forgets the kept one.
    storage.removeItem(STORAGE_KEY);
    return null;
  }
  try {
    const kept: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null');
    if (typeof kept !== 'object' || kept === null) return null;
    const { theme, proposalWaiting } = kept as Record<string, unknown>;
    return isTheme(theme) ? { theme, proposalWaiting: proposalWaiting !== false } : null;
  } catch {
    return null;
  }
}
