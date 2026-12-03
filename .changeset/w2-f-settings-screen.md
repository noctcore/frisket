---
'@frisket/desktop': minor
---

Adds the settings screen: provider, model, permission mode, the API key opt-in, the Claude CLI
path with Test, and the theme, each saved as it changes; the theme applies without a restart.
A Claude CLI path override is checked before use, a bad one keeps the last working CLI and
reports a typed reason, and detection can test a candidate path without saving it.
