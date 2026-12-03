---
'@frisket/desktop': patch
---

On Windows, the sidecar now runs inside a job object, so quitting Frisket or a hard kill also ends the agent CLI's tool shells and MCP servers.
