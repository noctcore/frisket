---
'@frisket/desktop': minor
---

Captures every agent turn in a project as a proposal that waits for Apply (one git commit with a readable message), Discard (the folder goes back to exactly how it was before the turn) or Compare (switch between the proposed and the pre-turn files). A new turn waits until the proposal is decided, and a turn interrupted by a crash comes back as a proposal on the next open.
