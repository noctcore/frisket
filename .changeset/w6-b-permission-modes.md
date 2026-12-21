---
'@frisket/desktop': minor
---

The permission modes now do what Settings says: Ask before commands lets file edits inside the project run without asking (they still become proposals), and Trust this project also runs commands that plainly stay in the project folder. A new mode, Don't ask, runs every tool without asking, also outside the project folder; only a write into the project's .git or .frisket folder still asks. Turning it on shows a warning first. A menu beside the model in the agent composer changes the mode for the open chat, from its next tool call, and the chip shows Don't ask with a shield icon while it is on. Settings now holds the mode new chats start in.
