---
'@frisket/desktop': minor
---

Selecting elements in the proofs is now opt in. A Select toggle in the workspace toolbar (Alt+S) starts off in every launch: with it off the proofs are the plain site, so links, buttons, forms and scrolling work and there is no hover outline or ring. Turning it on brings back picking an element, and turning it off clears the selection. Comment turns Select on while it runs and leaves it as it was. The inspector says "Turn on Select to pick an element" when it is off.
Projects created before this keep their older selection script, which cannot be switched off: the proofs keep selecting for them and the inspector offers an Update that rewrites that one file.
