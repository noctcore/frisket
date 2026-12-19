---
'@frisket/desktop': minor
---

New projects stamp every element with its source location while the dev server runs (`data-src` with the file, line and column, and `data-component` on each component's outer element), so a click in a proof can be traced back to the code. Production builds carry no stamps.
