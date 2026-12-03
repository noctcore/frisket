# Security

Please report vulnerabilities privately.

## Supported versions

Frisket is pre-alpha. Only the latest commit on `main` and, once there are releases, the latest
release get fixes. Older versions are not patched.

| Version                       | Security fixes |
| ----------------------------- | -------------- |
| `main` and the latest release | Yes            |
| Anything older                | No             |

## Reporting

Use GitHub's private vulnerability reporting for this repository:
<https://github.com/noctcore/frisket/security/advisories/new>. It opens a draft advisory that only
the maintainer can see.

Maintainer note: private vulnerability reporting is a repository setting that the owner must enable (Settings, Code security). It was off when this file was written, so until it is on, the fallback below applies.

If that page says reporting is not enabled, open a regular issue whose entire body is "security
report, need a private channel", with no details, and the maintainer will reply with one.

Include the version or commit, your operating system, what an attacker needs and what they get.
There is no bounty. You get a reply, a fix with a changelog entry that credits you unless you ask
otherwise, and the details published once users have had the fix for a day.

## How a report is handled

1. **Acknowledged** within 3 working days, in the draft advisory.
2. **Triaged**: in scope or not, severity (CVSS), affected versions. You hear the outcome and the
   reasoning either way.
3. **Fixed in private**, in a temporary private fork attached to the advisory, with a test that fails
   before the fix.
4. **Released** with a changeset that describes the impact.
5. **Published** once users have had the fixed release for a day.

## What counts

Frisket runs on your machine, drives an agent that can edit files and run commands, and hosts a web
view. The trust boundaries that matter:

- **The agent's reach.** Anything that lets an agent read or write outside the project folder, or
  run a tool without the permission prompt the person is meant to see.
- **Your Claude login.** Any path that reads, stores, logs or forwards the credentials of the signed
  in `claude` CLI, or that lets an `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` reach the CLI
  without the documented opt-in.
- **The shell and sidecar boundary.** A message on the sidecar protocol, or a webview call, that
  runs code or reaches a command the capability file does not grant to the main window.
- **The preview.** A page in a preview frame, or a captured reference, that can reach the shell, the
  file system or the local network beyond the project's own dev server.
- **The dev bridge.** The development-only browser bridge answering an origin it should refuse.
- **Captured references.** A way to make the capture browser fetch a private address or a `file:`
  URL.
- **The build.** A release artefact that does not match the tagged source, or a way to make the
  release workflow publish something else.

## What does not count

- Anything that needs you to approve a permission prompt for a tool that does exactly what the
  prompt said.
- Advice about a Claude account, plan or the Claude CLI itself: report those to Anthropic.
- Findings in the development toolchain that never ship in the app.
- Denial of service against your own machine by your own project's code.
