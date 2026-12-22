---
'@frisket/desktop': minor
---

The agent panel is rebuilt from its own components. Replies render Markdown (headings, lists, quotes, tables, emphasis, inline code and links) built as elements, never as HTML, so a tag in a reply stays text. Code blocks sit in a captioned frame with a Copy button, and a tall block scrolls inside its frame. Only https links open, in the system browser and only on a click. Each step opens to show its input and what it gave back, the step header counts failed steps, streaming text ends in a caret, a quiet Working line shows while the agent has nothing new yet, and a Jump to latest button appears once you scroll up. The prompt box grows with what you type.
