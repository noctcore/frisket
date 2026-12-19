---
'@frisket/desktop': minor
---

Runs each open project's dev server: the sidecar installs the app's dependencies with pnpm (or corepack when pnpm is missing), starts Vite on a free 127.0.0.1 port, streams its log, restarts it with backoff after a crash, reports a failure with the last log lines, and stops the whole process tree on stop, project removal and shutdown.
