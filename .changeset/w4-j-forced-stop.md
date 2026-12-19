---
'@frisket/desktop': patch
---

After a forced stop the agent CLI is now killed and waited for before the session goes back to idle, so a new turn can no longer run next to the old CLI, and closing the app leaves no agent CLI process behind.
