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
- One logical change per commit. Work on a branch and open a pull request.
- The pre-commit hook runs ESLint and Prettier on staged files.

## Writing style

No em or en dashes anywhere (code, comments, docs, commits). Comments explain why, not what changed
or what used to be there.
