# Design brief

This is the design direction for the Frisket studio: what each screen shows, the tokens, the
interaction rules and what is still open. The screens were designed as static pages first and are
the reference the UI issues point at. Screenshots are in [`screens/`](screens), light and dark.

All data in the screenshots is invented: reference domains, project names, versions, paths, timings
and scores. Shortcuts use Mac glyphs; the Windows equivalents are assumed.

## Direction: proofing table

The user's site is the hero of every screen. It sits on a cool grey dot table as live proofs, at
desktop, mobile and tablet sizes. All chrome floats above it as islands: a slim 64 px rail, stage
tabs, an agent panel and inspectors.

A single fuchsia-magenta accent is used for two things only: the selection, and the one primary
action on each screen. Pass, warn and fail stay semantic and always pair an icon with a word.

The design avoids a plain chat pane next to a preview, because standards run through the flow:

- live checks on the selection,
- proposals with a diff before Apply,
- a gate on Export that blocks the pull request until it passes.

The mark is a mask sheet with a cut-out window and an accent underline.

## Token set

Each colour token uses `light-dark()` with `color-scheme: light dark`. `[data-theme]` overrides are
also supported. The implementation is `packages/tokens`.

| Token       | Light   | Dark    |
| ----------- | ------- | ------- |
| bg          | #eceef1 | #0e1114 |
| dot         | #cfd4da | #272d34 |
| surface     | #fafbfc | #161a1f |
| surface-2   | #f2f4f6 | #1d2228 |
| surface-3   | #e6e9ed | #262c33 |
| ink         | #14181d | #e9edf1 |
| ink-2       | #3f4751 | #b6bec8 |
| ink-3       | #5b6470 | #909aa5 |
| line        | #dde1e6 | #2a3038 |
| line-2      | #c9cfd6 | #37404a |
| ctl         | #7a838e | #69737f |
| accent      | #a3166e | #ec84c2 |
| accent-ink  | #fafbfc | #1f0a16 |
| accent-soft | #f7e6f0 | #33182b |
| pass        | #1b7343 | #53c98a |
| warn        | #8a5300 | #e6b04e |
| fail        | #c4262e | #ff8079 |

- **Contrast:** a headless scan of every text node found no WCAG AA failures in either theme on all
  eight screens. Field and control borders use `ctl` (about 3.7:1).
- **Fonts:** Geist and Geist Mono for the UI. The sample site uses Schibsted Grotesk and IBM Plex
  Mono, loaded only on the screens that show it.
- **Type scale:** 12, 13, 15 and 20.
- **Radii:** panels 14, nodes 10 to 12, controls 8, chips pill.
- **Motion:** press `scale(.97)` over 160 ms with `cubic-bezier(.23,1,.32,1)`; hover changes colour
  only. Reduced motion and forced colors are handled, including switches, the current tab, the
  segmented control, progress bars and the skip link.

## Interaction rules

- **Selection is prompt context.** Clicking an element in any proof selects it in all proofs and
  gives the agent its source, size, styles and a crop.
- **Propose, then apply.** An edit shows as a proposal with a diff. The person can Apply (the one
  primary action), Compare or Discard. Dashed means proposal, everywhere.
- **One command surface on Design.** The command field in the inspector handles requests about the
  selection; the agent composer handles free-form requests only.
- **Standards run through the flow.** Live checks on the selection, a gate on Export. Failures
  show the cause, the diff and a crop of the failing render, and offer a fix. Warnings offer
  Fix with agent or Allow with a reason. Whether a failure can be waived is still open (see Open
  design items).
- **Comments stay.** A comment pinned to an element persists until resolved and can be sent to the
  agent as a request.
- **Devices are always visible.** Desktop, tablet and mobile proofs are side by side, never behind
  a menu.
- **Agent output is collapsible.** Steps collapse, changes collapse to a single pill, and replies
  end with suggested next prompts.
- **Selection and primary action are the only accent uses.** Radio cards, type chips and nav items
  use a neutral ink ring.
- **The rail** is 64 px with short visible labels, for recognition. It has a fixed core (Pages,
  Layers, Tokens), then the current stage's panels after a divider.
- **Both themes ship**, following the system by default.

## Screens

### Workspace

Design and refine. [Light](screens/workspace-light.png), [dark](screens/workspace-dark.png).

![Workspace, light](screens/workspace-light.png)
![Workspace, dark](screens/workspace-dark.png)

- Desktop proof at 48 percent, a mobile proof large enough to read and a tablet proof.
- A Preview and Code switch, and a measurement tag on the selection.
- An inspector with a command field, a proposal diff with Apply, Compare and Discard, and live
  checks.
- A comment pinned to the tablet frame, with Send to agent.
- Changes collapsed to a single pill; agent replies end with suggested next prompts.

### Direction

References, palette and type. [Light](screens/direction-light.png),
[dark](screens/direction-dark.png).

![Direction, light](screens/direction-light.png)
![Direction, dark](screens/direction-dark.png)

- References as a one-line strip, with one capture in progress.
- The pinned Home proof restyles live from one narrow Palette and type panel: swatches, an
  auto-corrected Muted colour with Undo, a WCAG and APCA table and the type specimen with its
  checks.
- Skills grouped as Checks the gate runs and Craft the agent follows, with switches.

### Blocks

Page flow. [Light](screens/blocks-light.png), [dark](screens/blocks-dark.png).

![Blocks, light](screens/blocks-light.png)
![Blocks, dark](screens/blocks-dark.png)

- Page flow with orthogonal links, arrowheads and labels at each link's midpoint.
- A Sign up page placed under Pricing.
- A suggested FAQ row (dashed means proposal) and an agent suggestion card.
- A drop zone for a new page, the block library as a closable flyout and a floating toolbar.

### Export

The gate and the exports. [Light](screens/export-light.png), [dark](screens/export-dark.png).

![Export, light](screens/export-light.png)
![Export, dark](screens/export-dark.png)

- The gate dominates and is blocked by one failure. The failure shows the cause, the diff, a crop of
  the failing phone render, the primary action Apply proposed fix, and Open in Design.
- The warning offers Fix with agent or Allow with a reason.
- Eight passed checks collapse into one row, with render thumbnails below it.
- The Figma build and the code handoff sit in a right stack. The pull request is locked, and the
  reason is linked with `aria-describedby`.
- The state is shown blocked on purpose, so the non-happy path is visible; it ties back to the
  unapplied proposal on Workspace.

### First boot

Checks the Claude CLI. [Light](screens/firstboot-light.png), [dark](screens/firstboot-dark.png).

![First boot, light](screens/firstboot-light.png)
![First boot, dark](screens/firstboot-dark.png)

Shows whether the CLI is installed, its version and whether it is signed in, with the next step for
each state and one primary action.

### Onboarding

Five steps. [Light](screens/onboarding-light.png), [dark](screens/onboarding-dark.png).

![Onboarding, light](screens/onboarding-light.png)
![Onboarding, dark](screens/onboarding-dark.png)

The steps are Check this Mac, Projects folder, Default skills, Your standards bar and Figma
(optional). Magenta marks only the current step and the single primary action.

### Home

Start and recent projects. [Light](screens/home-light.png), [dark](screens/home-dark.png).

![Home, light](screens/home-light.png)
![Home, dark](screens/home-dark.png)

A centred prompt with type chips, then recent projects. With no projects, Recent projects becomes
one line, "Your table is empty. Start with a prompt, or open the sample project to see every
stage.", plus an Open the sample project button. This empty state is described here, not drawn.

### Settings

Agent section first. [Light](screens/settings-light.png), [dark](screens/settings-dark.png).

![Settings, light](screens/settings-light.png)
![Settings, dark](screens/settings-dark.png)

Provider, model, permission behaviour, the API key opt-in, the Claude path override and a detection
panel, then the remaining sections.

## Open design items

- **Waiving failures.** The principles say a gate failure cannot be waived, but the onboarding
  screen offers overriding one failure with a reason. Pick one rule before the gate ships (v0.3.0).
- **Inline explanations.** Help was the weakest heuristic. Lc, Fill only, Propose first and the gate
  are explained only in tooltips; add inline explanations.
- **One command surface on Design.** Settle the split between the inspector command field and the
  agent composer.
- **Export render crops** should be bigger.
- **Type scale.** Possibly add a 17 to 18 px step.
- **13 px floor.** Muted and mono text sits at a 13 px floor in the shared `.mono` class, so changing
  it touches all eight screens.
- **Settings selection.** Settings has a two-level selection that could be simpler.
- **First boot accent.** The amber card sits next to the magenta Continue button and the two compete.
- **Home is a flow.** The static design uses absolute positions that overlap under the WCAG text
  spacing override; build it as a flow and test it with that override.
- **Live regions.** Decided in the agent panel: static chips and counts carry no `role="status"`.
  One polite live region per surface reads each outcome once (the agent panel reads a turn's whole
  reply when it ends), so streamed chunks and old messages are never read out.
- **Scaled proofs** trigger false positives (nested cards, cramped padding) in automated design
  linting; they are not real problems.

## Scores

Each round was reviewed by fresh, independent reviewers on headless screenshots. The first four
screens reached 33 of 40 for critique and 18 of 20 for audit. The first boot, onboarding, home and
settings screens reached 32 of 40 and 18 of 20.
