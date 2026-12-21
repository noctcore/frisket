---
'@frisket/desktop': minor
---

The permission modes now do what Settings says. Ask before commands lets edits to the site's source (app/src, app/public and app/index.html) run without asking; they still become proposals. A stylesheet edit that would make the build load a code module still asks. Trust this project also runs reads, and a few commands that only read files in the project (ls, pwd, cat, head, tail, wc). Everything else asks in both modes: other files, config and tooling, commands that change files, git, installs and builds. A new mode, Don't ask, runs every tool without asking, also outside the project folder; only a file edit into the project's .git or .frisket folder still asks, and commands are not checked. Turning it on shows a warning first. A menu beside the model in the agent composer changes the mode for the open chat, from its next tool call, and the chip shows Don't ask with a shield icon while it is on. Settings now holds the mode new chats start in.
