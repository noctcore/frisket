# Frisket

A local AI design studio. Claude agents design web projects with you: capture references, choose
skills, palette and fonts (checked against WCAG and APCA), sketch pages as blocks, refine them with
live device previews and click-to-command edits, then export through a standards gate to Figma or a
code handoff.

Frisket runs on your machine and drives the `claude` CLI you are already signed in to. It never asks
for an API key and never stores credentials. An `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` in
your shell is not passed to the CLI, so it cannot override your login and bill an API account; set
`FRISKET_ALLOW_API_KEY=1` if you want that.

## Status: foundation

This repository holds the architecture, not the product screens yet. What works today:

- A Tauri 2 desktop shell that launches and supervises a Bun sidecar over a versioned NDJSON protocol.
- A provider abstraction (`AgentProvider`, `ProviderSession`, `ProviderRegistry`) with a typed error
  model and a reusable conformance suite. `ClaudeProvider` (Agent SDK, logged-in CLI) and a
  `FakeProvider` both pass it.
- zod contracts with generated Rust types, checked for drift in the gate.
- A first-boot screen that shows whether the Claude CLI is installed, its version and whether it is
  signed in, styled with the design tokens.
- One gate command (`pnpm gate`) that runs format, lint (with architecture boundaries), repo rules,
  codegen drift, typecheck, tests, build and the Rust checks.

## Quick start

Requirements: Node 22.18 or newer, pnpm 10, Bun 1.4, a Rust toolchain, and the
[Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS. The `claude` CLI is
optional for development; without it the first-boot screen says so.

```sh
pnpm install
pnpm dev          # the desktop app (Tauri dev, Vite and the sidecar)
pnpm dev:web      # the UI in a browser, talking to a real sidecar through a dev-only bridge
pnpm gate         # everything CI runs
```

Run one real prompt through the provider layer, without the app:

```sh
pnpm --filter @frisket/sidecar prompt "Reply with one word"
```

## Repository

| Path                 | What it is                                                                    |
| -------------------- | ----------------------------------------------------------------------------- |
| `apps/desktop`       | Tauri 2 shell (Rust, `src-tauri`) and the React UI                            |
| `apps/sidecar`       | Bun process: wire protocol on stdio, hosts the provider registry              |
| `packages/contracts` | Versioned zod schemas for every message, plus the Rust codegen                |
| `packages/providers` | The provider abstraction, `ClaudeProvider`, `FakeProvider`, conformance suite |
| `packages/core`      | Domain types and pure functions shared by the UI and the sidecar              |
| `packages/tokens`    | Design tokens as CSS variables, light and dark, mapped to Tailwind v4         |

Read [ARCHITECTURE.md](ARCHITECTURE.md) for the process model and the boundaries,
[CONTRIBUTING.md](CONTRIBUTING.md) for the workflow and the gate, and
[docs/adding-a-provider.md](docs/adding-a-provider.md) to add another agent backend.

## License

[MIT](LICENSE)
