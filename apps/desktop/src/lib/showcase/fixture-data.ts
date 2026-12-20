import type {
  ElementComment,
  ProjectManifest,
  ProjectSummary,
  Proposal,
  ProviderDetection,
  Settings,
} from '@frisket/contracts';
import { DEFAULT_PROOF_DEVICES } from '@frisket/core';

/** The frozen "now" of every showcase capture; the capture config freezes the browser clock to it. */
export const SHOWCASE_NOW = '2026-12-15T10:00:00.000Z';

/** Where the sample site's dev server listens; `scripts/showcase/servers.mjs` starts it there. */
export const SHOWCASE_PROOF_PORT = 5408;

export const SHOWCASE_PROJECT_ID = 'ledgerly';

/** A fixed, invented location: no real path or user name ever shows in a showcase image. */
const PROJECTS_FOLDER = '/home/demo/Frisket';

const minutesAgo = (minutes: number): string =>
  new Date(Date.parse(SHOWCASE_NOW) - minutes * 60_000).toISOString();

export const SHOWCASE_DETECTION: ProviderDetection = {
  providerId: 'claude',
  displayName: 'Claude CLI',
  installed: true,
  executablePath: '/usr/local/bin/claude',
  version: '2.1.80',
  auth: 'logged-in',
  authMethod: 'claude.ai',
  problems: [],
};

export function showcaseSettings(theme: 'light' | 'dark'): Settings {
  return {
    version: 3,
    projectsFolder: PROJECTS_FOLDER,
    defaultProviderId: 'claude',
    defaultModel: null,
    permissionMode: 'ask-before-shell',
    proposalMode: 'propose-first',
    allowApiKey: false,
    theme,
    claudePath: null,
    onboarded: true,
    onboardingStep: 'figma',
  };
}

function summary(id: string, name: string, stage: ProjectSummary['stage'], ago: number) {
  return {
    status: 'available',
    id,
    name,
    rootPath: `${PROJECTS_FOLDER}/${id}`,
    stage,
    createdAt: minutesAgo(ago + 60 * 24 * 9),
    updatedAt: minutesAgo(ago),
    lastOpenedAt: minutesAgo(ago),
  } satisfies ProjectSummary;
}

/** Recents, newest first. Ledgerly is the one the workspace shots open. */
export const SHOWCASE_PROJECTS: readonly ProjectSummary[] = [
  summary(SHOWCASE_PROJECT_ID, 'Ledgerly', 'design', 38),
  summary('harbor-coffee', 'Harbor Coffee', 'direction', 60 * 26),
  summary('fieldnotes', 'Fieldnotes', 'references', 60 * 24 * 4),
  summary('pinewood-studio', 'Pinewood Studio', 'design', 60 * 24 * 9),
];

export function showcaseManifest(project: ProjectSummary): ProjectManifest {
  return {
    version: 1,
    id: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    stage: project.stage,
    providerId: 'claude',
    sessionId: null,
    templateId: 'landing',
    devices: [...DEFAULT_PROOF_DEVICES],
  };
}

/** The sample site's Hero stamp for the headline, as the template's own plugin writes it. */
export const HERO_HEADLINE_STAMP = 'src/sections/Hero.tsx:8:9';

const HERO_PATCH = `diff --git a/src/sections/Hero.tsx b/src/sections/Hero.tsx
--- a/src/sections/Hero.tsx
+++ b/src/sections/Hero.tsx
@@ -7,8 +7,8 @@ export function Hero() {
         <p className="text-sm font-medium tracking-wide text-accent uppercase">{site.name}</p>
         <h1
           id="hero-title"
-          className="mt-4 font-display text-4xl leading-tight font-semibold tracking-tight sm:text-6xl"
+          className="mt-4 font-display text-5xl leading-none font-bold tracking-tighter sm:text-7xl"
         >
-          Say what you do in one clear sentence.
+          Know where every dollar went.
         </h1>
         <p className="mx-auto mt-6 max-w-xl text-lg text-text-muted">
`;

export const SHOWCASE_PROPOSAL: Proposal = {
  id: 'showcase-proposal-1',
  projectId: SHOWCASE_PROJECT_ID,
  status: 'pending',
  prompt: 'Make the headline bolder and say what Ledgerly is for',
  createdAt: minutesAgo(4),
  view: 'proposed',
  files: [{ path: 'src/sections/Hero.tsx', change: 'modified' }],
  patch: HERO_PATCH,
  patchTruncated: false,
  changesIgnoreRules: false,
  recovered: false,
};

export const SHOWCASE_COMMENT: ElementComment = {
  id: 'showcase-comment-1',
  element: {
    stamp: 'src/sections/Hero.tsx:19:11',
    index: 0,
    device: 'desktop',
    tag: 'a',
    component: 'Hero',
    text: 'Get started',
  },
  text: 'Say what the button does: "Open your first ledger".',
  createdAt: minutesAgo(12),
  sentAt: null,
  resolvedAt: null,
};

export const SHOWCASE_APPLY_COMMIT = '3f9c1d0a7b2e4c58a6d1e9f04b7a2c3d5e6f7a8b';
