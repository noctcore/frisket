<p align="center">
  <img src="docs/screenshots/hero.webp" alt="Frisket: a local studio where Claude agents design web projects with you. The banner shows the settings, home and workspace screens." width="100%">
</p>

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

## Status: pre-alpha

Nothing here is released yet. The foundation and the first studio screens run today; the rest of
the pipeline below is planned. What works:

- **Home.** Describe what to make, pick a project type and start a project from the bundled landing
  page template; recent projects are listed with their stage.
- **First boot and onboarding.** The first screen shows whether the Claude CLI is installed, its
  version and whether it is signed in; onboarding then sets the projects folder.
- **Settings.** Theme, the model, when the agent must ask before changing files, and the Claude CLI
  Frisket runs, with a re-check.
- **The workspace.** The project's own dev server, shown as live desktop, tablet and mobile proofs
  side by side.
- **Select, then ask.** Click an element in any proof to see its source file and size, then type
  what to change. The request carries the element's source location and a crop of it.
- **Proposals.** A change the agent makes waits as a diff. Apply commits it to the project's git
  history, Compare shows the files and proofs as they were before, Discard puts them back.
- **Comments.** Pin a note to an element; pins show on every proof, and the comments can be sent to
  the agent together.
- **Under it.** A Tauri 2 shell that supervises a Bun sidecar over a versioned NDJSON protocol, a
  provider abstraction (`ClaudeProvider` through the Agent SDK and your logged-in CLI, plus a
  `FakeProvider`, both passing one conformance suite), zod contracts with generated Rust types, and
  one gate command (`pnpm gate`) for format, lint, repo rules, codegen drift, typecheck, tests, build
  and the Rust checks.

A full run of a request against a live Claude session is still being verified end to end
([#152](https://github.com/noctcore/frisket/issues/152)). References, direction, blocks and export
are not built yet. The design direction, tokens and the eight designed screens are in
[docs/design](docs/design/README.md); technical notes behind the plan are in
[docs/product/notes.md](docs/product/notes.md). The plan, milestone by milestone, is in the pinned
**Roadmap to v1.0** issue.

## Screenshots

Captured from the running UI with demo data (a sample project called Ledgerly), so they are the
same on every run. Light and dark follow your GitHub theme.

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/home.webp">
        <img src="docs/screenshots/light/home.webp" alt="Frisket home: a prompt box asking what to make, project type chips and a list of recent projects.">
      </picture>
      <sub>Home: start a project, or open a recent one.</sub>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/workspace.webp">
        <img src="docs/screenshots/light/workspace.webp" alt="The workspace: live desktop, tablet and mobile previews of a landing page, a numbered comment pin, and the agent panel.">
      </picture>
      <sub>Workspace: live proofs at three widths.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/inspector.webp">
        <img src="docs/screenshots/light/inspector.webp" alt="A selected heading outlined in all three previews, its source file and size in the inspector, and a command typed into the change field.">
      </picture>
      <sub>Select an element and say what to change.</sub>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/proposal.webp">
        <img src="docs/screenshots/light/proposal.webp" alt="A proposed change to one file as a diff, with Apply, Compare and Discard, and the agent panel noting that a file waits for review.">
      </picture>
      <sub>Review the proposed diff, then apply or discard it.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/comment.webp">
        <img src="docs/screenshots/light/comment.webp" alt="A comment pinned to the Get started button in each preview, with its card open under the desktop preview.">
      </picture>
      <sub>Pin a comment to an element.</sub>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/settings.webp">
        <img src="docs/screenshots/light/settings.webp" alt="Frisket settings: the Claude CLI it runs prompts through, the model, and when it asks before changing files.">
      </picture>
      <sub>Settings: the Claude CLI, the model and permissions.</sub>
    </td>
  </tr>
</table>

To regenerate them, see [Screenshots](CONTRIBUTING.md#screenshots) in CONTRIBUTING.md.

## Where this is going

The full pipeline. Home, the workspace, selection, proposals and comments from step 3 run today;
the rest is planned.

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

This is the design the export gate is being built to; the checks are not built yet.

Frisket does not leave standards as advice in a prompt. Colour, type and layout rules are programmatic
checks on the design, run while you work and again at export. Hard failures block the export. A
warning can be allowed, but only with a reason that is recorded. WCAG 2.2 AA is the gate; APCA is
shown as advisory while WCAG 3 is still a draft.

## Architecture

Three processes and seven workspaces. The Rust shell owns the window and supervises a Bun sidecar; the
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
| `packages/templates` | The project templates Frisket copies into a new project (a landing page)      |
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
