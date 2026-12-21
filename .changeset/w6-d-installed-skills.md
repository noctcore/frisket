---
'@frisket/desktop': minor
---

The agent now uses the skills you have installed for Claude (the skills folder in your Claude folder, or under `CLAUDE_CONFIG_DIR` when set), so a prompt that asks for one of your skills gets it instead of a failed step. Only skills are loaded: your global instructions, hooks, MCP servers, settings and plugins stay out of Frisket's sessions, and your folder is only read. A step that fails now shows the reason, as plain text under its row.
