---
'@frisket/desktop': minor
---

Click any element in a proof to select it: the same element is ringed in every proof with its size, the new inspector beside the proofs shows its source file and line, its size in each proof and its text, and Show in Code opens the file at that line. Escape clears the selection; it survives a hot reload while the element is still there. The overlay that makes this work runs on the project's dev server only, never in a production build, and talks only to Frisket: other sites cannot frame the dev server or read from it.
