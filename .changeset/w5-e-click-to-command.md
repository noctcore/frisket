---
'@frisket/desktop': minor
---

Ask for a change to the selected element from the inspector: the command field sends the request to the project's agent with the element's source file and line, its text, outer HTML, computed styles and a crop the page draws of it. Long parts are trimmed and say so, and a missing crop never holds the request back. The request shows in the chat with a chip naming the element, its file and line and a thumbnail, also after a reload.
