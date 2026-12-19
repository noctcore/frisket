---
'@frisket/desktop': minor
---

The Design stage is now the workspace: the project's page runs live as desktop, tablet and mobile proofs (1440, 820 and 390 px wide for new projects) from one dev server, each scaled to fit and labelled with its device and zoom. Frames can be hidden, reordered and zoomed, and that layout is kept per project. Agent edits show in every frame through hot reload. While the server starts the canvas says what it is doing, and when it fails it shows one failure state with the log and Start again. Frames load only the project's own server on 127.0.0.1. A Code view shows the page's entry file read only.
