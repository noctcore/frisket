# Changesets

This folder holds [changesets](https://github.com/changesets/changesets): one Markdown file per
pending change, recording how the app version bumps and why. Add one with `pnpm changeset` and commit
it with the change.

Frisket is an app, not a library, so there is one version: the one in `apps/desktop/package.json`.
Every other workspace is listed under `ignore` in `config.json` and is never versioned or published.
Nothing here publishes to npm.

`pnpm version-packages` runs `changeset version` (which bumps `apps/desktop/package.json` and writes
`apps/desktop/CHANGELOG.md`) and then `scripts/sync-version.mjs`, which copies the number into
`tauri.conf.json`, `Cargo.toml` and the `frisket` entry in `Cargo.lock`. `pnpm version:check` fails
when those drifted.

A change that is visible to a user of the app (a screen, a behaviour, a fix) needs a changeset naming
`@frisket/desktop`. Docs, tests, CI and refactors inside the ignored workspaces do not; add an empty
one with `pnpm changeset --empty` if you want the check to say so explicitly.

During 0.x, new features are `minor` and fixes are `patch`. Write the summary for someone reading the
changelog: what changed for them, in one or two plain sentences.
