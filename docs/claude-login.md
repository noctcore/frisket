# Claude login and terms

This page explains how Frisket runs the `claude` CLI on your machine, what it stores and what it
passes through the environment, what `FRISKET_ALLOW_API_KEY` changes, and what Anthropic's
published documentation says about authentication and terms of service.

## What Frisket runs

Frisket runs locally and drives the unmodified `claude` CLI that you already have installed on your
machine.

- **Binary location.** The Bun sidecar looks for `claude` on `PATH` and in the standard install
  locations, or uses the explicit path set in `FRISKET_CLAUDE_PATH`. Frisket does not bundle,
  modify, or redistribute the `claude` binary.
- **Detection.** To check readiness on the first-boot screen and before starting a session, Frisket
  runs `claude --version` and `claude auth status --json` using the same filtered environment as
  sessions.
- **Sessions.** Turns run through the Claude Agent SDK with `pathToClaudeCodeExecutable` pointed at
  your installed `claude` binary. By default, `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are
  stripped from the subprocess environment (unless `FRISKET_ALLOW_API_KEY=1` is set), and
  `settingSources` is set to `[]` so global `~/.claude/` settings (including any user-configured
  `apiKeyHelper`) are not loaded into design sessions.

## What Frisket stores and forwards

- **No stored credentials.** Frisket never prompts for, collects, stores, or intermediates
  credentials. Sign-in happens directly through Anthropic's own flow when you run `claude`.
- **Environment forwarding.** When spawning `claude`, Frisket passes an allowlist of system,
  locale, proxy, TLS, `LC_*`, `XDG_*`, `ANTHROPIC_*`, and `CLAUDE_*` environment variables to your
  own `claude` CLI unchanged, dropping unrelated shell variables by default. Because the
  `CLAUDE_*` and `ANTHROPIC_*` prefixes are allowed, variables such as `CLAUDE_CODE_OAUTH_TOKEN`
  pass through from your environment to your own `claude` process unchanged. `ANTHROPIC_API_KEY`
  and `ANTHROPIC_AUTH_TOKEN` are stripped by default and forwarded only with the explicit opt-in
  below.
- **No account identifiers.** When parsing `claude auth status --json`, Frisket keeps only the login
  state (`logged-in`, `logged-out`, or `unknown`) and the reported auth method. Any account details
  returned by the CLI are discarded immediately inside detection and never cross the sidecar
  protocol or reach the UI.

## What `FRISKET_ALLOW_API_KEY` changes

By default, Frisket strips `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` from the environment
passed to `claude`. That prevents a key exported in your shell profile from silently overriding your
CLI login and billing an Anthropic API account.

Set `FRISKET_ALLOW_API_KEY=1` in the environment when launching Frisket if you want Frisket to
forward `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` to `claude` so sessions authenticate and bill
through your own Anthropic API key instead.

## What Anthropic's terms say

The points below summarize Anthropic's published documentation as retrieved on **2026-12-03** from:

- [Claude Code: Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)
  (retrieved 2026-12-03)
- [Claude Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)
  (retrieved 2026-12-03)

Anthropic's pages state:

- **Applicable terms.** Claude Code usage is subject to Anthropic's Commercial Terms of Service
  (Team, Enterprise, and Claude API users) or Consumer Terms of Service (Free, Pro, Max, and Ultra
  users), as well as the Anthropic Usage Policy. Use of the Claude Agent SDK is governed by
  Anthropic's Commercial Terms of Service, including when used to power products and services made
  available to customers and end users (except where a specific component is covered by a different
  license in its `LICENSE` file).
- **OAuth and subscription plans.** OAuth authentication is intended exclusively for purchasers of
  Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support
  ordinary use of Claude Code and other native Anthropic applications. Advertised usage limits for
  Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK.
- **Third-party products and the Agent SDK.** Developers building products or services that interact
  with Claude's capabilities, including those using the Agent SDK, should use API key authentication
  through Claude Console or a supported cloud provider. The Agent SDK overview states that, unless
  previously approved, Anthropic does not allow third-party developers to offer Claude.ai login or
  rate limits for their products, including agents built on the Claude Agent SDK. Separately, the
  Legal and compliance page states (with no approval exception) that third-party developers may not
  offer Claude.ai login in their own applications, route requests through Free, Pro, Max, or Ultra
  plan credentials on behalf of users, or collect, store, or intermediate Claude.ai credentials or
  session tokens; sign-in to a Claude account must complete through Anthropic's own flow.
- **Unmodified Claude Code binary.** The Legal and compliance page states that these authentication
  rules do not prevent an end user from signing in to the unmodified Claude Code binary with their
  own Claude subscription, including where a platform hosts Claude Code. Preinstalling or running
  Claude Code in products or services (such as hosted sandboxes or other agent infrastructure)
  requires agreeing to Anthropic's Commercial Terms of Service (unless mutually agreed otherwise),
  leaving the binary unmodified without removing, disabling, or restricting built-in authentication
  methods, and never paying for, reselling, or intermediating usage on end users' behalf.
- **Enforcement and branding.** Anthropic reserves the right to enforce these restrictions without
  prior notice and directs questions about permitted authentication methods for a specific use case
  to Anthropic sales. Third-party tools using the Agent SDK must keep their own branding and may not
  name a product or feature "Claude Code" or "Claude Code Agent" or mimic Claude Code visuals.

## What to check in your own account

- **Personal use versus offering a service.** Frisket is an MIT-licensed local desktop app that you
  run on your own machine against your own installed `claude` CLI (or your own API key via
  `FRISKET_ALLOW_API_KEY=1`). If you adapt or host Frisket as a product or service for other users,
  Anthropic's Commercial Terms of Service apply (both for Agent SDK usage and for preinstalling or
  running Claude Code in a product or service). Follow the applicable authentication rules above:
  use per-user API key or cloud provider authentication for third-party Agent SDK integrations, or
  meet all unmodified-binary and non-intermediation conditions where end users sign in to Claude
  Code directly with their own credentials.
- **Open question on plan credits.** Secondary reporting has described a separate monthly Agent SDK
  credit on paid Claude subscription plans billed at API rates for programmatic usage, but
  Anthropic's official Legal and compliance and Agent SDK overview pages retrieved on 2026-12-03 do
  not confirm or document such a credit and still carry the stricter wording summarized above. Treat
  subscription-backed Agent SDK billing and credit rules as an open question until Anthropic updates
  its official documentation.
- **Check before relying on subscription auth.** Review your own Claude account plan, billing
  settings, usage limits, and Anthropic's current legal and compliance page before relying on
  subscription authentication. If you want predictable pay-as-you-go API billing instead, configure
  `ANTHROPIC_API_KEY` and set `FRISKET_ALLOW_API_KEY=1`.

This document describes how Frisket behaves and summarizes Anthropic's documentation as of
2026-12-03. It is not legal advice.
