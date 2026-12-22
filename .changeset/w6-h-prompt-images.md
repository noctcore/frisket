---
'@frisket/desktop': minor
---

Attach images to a prompt by pasting (Ctrl+V or Cmd+V), dropping a file on the box, or the paperclip, on Home and in the agent panel. PNG, JPEG, WebP and GIF (first frame) are read by their bytes, scaled down and sent as PNG; SVG and anything else is refused with a message. A message holds up to 3 images, shared with a selection crop. Pictures show as thumbnails with a remove button each, appear on the sent message in the conversation, and a Home prompt sends them with the project's first message. They are never written into the project folder or Frisket's own transcript (the agent's session log keeps what it was sent).
