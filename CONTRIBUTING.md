# Contributing

## Setup

Requirements: Node 22.18 or newer, pnpm 10 (the version in `packageManager`), Bun 1.4, a Rust
toolchain, and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/). Everything
works on macOS, Windows and Linux; scripts avoid shell-specific syntax.

```sh
pnpm install      # also installs the Husky hooks
```

pnpm holds back any release younger than 7 days (`minimumReleaseAge` in `pnpm-workspace.yaml`),
except the first-party `@noctcore/*` scope.

## The gate

One command runs everything CI runs:

```sh
pnpm gate
```

It is `@noctcore/harness check`, reading `.noctcore/harness.json`. The checks, in order:

| Check      | Command                       | What it holds                                                                                                                                            |
| ---------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| format     | `pnpm format:check`           | Prettier, with `.editorconfig` for whitespace                                                                                                            |
| lint       | `pnpm lint`                   | typescript-eslint strict plus the noctcore plugins (react, code-quality, architecture, monorepo, security, async-safety), including the layer boundaries |
| repo-rules | `pnpm exec harness lint-meta` | lockfile sources, single versions, build-script allowlist, MIT license, commit scopes, declared workspace deps, no agent instruction files               |
| codegen    | `pnpm codegen:check`          | generated Rust contracts and the wire fixture are current                                                                                                |
| typecheck  | `pnpm typecheck`              | `tsc` strict in every workspace                                                                                                                          |
| test       | `pnpm test`                   | vitest in every workspace                                                                                                                                |
| build      | `pnpm build`                  | the UI bundle and the compiled sidecar                                                                                                                   |
| rust       | `pnpm rust`                   | `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`                                                                                            |

The harness runs every check even after a failure and prints the full list at the end. Every lint
rule is `error` or `off`, never `warn`. A rule that seems wrong is reported (as an issue on the
plugin, with the code that tripped it), not disabled inline.

While working, run the targeted command for what you touched, for example
`pnpm --filter @frisket/providers test` or `pnpm --filter @frisket/desktop typecheck`, and the full
gate before you push.

## Screenshots

The README images are generated, not taken by hand: `pnpm showcase` starts the studio UI in its
dev-only fixture mode (`?showcase=light` or `?showcase=dark`, answered by
`apps/desktop/src/lib/showcase`, never part of a production build) next to a scratch copy of the
landing template named Ledgerly, captures each view with `@noctcore/showcase-kit` (run through
`pnpm dlx`, pinned, never a repository dependency, because the kit's image library ships LGPL
licensed binaries) in Google Chrome at a frozen clock, and writes them to `docs/screenshots`. The configs and the views are in
`scripts/showcase`. The first run installs the sample site's packages (network needed once); no
browser is downloaded. `pnpm showcase --hash` prints a SHA-256 per image, so two runs can be
compared: on one machine and Chrome they match byte for byte. Commit the images only when a screen
changed on purpose, and look at every one first: no real path, user name or project may show.

## Packaging

```sh
pnpm --filter @frisket/desktop build:app
```

This is `tauri build` with `src-tauri/tauri.release.conf.json`, which compiles the sidecar and
bundles it. A release build without that config stops in `build.rs` with a message saying so.

## Tests

- TypeScript tests use vitest and sit next to the code as `*.test.ts`.
- Providers must pass `describeProviderConformance`. The live Claude run is opt-in and spends real
  usage: `FRISKET_LIVE_CLAUDE=1 pnpm --filter @frisket/providers test`. CI never sets it.
- The real template dev server test installs from the network and is opt-in:
  `FRISKET_DEVSERVER_TEMPLATE=1 pnpm --filter @frisket/sidecar test src/devserver/template-devserver.test.ts`.
  The required gate leaves it off; the `template smoke` CI job (not a required check) sets it.
- Rust tests: unit tests next to the code, integration tests in `apps/desktop/src-tauri/tests`. The
  real-sidecar test skips itself when Bun or the installed workspace is missing.

## Changing the wire

1. Change or add the zod schema in `packages/contracts/src`. Add new methods to `METHODS`.
2. If Rust needs the type, list it in `RUST_EXPORTS`; add a representative message to
   `WIRE_SAMPLES`.
3. `pnpm codegen`, then commit the regenerated files with the schema change. Never edit
   `generated.rs` by hand.
4. Breaking change? Bump `PROTOCOL_VERSION`; the shell refuses a sidecar that speaks another one.

## Commits and branches

- Conventional commits, `type(scope): lowercase summary`, enforced by commitlint. The scope is a
  workspace folder name (`desktop`, `sidecar`, `contracts`, `providers`, `core`, `tokens`) or one of
  `repo`, `ci`, `docs`, `deps`. A lint-meta rule fails when a new workspace has no scope.
- One logical change per commit. Work on a branch (`feat/`, `fix/`, `chore/`, `docs/`) and open a
  pull request; nothing goes straight to `main`.
- The pre-commit hook runs ESLint and Prettier on staged files.
- No `Co-Authored-By` trailers and no "generated with" footers in commits or pull request text.

## Issues and labels

Work is tracked in issues, grouped by milestone (`v0.1.0` to `v1.0.0`) and listed in the pinned
"Roadmap to v1.0" issue. Each issue says what to build and has acceptance criteria as checkboxes;
it is sized so one person can finish it in one pull request. Pick one from the current milestone,
say so in a comment, and take it whole: if part of it is blocked, split that part into its own issue
first.

Labels come from the repository's label list; do not invent new ones.

| Kind     | Labels                                                                                                                                                            |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Type     | `bug`, `enhancement`, `documentation`, `ci`, `dependencies`, `security`                                                                                           |
| Area     | `area: desktop`, `ui`, `sidecar`, `contracts`, `providers`, `core`, `direction`, `blocks`, `skills`, `gate`, `workspace`, `export`, `settings`, `docs`, `tooling` |
| Priority | `P1-high`, `P2-medium`, `P3-low`                                                                                                                                  |
| Platform | `platform: windows`, `platform: macos`                                                                                                                            |
| Status   | `status: in progress`, `status: blocked` (waiting on the owner, a package or hardware)                                                                            |

## Pull requests

1. Branch from `main` and keep the change to one issue.
2. Run `pnpm gate` (or the targeted checks for what you touched, then the full gate before you ask
   for review). CI runs the same gate on Ubuntu, Windows and macOS; the Ubuntu and Windows checks are required and the macOS one is not.
3. Add a changeset when the change is visible to someone using the app (see below).
4. Open the pull request with a title in the commit format, fill in the template, link the issue with
   `Closes #n`, and copy that issue's type, `area: *` and priority labels. For a UI change, attach
   before and after screenshots in light and dark.
5. A maintainer reviews and merges. Do not merge your own pull request unless the maintainer has
   said that repository rules allow it.

Reviewers look at the diff, at what CI cannot see (a boundary crossed, a permission widened, a
secret in a log) and at whether the change weakens the gate itself.

## Changesets

The app has one version, the one in `apps/desktop/package.json`; `tauri.conf.json`, `Cargo.toml` and
the lockfile carry the same number. [Changesets](https://github.com/changesets/changesets) bumps it
and writes `apps/desktop/CHANGELOG.md`. Every other workspace is private and ignored, and nothing is
published to npm.

```sh
pnpm changeset          # describe the change and pick patch or minor
pnpm version-packages   # bump the version, update the changelog, sync the other manifests
pnpm version:check      # fail when the version files disagree
```

A change someone using the app would notice needs a changeset naming `@frisket/desktop`: a new
screen or behaviour is `minor` and a fix is `patch` while the version is 0.x. The changeset check
fails on any change under `apps/desktop/` without one, Rust and tests included, so add an empty one
with `pnpm changeset --empty` for internal changes there. Docs and CI changes outside `apps/desktop/`
need none. Write the summary for a reader of the changelog.

## Writing style

No em or en dashes anywhere (code, comments, docs, commits). Comments explain why, not what changed
or what used to be there.
