# Frisket

A local desktop studio where Claude agents design web projects with you. Capture references, choose
skills, a palette and fonts that are checked against WCAG and APCA, sketch pages as blocks, refine
them with live desktop, tablet and mobile previews and click-to-command edits, then export through a
standards gate to a properly built Figma file or a code handoff.

Frisket runs on your machine and drives the `claude` CLI you are already signed in to. It never asks
for an API key and never stores credentials. An `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` in
your shell is not passed to the CLI, so it cannot override your login and bill an API account; set
`FRISKET_ALLOW_API_KEY=1` if you want that. See [docs/claude-login.md](docs/claude-login.md) for
what Frisket runs, what it does not store, and what Anthropic's terms say.

## Status: foundation, pre-alpha

This repository holds the architecture, not the product screens yet. Nothing here is released, and
the studio screens below are designed but not built. What works today:

- A Tauri 2 desktop shell that launches and supervises a Bun sidecar over a versioned NDJSON protocol.
- A provider abstraction (`AgentProvider`, `ProviderSession`, `ProviderRegistry`) with a typed error
  model and a reusable conformance suite. `ClaudeProvider` (Agent SDK, logged-in CLI) and a
  `FakeProvider` both pass it.
- zod contracts with generated Rust types, checked for drift in the gate.
- A first-boot screen that shows whether the Claude CLI is installed, its version and whether it is
  signed in, styled with the design tokens.
- One gate command (`pnpm gate`) that runs format, lint (with architecture boundaries), repo rules,
  codegen drift, typecheck, tests, build and the Rust checks.

The design direction, tokens and the eight designed screens are in [docs/design](docs/design/README.md); technical notes behind the plan are in [docs/product/notes.md](docs/product/notes.md). Screenshots of the running app arrive with the first UI milestone. The plan, milestone by milestone, is in the pinned
**Roadmap to v1.0** issue.

## How it works

1. **Capture references.** Point Frisket at sites you like. It captures them at three widths and
   reads the colours, fonts and spacing they use, as local reference material.
2. **Set the direction.** Pick skills, a palette and a font pairing. Contrast is checked against
   WCAG 2.2 and shown as APCA lightness, failing colours are corrected with an undo, and a live
   proof restyles as you change things.
3. **Sketch and build.** Lay out pages as blocks and links between them. The agent builds them into
   a Vite and React project it owns, and you watch desktop, tablet and mobile previews update live.
   Click an element, say what to change, review the proposed diff, then apply it.
4. **Pass the gate and export.** Contrast, type, layout and accessibility checks, plus a scored
   critique and audit, must pass before export. The result is a Figma file built with variables,
   components and auto layout, or a code handoff bundle with an optional branch and pull request.

## The standards promise

Frisket does not leave standards as advice in a prompt. Colour, type and layout rules are programmatic
checks on the design, run while you work and again at export. Hard failures block the export. A
warning can be allowed, but only with a reason that is recorded. WCAG 2.2 AA is the gate; APCA is
shown as advisory while WCAG 3 is still a draft.

## Architecture

Three processes and six workspaces. The Rust shell owns the window and supervises a Bun sidecar; the
sidecar hosts the provider registry and speaks NDJSON on stdio; the React UI talks to the shell only.
Providers sit behind an abstract class, so another agent backend is an addition, not a rewrite. The
layer rules are enforced by the gate. [ARCHITECTURE.md](ARCHITECTURE.md) has the process model and the
boundaries, and [docs/adding-a-provider.md](docs/adding-a-provider.md) shows how to add a backend.

| Path                 | What it is                                                                    |
| -------------------- | ----------------------------------------------------------------------------- |
| `apps/desktop`       | Tauri 2 shell (Rust, `src-tauri`) and the React UI                            |
| `apps/sidecar`       | Bun process: wire protocol on stdio, hosts the provider registry              |
| `packages/contracts` | Versioned zod schemas for every message, plus the Rust codegen                |
| `packages/providers` | The provider abstraction, `ClaudeProvider`, `FakeProvider`, conformance suite |
| `packages/core`      | Domain types and pure functions shared by the UI and the sidecar              |
| `packages/tokens`    | Design tokens as CSS variables, light and dark, mapped to Tailwind v4         |

## Requirements

- The [Claude CLI](https://code.claude.com/docs) installed and signed in. It is optional for
  development: without it the first-boot screen says so.
- Node 22.18 or newer and pnpm 10 (the version in `packageManager`).
- Bun 1.4, which runs the sidecar and compiles it for release builds.
- A Rust toolchain (1.90 or newer).
- The [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS: WebView2 and the
  MSVC build tools on Windows, Xcode command line tools on macOS, WebKitGTK and friends on Linux.

CI runs the gate on Ubuntu, Windows and macOS.

## Getting started

```sh
pnpm install
pnpm dev          # the desktop app (Tauri dev, Vite and the sidecar)
pnpm dev:web      # the UI in a browser, talking to a real sidecar through a dev-only bridge
```

Run one real prompt through the provider layer, without the app (this spends a little usage):

```sh
pnpm --filter @frisket/sidecar prompt "Reply with one word"
```

## The gate

```sh
pnpm gate         # everything CI runs
```

`pnpm gate` runs format, lint, repo rules, codegen drift, typecheck, tests, build and the Rust checks,
prints every result at the end and fails if any check failed. [CONTRIBUTING.md](CONTRIBUTING.md)
lists each check.

## Contributing

Work is tracked in issues grouped by milestone. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the
branch and pull request flow, labels, commit format and changesets, and the
[Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately as
[SECURITY.md](SECURITY.md) describes.

## License

[MIT](LICENSE)
