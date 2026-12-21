# Starter templates

Each folder here is a standalone Vite app that Frisket copies into a new project's `app/` folder.
The manifest that lists a template's files, its Node range and its package manager, and the
function that writes it into a project, live in `packages/templates` (`@frisket/templates`).

A template is outside the repo's pnpm workspace on purpose: it has its own `package.json`,
`pnpm-lock.yaml` and a settings only `pnpm-workspace.yaml`, so a generated project installs exactly
what was tested here and never joins a workspace in a parent folder.

## What covers a template

| Check                          | Covers the template? | Why                                                                                           |
| ------------------------------ | -------------------- | --------------------------------------------------------------------------------------------- |
| `template smoke` CI job        | yes                  | writes a project, installs from the frozen lockfile, type checks, builds and checks the page  |
| `@frisket/templates` tests     | yes                  | the manifest lists exactly the files here and pins exact versions                             |
| Prettier (`pnpm format:check`) | yes                  | the files follow the repo style (the lockfile is ignored)                                     |
| ESLint (`pnpm lint`)           | no                   | the repo rules need the repo's tsconfig and dependencies; ignored in `eslint.config.js`       |
| Turborepo, typecheck, build    | no                   | not a workspace; the smoke job runs the template's own `build` (`tsc --noEmit && vite build`) |

## Adding or removing a file

Add the path to the template's `files` list in `packages/templates/src/manifest.ts`. A test fails
when the list and the folder differ. A file that shows the project name carries the placeholder
`__PROJECT_NAME__` and gets an entry in `fill` (`html` for markup, `js-string` for a quoted string
in code).

## Updating dependencies

Versions are exact, and every release in the lockfile is at least 7 days old, the same rule as the
repo (`minimumReleaseAge` in the template's `pnpm-workspace.yaml`; its empty
`minimumReleaseAgeExclude` keeps a machine wide exclude setting from switching the rule off).

1. In `templates/<id>/`, run `pnpm outdated`, then edit the exact versions in `package.json`.
   Keep `react`, `react-dom`, `tailwindcss` and `typescript` on the versions the desktop app uses
   where possible, so the studio and the generated app agree.
2. Run `pnpm install`. pnpm refuses a version younger than 7 days; pick an older one.
3. Run `pnpm --filter @frisket/templates test` and `pnpm --filter @frisket/templates smoke` from the
   repo root, then commit `package.json` and `pnpm-lock.yaml` together as `chore(templates): ...`.
4. When `vite` or `magic-string` changes, set the same exact version in the devDependencies of
   `packages/templates/package.json` (its tests run the template's source stamp plugin against
   them) and run `pnpm install` at the repo root. A test fails while the two differ.

A new version reaches only projects created after it. Existing projects keep the lockfile they were
created with.

## Source stamps

`frisket/plugins.ts` returns the Vite plugins Frisket adds, and `vite.config.ts` runs them before
the React plugin. Its `sourceStamps` plugin adds `data-src="<file>:<line>:<column>"` to every host
element on the dev server only, so no component file carries a stamp by hand and a production
build has none. The format and how selection reads it: ARCHITECTURE.md, Starter templates, Source
stamps. The smoke test checks both the dev stamps and their absence from the build.

## Selection overlay

`frisket/overlay.ts` is the script that lets a person pick an element in a Frisket proof. The
`selectionOverlay` plugin in `frisket/plugins.ts` adds it to the page on the dev server only; a
production build never loads it (checked by `packages/templates` and the smoke test). On the dev
server the plugin also sends `Content-Security-Policy: frame-ancestors` with the studio origins
(the desktop app's own, plus the exact loopback origins in `FRISKET_STUDIO_ORIGIN`, which the sidecar sets
only for a dev build of the studio), and the overlay talks only to a parent window that said hello
from one of them. Its messages follow `packages/contracts/src/proof-messages.ts`, and the desktop
tests run it against that schema. How the studio trusts those messages: ARCHITECTURE.md, The
workspace and its proofs, Selection.

Selecting is opt in. The overlay starts with it off (the page gets every click and hover, and the
overlay posts no selection, not even for a click the page dispatches) and the studio turns it on
and off with a `mode` message. The overlay answers each hello from the studio with a `ready`
carrying its protocol version; a project created before this existed keeps an older overlay that
never answers, always selects, and gets an Update action in the inspector that rewrites
`frisket/overlay.ts` from the template.

When a command about the selection is sent, the studio asks the overlay for a `capture`: the
element's text, outer HTML and styles as they are now, and a crop the page paints itself (a copy of
the element with its computed styles inline, drawn through an SVG image onto a canvas, at most 768
pixels a side). The crop is close to the proof, not exact: pseudo-elements, images from another
origin, CSS background images and web fonts are missing from it. ARCHITECTURE.md, Command field,
says why and what the studio checks.
