# Technical notes

Findings about the technologies Frisket builds on, gathered on 2026-12-03. Issues cite the numbered
sections. Facts marked (primary) come from the vendor or project documentation read directly;
(secondary) come from articles, forums or community reports; (unverified) could not be confirmed.
Check anything load-bearing against the source before relying on it, because these tools change.

## 1. Scope

Frisket needs six technical capabilities: a properly built Figma file from its own output, a way to
select an element in a live preview and map it to source, palette and font checks, the Claude Agent
SDK inside a desktop app, capture of reference sites, and a skill format for the agent. The sections
below cover each.

## 2. Skills as SKILL.md folders

- A skill is a folder with a `SKILL.md` file (frontmatter plus instructions) and optional scripts
  and references. Forking one is a file copy.
- Third-party skills carry their own licences, and some state none in the repository or in the
  frontmatter. Read the `LICENSE` file of each before bundling or adapting it, and record the
  origin and licence of every bundled skill.
- Useful structure seen in published design skills: tiers of rules (floor rules that never ship
  broken, defaults that can be overruled with a recorded reason, finishing details), a linter that
  checks rendered pages at several widths, and a fresh-context reviewer as the final check.
- Skills load from `~/.claude` by default. Frisket's own library must be passed to the Agent SDK
  explicitly (a plugin by local path, or an explicit settings source) so the user's global setup
  does not leak into sessions. See section 6.

## 3. Figma export paths and limits

A properly built Figma file is feasible, but only through the Figma Plugin API run via the remote
MCP `use_figma` tool (or a plugin of our own). The REST API cannot create design nodes. It is a
step-by-step build, not a one-click conversion.

Paths, best to worst:

1. **`use_figma` (remote MCP, write).** Runs JavaScript through the Plugin API in a real file. Can
   create frames, components, variants, variables and auto layout, built with the file's libraries.
   Limits (primary,
   <https://developers.figma.com/docs/figma-mcp-server/write-to-canvas>):
   - needs a Professional, Education, Organization or Enterprise plan, edit access and a Full seat
     for writes;
   - 48,000 UTF-8 bytes maximum per call return, so large changes go in chunks;
   - it cannot add images itself: use `upload_assets` (up to 60 files, 10 MB each) or
     `generate_image`;
   - fonts must be uploaded to the Figma account, local fonts are unavailable;
   - components need manual publishing before Code Connect, and output may need cleanup.

   The official `figma-use` skill is mandatory reading before any call, and `figma-generate-design`
   and `figma-generate-library` skills exist. Plugin API gotchas (secondary): set FILL or HUG sizing
   after `appendChild`; `await loadFontAsync` before writing text; binding variables to typography
   was historically limited (Plugin API update 91 added text bound variables,
   <https://developers.figma.com/docs/plugins/updates/2024/04/16/version-1-update-91>).

2. **`generate_figma_design`** (remote only). Starts the app locally, injects a capture script and
   opens a browser; the result is flat layers without a connection to libraries, and auto layout is
   not mentioned (primary, <https://developers.figma.com/docs/figma-mcp-server/code-to-canvas/>).
   Matching variables bind automatically if the file's library has them. Good fidelity, weak
   structure.
3. **`html_to_figma`** (remote only). Takes self-contained HTML (max 50 MB), up to 20 elements into
   frames per call, as plain layers with no components, libraries or variables (primary,
   <https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/>).
4. **Open source HTML to Figma converters** exist but are best effort: no iframes or pseudo
   elements, and exported auto layout is imperfect and can break on resize (secondary).
5. **REST API.** Reads files, comments and webhooks. A variables write endpoint exists
   (`POST /v1/files/:key/variables`) but only on the Enterprise plan with a Full seat and the
   `file_variables:write` scope (secondary,
   <https://developers.figma.com/docs/rest-api/variables-endpoints>). Treat REST as read only for
   layout; node creation through REST is an unverified negative.

Practical recipe: generate tokens (variables) first, then components, then screens composed of
component instances, one section per `use_figma` call. Verify by comparing screenshots of the Figma
frames with the project's renders. Rate limits and credits apply
(<https://developers.figma.com/docs/figma-mcp-server/rate-limits-access/>) and may change.

## 4. Element selection and edit in place

| Technique                        | How                                                                                                                                                      | Fragility                                                                                                                                                                                                                                                         |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build time source stamps         | A build plugin tags every JSX element with a stable id or `data-src="file:line:col"`; a click maps the id to a source location and the edit patches code | Needs your own build step; ids can desync on renames                                                                                                                                                                                                              |
| React fiber debug info           | Map a DOM node to the nearest fiber (for example with `bippy` `getFiberFromHostInstance`), walk ancestors and read the source location                   | React 19 removed `_debugSource` and `__source`; the location is now derived lazily from component stacks, and fiber internals are unstable (<https://github.com/facebook/react/issues/29092>). `@babel/plugin-transform-react-jsx-source` restores it (secondary) |
| Source maps and component stacks | Resolve `_debugStack` through source maps                                                                                                                | Dev only, needs maps                                                                                                                                                                                                                                              |
| Overlay in your own preview      | Own the dev server, inject a script that posts element info to the shell with `postMessage`                                                              | Cross origin and hot reload concerns                                                                                                                                                                                                                              |

For an app the studio generates itself, the simplest robust approach is a small Vite plugin (SWC or
Babel) that stamps `data-src="file:line:col"` on every JSX element in dev, plus a fallback of LLM
matching by selector and text. The agent is handed a selector, the source location, a screenshot and
computed styles, and edits real files. For pure style tweaks (spacing, colour) a direct AST edit is
cheaper and instant compared with an LLM call.

A helper library for fiber based selection exists: React Grab
(<https://www.mintlify.com/aidenybai/react-grab/concepts/how-it-works>, secondary), which is MIT.

## 5. Palette and font tooling

- **culori** (<https://culorijs.org/api/>): OKLCH and many spaces, `wcagContrast`, `clampChroma`,
  gamut mapping (`toGamut`). v1 removed `clamp()`; use `clampRgb` or `clampChroma`
  (<https://culorijs.org/guides/migration/>). Check the licence before adding it.
- **Leonardo** (<https://github.com/adobe/leonardo>): `@adobe/leonardo-contrast-colors` generates
  colours from a target contrast ratio, Apache-2.0, WCAG 2 oriented, APCA not mentioned (primary).
- **apca-w3** (<https://github.com/Myndex/apca-w3>): `calcAPCA`, a signed Lc value, beta. The
  library is licensed to W3 and the AGWG with limitations: read `LICENSE.md` before bundling
  (primary).
- **Standards status.** WCAG 2.2 remains the compliance target. WCAG 3 is a working draft (September
  2026 draft); its contrast algorithm is undetermined and APCA's inclusion is unresolved (secondary,
  <https://adrianroselli.com/2026/04/wcag3-contrast-as-of-april-2026.html>,
  <https://www.w3.org/TR/2026/DNOTE-wcag-3.0-explainer-20260910/>). Recommendation: gate on WCAG
  2.2 AA ratios and show APCA Lc as advisory.
- **Scales.** Radix style 12 step scales with defined roles are a good template for generated
  palettes (not researched in detail, unverified).
- **Fonts.** The Fontsource REST API (`https://api.fontsource.org/v1/fonts`, filterable by subsets,
  weights, styles and variable; a per font endpoint returns woff2, woff and ttf URLs;
  <https://fontsource.org/docs/api/fonts>) is built from `google-font-metadata`, which also exports
  an axis registry (<https://github.com/fontsource/google-font-metadata>). The Google Fonts Developer
  API lists families (<https://developers.google.com/fonts/docs/developer_api>); its response schema
  was not verified. Google Fonts Knowledge has pairing guidance as articles only, with no dataset.
- **What can be checked automatically:** contrast ratios for every text and background token pair and
  state (WCAG 2.2 AA: 4.5 for text, 3.0 for large text and non-text); font availability and licence
  (OFL via Fontsource); variable axes present; the weight range covers the scale; x-height and
  category mismatch between a pair (computed from font files with fontkit or opentype.js); body size
  and line height minimums; a monotonic fluid type scale; at most two families; subset coverage for
  the project's languages (for example Polish diacritics). What cannot be checked is whether a pair
  has the right mood: treat pairing as curated rules plus the skill's taste, validated by checks.

## 6. The Agent SDK in a desktop app, and its terms

Facts from the documentation (primary,
<https://code.claude.com/docs/en/agent-sdk/overview>,
<https://code.claude.com/docs/en/legal-and-compliance>):

- The SDK is a library (TypeScript and Python) that runs the Claude Code binary. It supports built in
  tools, hooks, subagents, MCP, permissions, sessions, skills, commands and memory loaded from
  `.claude/` and `~/.claude/`, and plugins by local path.
- It is governed by Anthropic's Commercial Terms of Service, including when it powers products for
  your own customers.
- Authentication: developers building products should use API key auth or a supported cloud
  provider. Anthropic does not permit third party developers to offer Claude.ai login in their own
  applications or to route requests through Free, Pro, Max or Ultra plan credentials on behalf of
  their users, and developers may not collect or store Claude.ai credentials. Exception on the same
  page: an end user may sign in to the unmodified Claude Code binary with their own subscription,
  including where a platform hosts it.
- Branding: "Claude Agent" and "{YourAgentName} Powered by Claude" are allowed; "Claude Code" and
  "Claude Code Agent" are not, nor is mimicking its visuals.
- Running Claude Code in a product: the binary must be unmodified, you may not pay for or resell
  usage, and each end user authenticates with their own key, subscription or cloud credential.

Personal tool versus product:

- A personal tool on your own machine is simplest and compliant when it spawns the unmodified,
  user installed `claude` binary (so the user's own login is used by Anthropic's own flow) or sets
  `ANTHROPIC_API_KEY`. Do not extract or store the OAuth token. The documentation also says plan
  limits assume ordinary, individual usage.
- A conflicting report (secondary,
  <https://venturebeat.com/ai/anthropic-reinstates-openclaw-and-third-party-agent-usage-on-claude-subscriptions-with-a-catch/>,
  2026-05-13) describes a separate monthly Agent SDK credit per paid plan for programmatic use,
  billed at API rates. The documentation read on 2026-12-03 still carries the stricter wording.
  Check your own account for the credit before relying on subscription auth in a shipped tool.
- A product for others should use an API key or a cloud provider per user, follow the Commercial
  Terms, not resell usage and use the correct branding.

Pitfalls (secondary, from community reports; verify against your SDK version):

- The SDK ships `cli.js` or a native binary under `node_modules`. In a packaged Electron app it ends
  up inside `app.asar`, where `spawn` fails. Fixes: unpack `@anthropic-ai/**` and pass
  `pathToClaudeCodeExecutable` with `app.asar` replaced by `app.asar.unpacked`, or default to a
  system `claude` on PATH. The official troubleshooting page covers reinstalling without skipping
  optional dependencies or pointing at a native install
  (<https://code.claude.com/docs/en/agent-sdk/troubleshooting>).
- A musl versus glibc binary package mismatch on Linux
  (<https://github.com/anthropics/claude-agent-sdk-typescript/issues/296>).
- Tauri has no Node runtime: run the SDK in a sidecar (a Node or Bun binary), or drive
  `claude -p --output-format json` as a subprocess, which the documentation sanctions for other
  languages.

## 7. Reference capture

Options:

- **Playwright screenshots** (full page, per breakpoint, element crops). `@noctcore/showcase-kit`
  already does headless capture for web, Electron over CDP and terminals.
- **Token extraction.** Dembrandt (MIT, Playwright based CLI, outputs W3C DTCG tokens for colours,
  typography, spacing, borders, shadows, motion and components, with a `--dark-mode` flag; it asks
  users to respect robots.txt, rate limits and copyright; <https://github.com/dembrandt/dembrandt>,
  secondary). `extract-design-system` writes tokens.json and tokens.css
  (<https://github.com/arvindrk/extract-design-system>, secondary). Hosted brand data APIs return
  logos, colours and fonts but do not state usage rights for the assets; ask the provider first
  (secondary).
- **A computed style walk in Playwright** (`getComputedStyle` over visible elements, cluster colours
  in OKLCH, tally font families and sizes, read custom properties from `:root`) is about 200 lines
  and avoids depending on any service.

Legal and practical notes (secondary, not legal advice): robots.txt is generally non-binding, but
ignoring it is poor evidence of good faith, and one paper argues it can be incorporated into
contract (<https://pdf.arxiv.org/pdf/2503.06035>). A terms of service breach is usually a civil or
contract risk, not a criminal one (<https://blog.apify.com/is-web-scraping-legal/>). hiQ v. LinkedIn
is a CFAA point about public data, not copyright or trademark. Facts (hex values, font names,
spacing numbers) are low risk; expressive copy, imagery and logos carry copyright and trademark
risk. So: keep captured assets as private reference only and never ship them, store the source URL
and capture date, rate limit, honour robots.txt, store tokens rather than pixels where possible, and
skip sites behind a login or a bot wall. No design specific legal source on screenshots of brand
visuals was found (unverified).

## 8. Build order and the hardest parts

Hardest technical parts, ranked:

1. Faithful Figma export with real components, auto layout and variable bindings: Plugin API sharp
   edges, the 48 KB result cap, fonts that must exist in the account, seat and plan gating, no REST
   fallback, verification by round trip screenshot.
2. Reliable element to source mapping and safe edits that survive hot reload, component reuse (one
   source element, many DOM instances) and React 19's debug info changes.
3. Agent loop quality: keeping direction, tokens and skills consistent across turns, bounded cost,
   and a verification loop (screenshot, lint, contrast) instead of single shot generation.
4. A multi device live preview: three iframes (or viewports) from one dev server and one inspector.
5. The standards engine for palette and type: easy compared with the rest, since culori, Leonardo
   and an OKLCH to AA correction loop solve most of it.
6. Auth and packaging of the Agent SDK in a desktop app (asar, binary, subscription versus API key
   policy): well understood, a few days.
7. Reference capture: easy technically, with soft legal edges.

Suggested first slice (tokens in, verified screen out, one export):

1. A shell with one chat panel on the Agent SDK (the user's own `claude`), with skills loaded as a
   local plugin from a small library.
2. One template (a landing page) built as a Vite React app the studio owns, with a stamping plugin
   for `data-src`.
3. A guided step that writes a `DESIGN.md` plus DTCG tokens: the palette from an OKLCH to WCAG AA
   generator (hard gate, APCA shown) and a font pair from Fontsource with automatic checks.
4. A three viewport live preview (desktop, tablet and mobile iframes) with click to select that sends
   selector, source location and a screenshot to the agent and applies an edit.
5. A verify loop (screenshots, a linter, a contrast report), then one export: a handoff bundle for a
   coding agent (`DESIGN.md`, tokens, screenshots, component list).

Second slice: Figma export of tokens as variables and one section as components. Third: reference
capture and token extraction. Fourth: the block canvas, a node and edge canvas library (evaluate its
licence and bundle cost first). This ordering tests the riskiest assumption, whether click to edit
plus a standards gate feels good, before the hardest export work.

`DESIGN.md` is an emerging cross tool format for describing a design system in prose plus tokens; it
is worth writing at the end of the direction stage and feeding to the agent on every later turn.
