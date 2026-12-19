---
'@frisket/desktop': minor
---

Reviews every agent change before it lands: the Proposal panel beside the proofs shows the turn's diff (added, deleted, changed and renamed files, with line numbers, + and - signs and light syntax colour; big diffs start collapsed) and offers Apply, Compare and Discard. Apply commits the change (Cmd or Ctrl+Enter when you are not typing), Compare switches the proofs between the proposal and the files before the turn, and Discard puts the files back, asking first when you edited them after the turn. Each action leaves a line in the chat, and a waiting proposal shows in the chat and as Review in the rail. A new setting, "When a turn changes files", chooses between Propose first (the default) and Apply directly.
