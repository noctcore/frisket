---
'@frisket/desktop': minor
---

The model picker in the composer now works in a running chat. A change applies from your next message; a turn that is already running keeps its model. The choice is kept for the project, so the next chat and the inspector's first command start with it, and the transcript says where a reply switched to another model. A provider that cannot switch keeps the picker fixed and says so beside it.
