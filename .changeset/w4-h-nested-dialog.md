---
'@frisket/desktop': patch
---

Fixes nested dialogs: Escape now closes only the inner dialog, and dialogs that open together stack in the right order so toasts land in the top one.
