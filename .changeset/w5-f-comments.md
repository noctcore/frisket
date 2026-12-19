---
'@frisket/desktop': minor
---

Pins comments to elements of the proofs: Comment in the proofs toolbar turns a click into a small composer under the proof, the comment is kept in the project's `.frisket/comments.json` and shows as a numbered pin on every proof that has its element, survives a reload, a restart and a hot reload, and stays until it is resolved (a resolved comment stays in the file). A comment whose element is gone from every proof stays in the inspector's list, marked, with its text and last known line. Send to agent turns one or several comments into one request with each element's context, built like a command from the inspector.
