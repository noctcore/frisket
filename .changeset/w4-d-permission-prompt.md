---
'@frisket/desktop': minor
---

Asks before the agent uses a tool: an inline card in the agent panel names the tool and the project folder, shows the full command or the old and new text of a file change, and counts down to the automatic deny. Focus starts on Deny, Enter never approves, and every answer and timeout stays in the conversation. In the "Ask before every change" mode no approval lasts past its call. "Allow for this chat" says exactly what it covers: one exact command, edits to project files (never inside .git or .frisket), or every call of one tool. Characters that do not show on screen appear as marked stand-ins, a cut preview says how much is hidden, and neither can be allowed for the chat.
