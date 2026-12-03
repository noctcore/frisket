---
'@frisket/desktop': minor
---

Rebuilds first boot around every Claude CLI state: not installed, outdated, signed out, login not
confirmed and ready, each with one next step, the command to copy and a single primary action.
The signed-out state links to the Claude login doc. Links opened from the app now go only through
the guarded opener: the opener plugin no longer opens clicked links on its own.
