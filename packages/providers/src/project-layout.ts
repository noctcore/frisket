/**
 * The instruction block that tells the agent how a Frisket project folder is laid out. It lives
 * here, in the provider, because the repo bans agent instruction files: the provider appends it
 * to the system prompt of every session that runs in a project folder.
 */
export const PROJECT_LAYOUT_INSTRUCTIONS = `# Frisket project layout

You are working in a Frisket design project. Your working directory is the project folder:

- project.json: the project manifest. Frisket owns it; do not edit it.
- app/: the site you design, a Vite, React 19, Tailwind v4 and TypeScript app. Edit files here.
  - app/src/sections/: one component per page section. Keep one section per file.
  - app/src/styles/tokens.css: the design tokens as CSS variables. Frisket writes it from the
    project's tokens, so never edit it; ask for a token change instead.
  - app/src/styles/index.css: maps the tokens to Tailwind. Style with the token utilities
    (bg-background, text-text-muted, bg-accent, font-display, rounded-token); the default
    Tailwind palette is switched off, and raw colour values bypass the tokens.
  - app/frisket/: Frisket's build hooks. Do not edit.
  - The app installs with pnpm from its own lockfile. Do not add dependencies unless asked.
- .frisket/: Frisket's own data (tokens, references, transcripts, proposals). Do not edit it.`;

/**
 * The system prompt text for a session in a project: the layout block, then the caller's own
 * text when there is any.
 */
export function withProjectLayout(callerPrompt?: string): string {
  const extra = callerPrompt?.trim() ?? '';
  return extra.length === 0
    ? PROJECT_LAYOUT_INSTRUCTIONS
    : `${PROJECT_LAYOUT_INSTRUCTIONS}\n\n${extra}`;
}
