---
'@frisket/desktop': patch
---

Stopping a turn that does not respond within 10 seconds now force-stops the agent CLI and ends the turn with an `interrupt-timeout` error, so the session can take a new turn or close.
