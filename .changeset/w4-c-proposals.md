---
'@frisket/desktop': minor
---

Captures every agent turn in a project as a proposal that waits for Apply, Discard or Compare. Apply makes one git commit with a readable message from the files the turn changed, as they are on disk after the turn (so it also commits any uncommitted edits you had in those same files). Discard puts the folder back exactly as it was before the turn, and Compare switches between the proposed and the pre-turn files. Frisket refuses to overwrite a file you changed after the turn; only a Discard you confirm with overwrite writes the pre-turn files over such edits. It never pulls a file your ignore rules hid into a proposal, runs no hook or other program from the project's git config, and waits with the next turn until the proposal is decided. A turn interrupted by a crash comes back as a proposal on the next open.
