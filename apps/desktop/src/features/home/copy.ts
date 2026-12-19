import type { ProjectUnavailableReason } from '@frisket/contracts';
import { checkProjectName } from '@frisket/core';

/** The kinds of site the chips offer; `other` adds nothing to the first message. */
export const PROJECT_TYPES = [
  { id: 'landing', label: 'Landing page', phrase: 'a landing page' },
  { id: 'portfolio', label: 'Portfolio', phrase: 'a portfolio' },
  { id: 'docs', label: 'Docs site', phrase: 'a docs site' },
  { id: 'dashboard', label: 'Dashboard', phrase: 'a dashboard' },
  { id: 'other', label: 'Other', phrase: null },
] as const;
export type ProjectTypeId = (typeof PROJECT_TYPES)[number]['id'];

export const EMPTY_LINE =
  'Your table is empty. Start with a prompt, or open the sample project to see every stage.';

/** The template every new project starts from; the landing template is the only one bundled. */
export const START_TEMPLATE = 'landing';

/** The fixed name of the sample project; a second one lands in a numbered folder beside it. */
export const SAMPLE_NAME = 'Sample project';

const REASONS: Record<ProjectUnavailableReason, string> = {
  'folder-missing': 'The folder is gone or was moved.',
  'manifest-missing': 'The folder has no project file.',
  'manifest-unreadable': 'The project file cannot be read.',
  'manifest-invalid': 'The project file is not valid.',
  'newer-version': 'A newer version of Frisket made this project.',
  'id-mismatch': 'The project file belongs to another project.',
};

export const reasonText = (reason: ProjectUnavailableReason): string => REASONS[reason];

const NAME_WORDS = 6;
const NAME_MAX = 60;
const FALLBACK_NAME = 'New project';

/** Characters the project name rule refuses: invisible, control and text direction ones. */
const REFUSED = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu;

/** A project name from the first words of the prompt; always one the core name rule accepts. */
export function nameFromPrompt(prompt: string): string {
  const words = prompt.trim().split(/\s+/).slice(0, NAME_WORDS).join(' ');
  const cleaned = words
    .replace(/\u200b/g, ' ')
    .replace(REFUSED, '')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Cut by code points so a pair of surrogate halves is never split.
  const cut = Array.from(cleaned).slice(0, NAME_MAX).join('').trim();
  const name = cut.length === 0 ? cut : cut.charAt(0).toUpperCase() + cut.slice(1);
  const checked = checkProjectName(name);
  return 'name' in checked ? checked.name : FALLBACK_NAME;
}

/** The first message to the agent: the person's words, led by the chosen kind of site. */
export function firstMessage(prompt: string, type: ProjectTypeId | null): string {
  const phrase = PROJECT_TYPES.find((entry) => entry.id === type)?.phrase ?? null;
  const text = prompt.trim();
  return phrase === null ? text : `I want to make ${phrase}. ${text}`;
}

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86_400_000],
  ['month', 30 * 86_400_000],
  ['week', 7 * 86_400_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/** "3 hours ago" style text for a timestamp; under a minute reads "just now". */
export function updatedAgo(iso: string, now: number): string {
  const diff = Date.parse(iso) - now;
  if (Number.isNaN(diff)) return 'unknown';
  const formatter = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  for (const [unit, size] of UNITS) {
    if (Math.abs(diff) >= size) return formatter.format(Math.round(diff / size), unit);
  }
  return 'just now';
}
