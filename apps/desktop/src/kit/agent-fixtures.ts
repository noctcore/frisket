import { nowMs } from '../lib/clock.ts';
import type { PermissionBlock, Turn } from '../lib/session-state.ts';

/** Invented content for the agent preview: no real path, name or address. */
const CWD = '/home/demo/Frisket/ledgerly';

const LONG_URL =
  'https://assets.example.com/uploads/2026/12/ledgerly-hero-screenshot-with-a-very-long-file-name-v3-final.png?width=2400&quality=82&token=8f14e45fceea167a5a36dedd4bea2543';

const REPLY = `I tightened the hero and moved the call to action above the fold.

## What changed

- The headline is now **two lines** at 1280 px, down from four.
- The subtitle uses \`text-ink-2\` so it reads as secondary.
- Spacing follows the 8 px scale:
  - \`pt-24\` on the section
  - \`gap-6\` between the copy and the button

The button label now says what it does:

\`\`\`tsx
export function Hero({ site }: { readonly site: Site }) {
  return (
    <section className="mx-auto max-w-6xl px-6 pt-24">
      <h1 className="font-display text-5xl leading-none font-bold tracking-tighter sm:text-7xl">
        {site.headline}
      </h1>
      <a href="/signup" className="mt-8 inline-flex h-11 items-center rounded-md bg-accent px-5">
        Open your first ledger
      </a>
    </section>
  );
}
\`\`\`

| Check | Before | After |
| --- | :---: | ---: |
| Contrast | 3.9:1 | 7.2:1 |
| Tap target | 36 px | 44 px |

> The screenshot you linked (${LONG_URL}) shows the old button.

See the [contrast notes](https://example.com/contrast) and the [local file](src/sections/Hero.tsx). A tag like <script>alert(1)</script> stays text. The [guide to contrast ratios, tap target sizes and readable line lengths on small screens](https://docs.example.org/guides/contrast) explains the numbers.

\`\`\`frisket-next
Check the hero on the phone proof
Tighten the footer spacing
\`\`\``;

const STREAMING = `Reading the footer first. The links sit in three columns that collapse to one at 390 px, but the gap between them stays at \`gap-12\`, which`;

const permission: PermissionBlock = {
  kind: 'permission',
  requestId: 'kit-perm',
  toolName: 'Bash',
  inputSummary: 'pnpm build',
  projectPath: CWD,
  preview: {
    kind: 'command',
    command: 'pnpm build && pnpm exec vitest run --reporter=dot src/sections',
    truncated: false,
  },
  inputSummaryFullLength: null,
  grantScope: 'exact-command',
  canAllowSession: true,
  live: true,
  timeoutMs: 120_000,
  deadline: nowMs() + 96_000,
  status: 'open',
};

const base = {
  model: null,
  usage: null,
  error: null,
  result: null,
  durationMs: null,
  request: null,
  attachments: [],
} as const;

/** A sent screenshot's thumbnail: a plain two-tone tile, enough to show where pictures sit. */
const THUMBNAIL = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#cfd4da"/><rect y="40" width="64" height="24" fill="#7a838e"/></svg>',
)}`;

/** A finished turn with Markdown, steps (one failed), changes and next prompts. */
export const KIT_DONE: Turn = {
  ...base,
  turnId: 1,
  prompt: 'Make the hero work better on phones, and check the button contrast',
  attachments: [{ name: 'hero-phone.png', thumbnail: THUMBNAIL, image: null }],
  status: 'completed',
  blocks: [
    {
      kind: 'tool',
      toolUseId: 'k1',
      toolName: 'Read',
      input: { file_path: `${CWD}/src/sections/Hero.tsx` },
      result: { isError: false, content: 'export function Hero() {\n  return <section />;\n}' },
    },
    {
      kind: 'tool',
      toolUseId: 'k2',
      toolName: 'Skill',
      input: { skill: 'contrast-audit' },
      result: { isError: true, content: 'Unknown skill: contrast-audit. Use one of: taste, a11y.' },
    },
    {
      kind: 'tool',
      toolUseId: 'k3',
      toolName: 'Edit',
      input: {
        file_path: `${CWD}/src/sections/Hero.tsx`,
        old_string: 'pt-32',
        new_string: 'pt-24',
      },
      result: { isError: false, content: 'The file was updated.' },
    },
    { kind: 'text', text: REPLY },
  ],
  fileEdits: [{ toolUseId: 'k3', path: `${CWD}/src/sections/Hero.tsx`, operation: 'modify' }],
};

/** A running turn: streaming text, then a step waiting on a permission. */
export const KIT_RUNNING: Turn = {
  ...base,
  turnId: 2,
  prompt: 'Tighten the footer spacing',
  status: 'running',
  blocks: [
    {
      kind: 'tool',
      toolUseId: 'k4',
      toolName: 'Grep',
      input: { pattern: 'gap-12', path: `${CWD}/src` },
      result: { isError: false, content: 'src/sections/Footer.tsx:14' },
    },
    { kind: 'text', text: STREAMING },
    permission,
  ],
  fileEdits: [],
};

/** A running turn that is only streaming text, so its caret shows. */
export const KIT_STREAMING: Turn = {
  ...base,
  turnId: 3,
  prompt: 'And the newsletter form?',
  status: 'running',
  blocks: [{ kind: 'text', text: 'The form sits in a **two column** grid that' }],
  fileEdits: [],
};

/** A running turn with nothing to show yet: the working line. */
export const KIT_WAITING: Turn = {
  ...KIT_STREAMING,
  turnId: 4,
  prompt: 'Then the 404 page',
  blocks: [],
};

export const KIT_CWD = CWD;
