---
'@frisket/desktop': patch
---

Hardens the component base: a caller's classes reliably override a component's own, selection and
focus stay visible in high contrast mode, toasts stay usable while a dialog is open and are read
one at a time, tooltips can be hovered and Escape on one no longer closes the dialog around it, and
closing a dialog whose trigger is gone puts focus somewhere sensible.
