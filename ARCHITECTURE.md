# Architecture

Frisket is three processes and seven workspaces. The rules below are enforced by the gate, not just
written down; each section names the check that holds it.

## Layers

```mermaid
flowchart LR
  subgraph desktop["apps/desktop"]
    UI["React UI<br/>(src)"]
    Rust["Rust shell<br/>(src-tauri)"]
  end
  subgraph sidecar["apps/sidecar (Bun)"]
    Proto["protocol core"]
    Registry["ProviderRegistry"]
  end
  Contracts["packages/contracts<br/>zod schemas"]
  Providers["packages/providers<br/>AgentProvider, ClaudeProvider"]
  Core["packages/core<br/>domain types"]
  Tokens["packages/tokens<br/>CSS variables"]
  CLI["claude CLI<br/>(user's login)"]

  UI -- "invoke / events" --> Rust
  Rust -- "NDJSON on stdio" --> Proto
  Proto --> Registry --> Providers
  Providers -- "Agent SDK" --> CLI
  UI --> Contracts
  UI --> Core
  UI --> Tokens
  Proto --> Contracts
  Providers --> Contracts
  Contracts -. "codegen" .-> Rust
```

| Workspace            | May import                                                              | Never imports                                                                              |
| -------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `packages/core`      | nothing from the workspace                                              | any `@frisket/*`, Node builtins, UI libraries                                              |
| `packages/contracts` | `zod`                                                                   | any `@frisket/*`, Node builtins, UI libraries                                              |
| `packages/tokens`    | nothing                                                                 | any `@frisket/*`                                                                           |
| `packages/providers` | `contracts`, the Agent SDK (one file)                                   | `tokens`, React, Tauri, apps                                                               |
| `packages/templates` | `core`, Node builtins                                                   | `providers`, `contracts`, `tokens`, React, Tauri, Agent SDK, apps, package sources by path |
| `apps/sidecar`       | `contracts`, `core`, `providers`                                        | `tokens`, React, Tauri, package sources by path                                            |
| `apps/desktop/src`   | allowlist only (`DESKTOP_ALLOWED_IMPORTS` + intra-`src` relative paths) | anything outside the allowlist (fails closed)                                              |

The Agent SDK may only be imported by `packages/providers/src/claude/sdk.ts`; the rest of the Claude
provider uses its re-exports, so an SDK upgrade touches one file.

**Enforced by:** `noctcore-architecture/no-restricted-imports-layered` (the package and sidecar ban
sets in `eslint.config.js`), `frisket/desktop-import-allowlist` (a fail-closed allowlist for
`apps/desktop/src`: desktop `src` is `.ts`/`.tsx` only, so `.js`, `.mjs`, `.cjs`, `.jsx`, `.mts`,
and `.cts` files are rejected outright while still matched by the rule globs as belt and braces;
exact allowed packages come from `DESKTOP_ALLOWED_IMPORTS` in `eslint.config.js`, plus
`DESKTOP_TEST_ALLOWED_IMPORTS` for `*.test.*` and `test-setup.ts`, checking static imports,
re-exports, dynamic `import()` with non-static arguments rejected, `new URL(..., import.meta.url)`
(covering `new Worker`, `new SharedWorker`, and asset URLs, rejecting non-static paths),
`import.meta.glob` / `import.meta.globEager`, TS `import = require`, `..` traversal segments in
bare specifiers, relative escapes out of `apps/desktop/src`, imports of `*.test.*` or `test-setup`
from non-test files, `no-eval` / `no-new-func`, any reference, call, or declaration named `require`,
`module`, `exports`, `__dirname`, `__filename`, `process`, `createRequire`, `Buffer`, `global`,
`setImmediate`, or `clearImmediate`, and static/computed access, destructuring, or aliasing of
`globalThis`/`window`/`self` through TypeScript casts and non-null assertions),
`desktop-deps-allowlisted` in lint-meta (every dependency in `apps/desktop/package.json` under
`dependencies`, `optionalDependencies`, or `peerDependencies` must be listed in
`DESKTOP_ALLOWED_IMPORTS` on purpose), `noctcore-monorepo/no-deep-package-imports` and
`no-unexported-subpath-import` (packages are consumed through their `exports` only), and the
`workspace-deps-declared` lint-meta rule (every `@frisket/*` import is a declared `workspace:*`
dependency). One named exception crosses the
`packages/templates` boundary: its tests import the landing template's `frisket/plugins.ts`
through the `#landing-plugins` vitest alias (`packages/templates/vitest.config.ts`); nothing else
crosses. Apps are leaves: neither app imports the other, by name or by relative path, and the
`apps-not-importable` rule fails if an app declares an entry point or anything depends on one. The
`boundary-probe` rule lints a list of forbidden imports and patterns through the real ESLint config
and fails the gate if any of them passes, so a config edit cannot drop a boundary silently.

Known gaps not covered by `frisket/desktop-import-allowlist`: CSS `@import`.

## Process model

1. **Desktop shell (Rust).** Owns the window and the sidecar. The `Supervisor` launches the sidecar,
   writes requests to its stdin, reads NDJSON from its stdout, correlates responses to requests by
   id, forwards events to the UI as Tauri events (`sidecar://event`, `sidecar://status`), and
   restarts the sidecar with backoff when it exits (three consecutive restarts, then it reports
   `failed`). It holds no provider logic. A request made while the sidecar is starting waits for the
   `sidecar.ready` handshake; a sidecar that reports another protocol version is refused, and so
   is any envelope whose `v` differs. On exit the shell closes the sidecar's stdin, waits up to
   five seconds for it to close its sessions and exit, then kills it.
2. **Sidecar (Bun).** Hosts the `ProviderRegistry` and open sessions. stdin carries requests, stdout
   carries responses, errors and events, stderr carries logs only. In a packaged app it is the
   `bun build --compile` binary that Tauri ships as an `externalBin`
   (`binaries/frisket-sidecar-<target-triple>`); in development the shell runs `bun run` on the
   TypeScript entry. That fallback is compiled into debug builds only: a release build has no
   source launcher, reports a missing sidecar as `failed`, and `build.rs` refuses a release
   build whose Tauri config does not bundle the sidecar (`pnpm --filter @frisket/desktop
build:app` uses the release config).
3. **The agent CLI.** `ClaudeProvider` drives the user's installed, signed-in `claude` executable
   through the Agent SDK (`pathToClaudeCodeExecutable`). Frisket never ships the CLI inside an
   archive and never handles credentials; detection reads only the login state and its method, never
   the account.

The UI can also run in a plain browser (`pnpm dev:web`): a dev-only Vite plugin spawns the sidecar
and relays requests over one local endpoint, answering only requests whose Origin is the dev page.
It is excluded from builds (`apply: 'serve'`).

**Shutdown.** Closing a session aborts its turn, which ends the agent CLI process that turn
started. The providers package also keeps every CLI child it starts in a registry with a
synchronous `exit` hook that kills them, so a CLI that traps SIGTERM cannot outlive the sidecar
when it leaves through `process.exit` inside the SDK's grace window. The sidecar closes every session when its stdin closes or it receives SIGINT, SIGTERM or
SIGHUP, and exits within four seconds even if a provider hangs (`interrupt` and `close` are
bounded too). Killing a Windows process does not kill its children, so on Windows the launcher
puts each sidecar into its own job object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) right after spawn.
The supervisor holds the handle until the sidecar has been reaped, and the OS closes it if the app
dies, so the CLI's tool shells and MCP servers go down with the sidecar even on a hard kill. macOS
and Linux have no job object and rely on the sidecar closing its sessions. If creating the job or
assigning the sidecar to it fails, the sidecar runs without the job and a warning is logged. There
is also a gap of a few microseconds between spawn and assign, in which a grandchild would escape.

## Message flow

```mermaid
sequenceDiagram
  participant UI as React UI
  participant Rust as Rust Supervisor
  participant SC as Sidecar
  participant P as ClaudeProvider
  Rust->>SC: spawn
  SC-->>Rust: event sidecar.ready {protocolVersion}
  UI->>Rust: invoke sidecar_request("providers.detect", {})
  Rust->>SC: {"v":1,"kind":"request","id":"r1","method":"providers.detect","params":{}}
  SC->>P: detect()
  P-->>SC: ProviderDetection
  SC-->>Rust: {"v":1,"kind":"response","id":"r1","result":{...}}
  Rust-->>UI: result (validated again with zod in the UI)
  UI->>Rust: session.send
  SC-->>Rust: event session.event {started, text..., tool-use, usage, done}
  Rust-->>UI: emit sidecar://event
```

Every message is one JSON object on one line with `v` (the protocol version) and `kind`
(`request`, `response`, `error`, `event`). Errors carry a typed code (`parse-error`,
`invalid-request`, `unknown-method`, `invalid-params`, `provider-error`, `internal-error`) and, for
provider errors, the provider's own code. A line that is not JSON gets an error with `id: null`;
neither side ever crashes on a bad line, and both cap line length.

## Contracts and codegen

`packages/contracts` is the single source of truth for the wire. `METHODS` maps every method to its
params and result schema; adding a method is one entry there plus a handler in the sidecar (the
handler map is a mapped type, so a missing handler does not compile).

`pnpm codegen` turns the schemas listed in `RUST_EXPORTS` into
`apps/desktop/src-tauri/src/contracts/generated.rs` (zod to JSON Schema to serde types:
discriminated unions become internally tagged enums, optional fields become skipped `Option`s) and
writes `WIRE_SAMPLES` to a fixture. The TypeScript tests parse every sample with zod; the Rust tests
deserialize and re-serialize every sample through the generated types and require identical JSON.

**Enforced by:** the `codegen` gate step (`pnpm codegen:check` fails when a generated file is stale)
and the round-trip tests on both sides.

## Projects

A project is a folder the person owns. Everything needed to reopen it lives inside it, so a
project can be moved, copied or synced, and the recent list can be rebuilt from disk.

```text
<project>/
  project.json        the manifest
  app/                the generated Vite project the proofs render
  .frisket/           Frisket's own data, kept out of the generated app
    references/       captured references
    tokens/           palette and type tokens
    transcripts/      agent transcripts
    proposals/        pending proposals (patch plus metadata)
```

`PROJECT_LAYOUT` in `@frisket/core` holds these paths as segments; the sidecar joins them with the
platform separator. The fixture project the tests read is `apps/sidecar/src/fixtures/projects/`.

**The manifest.** `project.json` holds `version`, `id`, `name`, `createdAt`, `updatedAt` (ISO 8601,
UTC), `stage`, `providerId`, `sessionId` (null before the first turn), `templateId` and `devices`
(the proof viewports, desktop, tablet and mobile by default). The split is deliberate:

- `@frisket/contracts` owns the shape: `ProjectManifestSchema` and `parseProjectManifest`, which
  checks the version before the shape and returns a typed `ManifestError` (`missing-version`,
  `invalid-version`, `newer-version`, `invalid-manifest`, `not-an-object`). A file from a newer
  build is reported as `newer-version` and must not be overwritten.
- `@frisket/core` owns the rules, as pure functions over the `ProjectManifest` type:
  `createProjectManifest`, `advanceStage`, `returnToStage`, `renameProject`, `setProjectSession`
  and `validateManifest` (what a schema cannot say: a blank name, an update before the creation,
  two devices with one id). The caller passes the clock.
- The sidecar reads and writes the files and is the one place both meet
  (`apps/sidecar/src/projects/manifest.ts`), so a test there holds the core type, stage list and
  version equal to the contract's.

Every shape change, including a new optional field, bumps `PROJECT_MANIFEST_VERSION`; reading an
older version is where a migration will go. The schema is strict (`z.strictObject`): since every
shape change bumps the version, an unknown key at a known version is a hand edit or a bug, and
reporting it as `invalid-manifest` (naming the key) beats a plain object silently dropping it on
the next write. The shell does not read the manifest, so it has no Rust export.

Ids that end up in file or folder names (the project id, the session id that keys transcripts,
the template id) are limited to letters, digits, `-` and `_` with a length cap, so none can carry
a path. Core holds the same rules as patterns and every manifest a core function returns goes
through `validateManifest`, so a core ok always meets the contract: timestamps must print back as
the same date and time (no February 30 or hour 24), devices and the manifest carry exactly their
known keys, and names and labels refuse controls, bidirectional marks and overrides, zero width
characters, the byte order mark and lone surrogates. A sidecar test generates thousands of near
miss manifests from a fixed seed and fails if core accepts one the schema refuses.

`readProjectManifest` never throws, because the recent list is rebuilt by scanning folders: a
missing file or folder is `missing`, any other read failure (a folder named `project.json`, no
permission, a lock) is `unreadable` with its errno, a file over 1 MB is `too-large` (read with
a bounded buffer, never in full), and a leading byte order mark (Windows PowerShell 5 writes one)
is stripped before parsing.

**Stages** move one step at a time. `advanceStage(manifest, from, now)` is the only way forward and
fails with `stage-mismatch` when the project is no longer at `from` (a double click cannot skip a
stage); going back is a separate call, `returnToStage`, that refuses the current or a later stage.

**The project methods.** The sidecar hosts `projects.create`, `projects.list`, `projects.open`,
`projects.rename` and `projects.remove` (`apps/sidecar/src/projects/projects-host.ts`). A failure
the UI can explain is a `project-error` on the wire with a typed `projectCode` (`unknown-project`,
`folder-missing`, `not-empty`, `git-missing` and so on) and a message without paths; the shell
relays the code to the webview with the message. Calls run one at a time, so two windows cannot
interleave index writes.

- **Create** makes a folder named after the project (lowercase ASCII, safe on every OS, `-2`,
  `-3` when taken) inside the configured projects folder, runs `git init` in it, writes the
  template into `app/`, creates the `.frisket/` folders and writes `project.json` last, so a folder
  without a manifest is never listed. Any failure removes only what create made: a folder it
  created is removed whole, and a picked folder that already existed (and was empty) is emptied of
  the entries create added and kept. The template step is a `TemplateWriter` (`find` a template by
  id, then `write` it, which returns a result instead of throwing), the shape of the templates
  package's `findTemplate` and `writeTemplate`, which the sidecar passes in. An unknown template
  id is `invalid-input`. A failed write (`folder-changed`, `source-missing` and the rest) is a
  `template-failed` error whose message names only the writer's code; the writer's own message
  names paths, so it goes to the log only.
  A writer can also say a template is not `ready` (its files are missing); create asks before it
  claims a folder and fails with `templates-missing`, logging the folder it looked for.
- **git** runs without a shell, in the new folder as its working directory (the path is never part
  of a command line), with an environment reduced to what git needs (no provider keys, no
  `GIT_DIR` or other `GIT_*` overrides), `GIT_TERMINAL_PROMPT=0` and a 15 second timeout. A test
  watches the options handed to `child_process.execFile` and fails if `shell` is not off. A
  missing git is `git-missing`; create fails rather than leaving a project without history.
- **Remove forgets.** It drops the project from the recent list and records its id as forgotten so
  a scan does not bring it back, and deletes the project's stored transcripts
  (`.frisket/transcripts/`, see below), so removing a project leaves no conversation behind. The
  rest of the folder is never touched. A transcript that cannot be deleted is logged and does not
  keep the project listed. Moving a folder to the trash is a
  destructive act the person can do in their file manager, and forgetting is safe to undo by
  opening the folder again later.
- **Rename** changes the manifest's name and the index, never the folder.

**Transcripts and resume.** A project reopens with its conversation. A `session.start` that names
a `projectId` is a project session; its `cwd` must be that project's folder (compared by folder
identity), or the call fails with `invalid-input`. The sidecar then:

- appends every session event of the session, and every prompt the person sent (events carry only
  the agent's side), as one JSON line each to `.frisket/transcripts/<provider session id>.ndjson`
  (`apps/sidecar/src/transcripts/`). Lines wait in memory until the provider reports its session
  id, which names the file; a turn that ends before that is written under Frisket's own session id.
  Nothing is uploaded: the files never leave the project folder, and removing the project deletes
  them.
- keeps the file bounded: at 2 MiB the file rotates to `<id>.1.ndjson`, `.2` and `.3` (older ones
  shift up and the oldest is deleted), so one session keeps at most about 8 MiB. Strings longer
  than 32 KiB in a line are cut before it is written, and a line that still does not fit the file
  is dropped and logged. A read loads the newest files first up to 8 MiB in all and stops at the
  first file that does not fit, so history never has a hole in the middle. A line that is not
  valid JSON or does not match `TranscriptLineSchema` is skipped and counted (`skippedLines`),
  never fatal. A failed write is logged and dropped: a lost line never stops the conversation.
- keeps transcripts out of git: every write ensures `.frisket/transcripts/.gitignore` holds
  exactly `*` (it creates it, rewrites an empty or different regular file, and refuses a link,
  which git would ignore), so `git add .` never commits prompts, files the agent wrote or what
  its tools read, even in a project whose own `.gitignore` says nothing about it.
- does not follow links: a link or junction in place of `.frisket`, `transcripts` or a transcript
  file is refused on write and skipped on read, so writes and the delete on removal cannot leave
  the project. On POSIX the open itself refuses a symlink (`O_NOFOLLOW`); Windows has no such
  flag, so there a short race remains between the `lstat` check and the open. On every OS the
  open handle is checked (`fstat`): a file with more than one hard link is refused.
- stops writing when the project is removed: `projects.remove` detaches the project's open
  sessions first and refuses a session that starts while the removal runs, and the store writes
  nothing for a root while its removal runs. Removal deletes
  transcripts only for a folder whose manifest was read and carries the removed id (never a
  missing or network folder, never a folder that now holds another project).
- saves the provider's own session id in the manifest's `sessionId` as soon as the provider
  reports it. The next project session passes it to the provider as `resumeSessionId` (unless the
  manifest names another provider, or `fresh` was set by the New chat button, which also writes a
  "new chat" line into the transcript). Resume is `resumed: true` in the start result. When the
  provider cannot find the saved conversation (the Claude CLI no longer has it), the first turn
  starts a new one and says so in the chat with a text event ("The earlier conversation could not
  be continued, so this is a new one."), which is stored like any other. Only the CLI's "No
  conversation found" answer counts: a logged-out CLI, a crash or a missing binary on a resumed
  session fail the turn, keep the saved id and show no notice. A resumed session reports the id
  it got only after the turn succeeded, so a failed turn never replaces the saved one.
- serves the stored conversation through `transcripts.read` (`{ projectId }` to `{ lines,
skippedLines }`, oldest first). The chat panel reads it once when a project opens and folds the
  lines with the same reducer as live events, so stored turns look like live ones; sessions the
  UI already holds live are left out, so coming back to a running chat never doubles it. New chat
  hides the stored turns and the next session starts a new conversation; the session store keeps
  that choice per folder, so leaving the screen before the first prompt does not undo it. After a
  sidecar restart the new session tries to continue the saved conversation (the start result says
  `resumed` when a resume was attempted); the chat divider then says only "Started again", since
  a miss is announced by the notice below it, and a start without a saved session says "Started
  again, without the earlier messages".

**The recents index** is `projects.json` in the app config dir: the known projects (id, root path,
last name seen, last opened time) and the forgotten ids. It is a cache, not the source of truth.
Every call checks it against the disk: each entry's manifest is read, a project folder directly
inside the projects folder that the index does not know is added (unless forgotten), an entry
whose folder vanished follows its id when the scan finds it at a new path in the projects folder,
and names changed by hand are refreshed. A missing, unreadable, oversized or malformed index is
rebuilt from that scan. A project that cannot be opened is listed as `unavailable` with a reason
(`folder-missing`, `manifest-missing`, `manifest-unreadable`, `manifest-invalid`, `newer-version`,
`id-mismatch`) instead of failing the list; opening it fails with `folder-missing` or
`manifest-unusable`. The scan skips links and hidden folders and reads at most 500 folders. A save
keeps the 500 most recently opened projects and the last 1000 forgotten ids and refuses to write a
file over the read cap, so the index never grows into one the next load would throw away (which
would rebuild it and lose the forgotten ids).

**Where a project may be created.** The webview never sends a path for the default location: the
folder is always a new direct child of the projects folder. A `picked` location carries a grant
id (see "Grants" below), never a path; the sidecar looks up the path the person picked, resolves `..` and links (the real path of the nearest existing
part) before checking it. It refuses a filesystem root (`/`, `C:\`), the home folder, the projects
folder or a folder that contains it, anything inside the projects folder other than a direct
child, and anything at or inside a project, so a project is never nested in another project's
`app/` or `.frisket/`. "A project" means two things here: the projects the sidecar knows (the
recents index plus the scan of the projects folder), and any folder on the way from the target up
to the filesystem root that holds a project (a `.frisket` folder, or a `project.json` this build
reads or a newer build wrote). The walk catches the projects the index does not know: removed
ones, ones past the index cap, an index that was deleted, a project folder copied in. A stray
`.frisket` folder in an ancestor is enough to refuse, on purpose; a `project.json` that cannot be
read, with no `.frisket` next to it, is not treated as a project. An existing folder must be
empty. `settings.update` refuses a projects folder that is a filesystem root, the home folder, at
or inside a known project, or under any folder that holds a project, and a default create checks
the configured folder again (a hand edited settings file).

**Folders are compared by identity.** A path string is a poor name for a folder: a link, another
case or Unicode normalization on macOS, an 8.3 short name or a `subst` drive on Windows all reach
the same folder under a different spelling, and how far `realpath` canonicalizes differs by
runtime (Node's JavaScript `fs.realpath` keeps the spelling it was given; the native one and
Bun's do not). So the checks against home, the filesystem root, the projects folder and its
parents, and the known project roots compare identities: device and inode from
`stat(path, { bigint: true })` (volume serial and file index on Windows). An existing target is
compared itself (the root check also compares it with the identity of the last folder on its
chain, so a link to `/` is the root); a missing target is compared through its nearest existing ancestor and the
folders above it. A missing target cannot be home, a root or the projects folder, because those
exist and the file system would have found them under that spelling. The string comparisons
(case-insensitive on Windows and macOS) stay as a fast path and cover known projects whose
folder is gone. A test runs these guards under Bun as well as under Node. A picked location that is a link to a missing folder is refused (`not-empty`, errno only),
never written through.

**Network paths.** On Windows the sidecar refuses UNC and device paths (`\\server\share`,
`\\?\...`, `\??\...`) as a picked location and as the projects folder, before any disk access: resolving or
reading one makes Windows connect to that server over SMB and offer the user's credentials (an
NTLM hash) to whoever runs it. A recents entry on such a path is listed as unavailable without
being touched. On macOS and Linux a Windows drive or UNC path is refused too, since it would
otherwise resolve as a relative name inside the sidecar's working directory. Links are resolved
with the native `fs.promises.realpath`, and a real path that comes out as a network path is refused
like a typed one. That includes mapped network drives on Windows: the native realpath turns `Z:\`
into its UNC path, so a picked folder or projects folder on a mapped drive is refused. v0.1 does
not support projects on network or mapped network drives. A share mounted into the file system on
macOS or Linux (under `/Volumes` or `/mnt`) looks like any local folder to the sidecar and is not
detected. The root of a mounted volume (such as `/Volumes/Backup`) is accepted as the projects folder in
v0.1; only the filesystem root itself is refused.

**Grants.** The webview never names a folder or a program for the sidecar to use. It calls a
shell command (`pick_project_location`, `pick_projects_folder` or `pick_claude_cli`,
`apps/desktop/src-tauri/src/grants.rs`) that opens the native dialog; on a pick the shell sends the
path to the sidecar's shell-only `grants.issue { kind, path }` and hands the webview the grant id
and the path to show. `projects.create` takes `{ kind: 'picked', grantId }`, `settings.update` takes
`projectsFolder: { grantId }` and `claudePath: { grantId }` (or `null` to clear; a raw path is
invalid params), and `providers.detect` takes `candidateGrantId`. The grant store
(`apps/sidecar/src/grants/grant-store.ts`) keeps grants in memory only: a random UUID, bound to one
kind (`project-location`, `projects-folder`, `claude-cli`), valid for five minutes, and burned
when offered for another kind. A grant takes effect at most once:

- `projects.create` uses its grant up when the create starts, so a create that then fails (the
  folder is not empty, git is missing) has used it and the person picks again.
- `settings.update` first checks every grant in the patch without using any, so a bad grant or a
  refused projects folder leaves them all usable; it uses them up just before it saves, so two
  concurrent saves can never both apply one grant. A save that fails after that point (the
  settings file is blocked) has used them too.
- `providers.detect` only looks at its grant and never uses it up: within the five minutes it can
  run the picked file any number of times (detection runs it with fixed arguments), which is how
  the settings screen tests a pick before saving it.

A refused grant is the `grant-invalid` wire code. `sidecar_request` refuses the
shell-only methods (`shell-only`, before the sidecar is asked), the dev bridge refuses them too,
and the webview gets no `dialog:` or `fs:` permission, so it can open dialogs only through the pick
commands. The checks above still run on the granted path.

**Paths saved before grants.** The stored format did not change: `settings.json` keeps
`projectsFolder` and `claudePath` as paths, and only the update patch takes grants. A path an
earlier build saved is read and used as before (the CLI path still goes through `checkExecutable`
on every use, the projects folder through the location checks on every create), so an upgrade
breaks nobody's setup. It can be replaced only through a new pick, or cleared with `null`; no
raw path is ever written again. The webview could still have set that old value before the
upgrade, and choosing again in Settings replaces it.

Residual risk, stated plainly: a grant proves that a person picked the path in a native dialog the
shell opened, not that they meant it for this use. Script running in a compromised webview can
call the pick commands, which open a visible native dialog; if the person picks something there,
the script gets the grant and can use it once, within five minutes, for the kind it was opened for
(a project in the picked folder, the picked projects folder, or the picked executable as the
Claude CLI). It cannot name a path without that pick, reuse a grant, turn a folder grant into an
executable, or mint a grant over the relay. The webview also learns the picked path, to show it.
Grants are held only by the running sidecar, so a sidecar restart drops them and the person picks
again.

## Proposals

Every agent edit is a proposal before it is part of the project (propose, then apply). The
sidecar owns this in `apps/sidecar/src/proposals/`; the agent itself still writes straight into
the project folder.

**One turn, one proposal.** When `session.start` gets a working directory that is a known
project's folder (compared by folder identity, as everywhere else), every `session.send` in that
session first snapshots the folder, then runs the turn, then snapshots it again. A turn that
changed nothing leaves nothing behind; any other turn ends as a pending proposal: the changed
files and a unified diff (git's binary format for binary files). Sessions outside a project run
turns as before. A folder on a file system with no inodes cannot be matched by identity, so
`session.start` falls back to the native realpath there and refuses the session
(`unsafe-location`) when that path is a project folder or inside one, rather than run turns there
without proposals; a session anywhere else runs as before.
The session is linked to its project before it is registered, and closed if that fails.

**Snapshots, not HEAD.** The folder may already hold uncommitted work, so the pre-turn state is
captured as it is on disk: every tracked file and every untracked file git does not ignore is
hashed with `git hash-object --no-filters` (exact bytes, no line ending or filter conversion)
into a tree built in a private index file, never in the person's own index. Names `--stdin-paths`
would misread (a leading `"`, a line break) are hashed one by one. Nothing under a folder that is
a link is read: the link itself is the entry, as git does it. `.frisket/` is never captured.
Both trees are held by refs under `refs/frisket/proposals/<id>/`, so `git gc` keeps them while
the proposal waits. On disk the proposal lives in `.frisket/proposals/<id>/`: `proposal.json`
(prompt, state, both tree ids, HEAD at the start, the file list) and `changes.patch`, streamed
to disk and cut at 8 MiB (the wire carries at most 512 KiB; `patchTruncated` says so). The
repository's local `info/exclude` keeps that folder out of the person's `git status`; when the
git folder is shared and outside the project (a linked worktree), it is left alone. `.frisket`
and `.frisket/proposals` must be real folders inside the project: a link there refuses every
proposal operation. Every git call goes through the sidecar's git plumbing: no shell, the
filtered environment, a timeout (longer, still bounded, for hashing a whole folder) and an
output cap.

**No program from a repository's config runs.** Every git call passes
`-c core.fsmonitor=false -c core.hooksPath=<a path below the sidecar's own executable, which
cannot exist>`, so no file system monitor and no hook (reference-transaction, post-index-change,
pre-commit) runs, from `.git/hooks` or from a configured hooks folder. No call reads files through
filters or textconv: hashing uses `--no-filters`, diffs use `--no-textconv --no-ext-diff`, nothing
checks files out, refreshes the index or runs `diff-files`. Writing the person's index after
Apply makes git recheck entries it cannot trust by timestamp, through the attributes' filters, so
that one call blanks every filter driver the project's local or worktree config defines
(`-c filter.<name>.clean= -c filter.<name>.smudge= -c filter.<name>.process=
-c filter.<name>.required=false`; an included file counts as the scope of the file that includes
it), which works on every git version, and on git 2.40 or later also reads attributes from the
empty tree (`GIT_ATTR_SOURCE`). Apply refuses with a clear error when the project's own config
names a signing program (`gpg.program`, `gpg.openpgp.program`, `gpg.x509.program`,
`gpg.ssh.program`, `gpg.ssh.defaultKeyCommand`). Signing and filter drivers in the person's
global or system config (git-lfs, for example) are their own and still apply.

**Git versions.** `GIT_ATTR_SOURCE` needs git 2.40 and older git ignores it (Apple's git on a Mac
without Homebrew is 2.39, Ubuntu 22.04 ships 2.34); blanking the project's filter drivers covers
those. The version is read once per sidecar (`git --version`); one Frisket cannot read counts as
old.
Everything else the proposals use works on git 2.34: `config --show-scope` (2.26),
`core.hooksPath` (2.9), `hash-object --no-filters`, `check-ignore --no-index`, `cat-file
--batch`, `diff-tree --no-textconv --no-ext-diff` and the rest are older still. Before 2.36
`core.fsmonitor` names a hook program, so `core.fsmonitor=false` runs the system `false`, which
fails, and git falls back to a full scan: nothing from the project runs.

**Bounded requests.** Each request that can snapshot, capture or restore a project folder
(`session.send`, `projects.open` with its recovery, every `proposals.*` method) runs under one
240 s deadline that all its git steps share; the desktop relay waits 300 s for exactly those
methods (30 s for the rest), so the sidecar always answers first. The capture after a turn runs
under a deadline of its own.

**The record is checked.** `proposal.json` sits where the agent can write, so its tree ids must
match the refs Frisket wrote (`refs/frisket/proposals/<id>/base` and `proposed`) before anything is
restored or committed from it; a mismatch is `proposal-conflict`. Before finishing an Apply that
was cut short, the commit HEAD points at must have the recorded HEAD as its only parent and that
HEAD's tree plus the turn's changes as its tree. The local exclude file is appended only when
`.git`, `.git/info` and the file itself are not links (with `O_NOFOLLOW` where the platform has
it) and the file has no other hard link, read and written through one handle.

**Ignore rules are the pre-turn ones.** A turn can edit `.gitignore`. The after-turn snapshot
keeps every pre-turn path that is still on disk (so ignoring a folder cannot make its files look
deleted), and judges every new path by the pre-turn rules, rebuilt from the pre-turn tree's
`.gitignore` files and the pre-turn local exclude file in a scratch repository inside the
proposal's folder. A file the pre-turn rules ignore (`.env`, `node_modules/`) therefore never
enters a patch, the wire or a commit, even when the turn un-ignores it, and a restore never
removes one. A proposal that changes `.gitignore` or the local exclude file carries
`changesIgnoreRules`, so the UI can point it out.

**Apply, Discard, Compare.** `proposals.apply` makes exactly one commit on top of HEAD (or the
first commit of an empty repository) holding the changed paths as they were on disk after the
turn. Said plainly: when the person had uncommitted edits in a file before the turn and the turn
changed that file too, the commit holds both; uncommitted work in files the turn did not touch
stays uncommitted. Apply is refused with `proposal-conflict` (naming the files) when a commit
after the turn changed one of those paths, or when the index has staged changes on them. The
subject is `Apply proposal: <first line of the prompt>`, the body quotes the prompt and lists
the files; it uses the person's git identity, falling back to `Frisket <frisket@localhost>` for
any part they have not set. The commit is made with `git commit-tree`, so the person's
`pre-commit` and `commit-msg` hooks do not run: a proposal is reviewed in Frisket, and a hook
that edits files or waits for input would break the one-commit promise. `commit-tree` honours
`commit.gpgSign`, so a signing prompt can wait; the commit step gets two minutes and then fails
with an error that names signing. Apply records the new commit before it moves HEAD, so an
Apply cut short (a crash between moving HEAD and cleaning up) finishes on the next try instead
of committing twice. `proposals.discard` writes the pre-turn bytes and modes back for every
changed path, removes files the turn created and only the folders the turn created, so the tree
is byte for byte what it was before the turn. `proposals.compare` switches the working tree
between the proposed and the pre-turn state; asking for the state already shown does nothing.

**Never overwrite later edits.** Before Discard, Compare or Apply rewrites anything, the current
bytes of each changed path are hashed (without writing objects) and compared with the side the
proposal shows; if the person changed a file after the turn, the call fails with
`proposal-conflict` and names the files (the first 20, then "and N more"), and nothing is
touched. A failed proposal has no after-turn tree to compare with, so its Discard instead refuses
when a changed file was modified (mtime or ctime) after the turn ended, the moment its capture
started. File times can be coarse (1 s on HFS+, 2 s on FAT32), so a file counts as modified after
a time when its mtime or ctime is later than that time minus 2 s; an agent write in the last 2 s
of the turn is flagged too, and overwrite covers it. `proposals.discard` with `overwrite: true`
skips that check, for a pending, recovered or failed proposal, and writes the pre-turn side over those edits: it is the only way Frisket ever
overwrites edits made after a turn. Failed and recovered proposals compare file times with the wall clock, so a clock set back by more than the 2 s slack between the turn and a later edit can hide that edit; pending proposals still have the byte check. Apply never needs it: it commits the captured bytes and
leaves later edits uncommitted on disk. While Compare or Discard
rewrites files the proposal's view is `switching`; a call cut short leaves it there, and the next
Compare or Discard accepts either side per file and finishes the switch. Every write and delete
checks, right before it runs, that every folder above the path is a real folder inside the
project, and a new file is opened with `wx`, so a link put in its place is never written
through. A link Windows will not let Frisket create (no Developer Mode) is written as a plain
file holding its target, as git does with `core.symlinks` off, and the index's link mode is kept
for such files.

**A pending proposal refuses the next turn.** While a proposal waits, or another turn runs in the
same project, `session.send` fails with `project-error` / `proposal-pending`; the person applies
or discards first. Queueing was the alternative: it would stack turns on an unreviewed state, so
the next diff would mix two turns and Discard could no longer return to a state the person saw.
Refusing keeps one reviewable change at a time, which is what v0.1 needs; a queue can come later
without a contract change.

**Changes made while a turn runs are part of the turn.** Frisket cannot tell the agent's writes
from the person's while the turn runs, so both end up in the proposal.

**A stop mid turn keeps the change.** `proposal.json` with state `running` is the in-flight
marker, written with the pre-turn tree before the turn starts. While the turn runs, the agent's
activity is written into it (`lastActivityAt`, at most every 2 s and at the turn's end). On quit
the sidecar waits up to 3 s (inside the shell's 5 s grace) for captures still running. If the
sidecar stops mid turn or mid capture anyway, `projects.open` (and every proposals method) finds
the marker and captures the folder as a pending proposal marked `recovered` (turns still running
in this process are left alone). That capture happens later, so it may hold edits the person made
after the stop. The turn is therefore taken to have ended at its last recorded activity: until
Compare has rewritten the files, Discard of a recovered proposal refuses (`proposal-conflict`,
naming the files) when a changed file was modified after that time, unless `overwrite` is set,
and Apply commits the files as they are, later edits included. A capture that fails (a git error,
a timeout, a file it cannot read) leaves a `failed` proposal instead of a stuck marker: it blocks
the next turn, shows in the list, and Discard works out the changes again without needing every
file to hash. A file that cannot be read counts as changed: Discard rewrites it from the pre-turn
tree, or removes it when the turn created it. Every hashing error names the unreadable file, so
the person can fix its permissions.

**A record that cannot be trusted is never dropped silently.** A proposal folder with no
`proposal.json` is removed: its turn never started. A `proposal.json` that cannot be read or
parsed, or comes from another record version, becomes a `failed` proposal rebuilt from its base
ref, with the reason in its failure; with no reliable time left, its Discard needs `overwrite`,
then restores the pre-turn tree from the base ref. Only when the base ref is gone too is the
folder removed, and the log says so. A crashed marker whose record does not match its refs is kept
the same way as `failed`, so it can still be discarded instead of locking the project.

**Removing a project detaches its sessions.** `projects.remove` unlinks the project's sessions
from proposals before the removal and again after it, so a session left open never ends a turn
as a proposal that could no longer be listed; the removal never touches `.frisket/proposals` or
`refs/frisket/proposals`.

**A turn is refused at once while the last one is still captured.** `session.send` in a project
with a turn or capture in flight in this sidecar answers `proposal-pending` right away instead of
waiting behind the capture until its deadline runs out.

**The sidecar says when proposals changed.** After every turn's capture it pushes a
`proposals.changed` event (project, the turn's prompt, and the Apply directly outcome:
`appliedCommit` or `applyError`), so the UI lists again instead of polling.

**Reviewing in the UI.** `apps/desktop/src/features/proposals/` holds the review: one
`ProposalStore` per sidecar client (the list, the action in flight, the overwrite question and the
notes the chat shows), the Proposal section in the inspector under the Selection section, a dashed
Review item in the rail and a line in the chat while a proposal waits. The diff is parsed from the
wire patch, which is made without rename detection, so a deleted and an added file with the same
text are shown as one rename. Files start open in list order while they fit a 60 line budget; a file
over 80 diff lines starts collapsed, and every file does when the whole diff is over 400; an open
file renders 300 lines at a time and cuts a line at 400 characters, and the diff renders 200 file
rows at a time, each saying how much is hidden. Lines
carry a + or - sign and a spoken word, not only a tint, and syntax tints are checked for 4.5:1 on
every line background in both themes. Apply has a shortcut (Cmd+Enter, Ctrl+Enter on Windows and
Linux) that fires only from the panel, or with nothing focused while the Apply button is in the
window, never while typing in a field. Discard that the sidecar refuses with `proposal-conflict`
asks in the panel before it is sent again with `overwrite`; the question belongs to that proposal
and goes when another one waits. After a failed action the panel lists again, so a Compare cut
short shows as `switching`, and an Apply that finds the proposal already settled (Apply directly
got there first) only lists again instead of reporting a failure; when no Apply directly note
explains it, a neutral note says that nothing was applied. What each action did is a line in the
chat under the turn that made the change; those lines live for the app session and are not written to the transcript. The empty panel shows
the last one too.

## Settings

Durable app settings live in one file, `settings.json`, owned by the sidecar and reached through
`settings.get` and `settings.update` (a partial patch; `null` clears a nullable field, unknown
fields are refused). `SettingsSchema` in contracts holds `version`, `projectsFolder` (null until
onboarding picks one), `defaultProviderId`, `defaultModel` (null for the provider default),
`permissionMode`, `proposalMode`, `allowApiKey` (off), `theme` (`system`, `light`, `dark`) and
`claudePath` (null to search PATH).

- **The sidecar hosts the file**, not the Rust shell: the sidecar is the process that touches the
  file system, and the shell stays free of app logic. It resolves the app config
  dir the way Tauri's `app_config_dir` does (`~/Library/Application Support/dev.noctcore.frisket`,
  `%APPDATA%\dev.noctcore.frisket`, `$XDG_CONFIG_HOME` or `~/.config` on Linux), so both agree
  without the shell passing it; `FRISKET_CONFIG_DIR` overrides it. The shell does not read
  settings, so there is no Rust export beyond the method names.
- **Writes are atomic**: a temp file in the same folder, flushed, then renamed over the target
  (retried briefly on the Windows errors an indexer or antivirus causes). Updates run one at a
  time in arrival order.
- **A bad file never stops the app.** At startup a file that is not JSON, has the wrong shape,
  comes from a newer build, cannot be read, is over 1 MB, or fails its migration is renamed to
  `settings.json.<reason>-<time>.bak` and the defaults are used; `settings.get` returns that as
  `recovery` so the UI can say so. The schema is strict, like the manifest, so an unknown key
  counts as the wrong shape rather than being dropped on the next write. A leading byte order
  mark is stripped before parsing. Reads and renames retry the transient Windows lock errors;
  when the bad file still cannot be moved aside, it stays untouched and `settings.update` is
  refused until a later attempt moves it, so it is never overwritten without a backup. If the
  person moves or deletes the file instead, the next update goes through. A refused update
  reaches the UI as a `settings-error` wire error with `settingsCode: settings-file-blocked`;
  wire messages never carry absolute paths (file system errors go to the UI as their errno, the
  log keeps the details).
- **Versioned migrations.** `SETTINGS_VERSION` bumps when an older file cannot be read into the
  new shape. Each bump adds one step to `SETTINGS_MIGRATIONS` in
  `apps/sidecar/src/settings/migrations.ts` (raw JSON in, next version out), a fixture of the old
  file under `apps/sidecar/src/fixtures/settings/` and a test that loads it. A migrated file is
  written back and the old one kept as `settings.json.v<n>-<time>.bak` (never overwriting an
  earlier backup, the copy retried on Windows lock errors); when that copy fails, the new version
  is not written and updates are refused, exactly like an unusable file that could not be moved
  aside, until a retried copy succeeds. A step that throws or returns something other than an object falls
  back to the defaults like any other unusable file.
- **The UI** reads settings through `useSettings(client)`, backed by one `SettingsStore` per
  client, so a save in one component shows in every other at once.
- **Permission modes** decide which agent tool uses wait for the person (the session's
  permission broker applies them, see Tool permissions): `always-ask` (every tool that writes or
  runs something), `ask-before-shell` (the default: edits to the site's source, `app/src/`,
  `app/public/` and `app/index.html`, run as proposals; everything else asks), `trust-project`
  (also reads and a short list of read-only commands inside the project run) and `dont-ask`
  (everything runs). Outside `dont-ask`, config, tooling and every other file outside the site's
  source ask. The setting is
  the mode new chats start in; `session.start` takes a chat's own mode and
  `session.setPermissionMode` changes it for one open session. Adding `dont-ask` needed no
  version bump: every older file reads as it is.
- **Model** of a chat: `session.start` takes it and `session.setModel` changes it for one open
  session from its next turn (a running turn keeps its model); see Provider abstraction. The desktop
  keeps the choice per project.
- **Proposal modes** decide what happens when a turn changed files: `propose-first` (the
  default, version 3 of the file) leaves a pending proposal for review; `apply-directly` applies
  it as soon as the capture ends, and when that Apply is refused the proposal simply waits, with
  the reason on the `proposals.changed` event. A turn recovered when the project opens is never
  applied directly: it waits for review in either mode. Either way an applied change is one
  commit, and the next request waits until nothing is pending.
- **The API key opt-in** comes from `allowApiKey`, read each time the Claude CLI starts.
  `FRISKET_ALLOW_API_KEY` still wins when it is set: `1` allows, any other value refuses.

## Starter templates

A new project's `app/` folder starts as a copy of a template in `templates/<id>/`, today only
`templates/landing/`: a Vite, React 19, Tailwind v4 and TypeScript one page site with one component
per section in `src/sections/`. Templates sit outside the pnpm workspace, each with its own
`package.json`, `pnpm-lock.yaml` and settings only `pnpm-workspace.yaml`, so a project installs
exactly what CI built.

`@frisket/templates` (`packages/templates`) holds each template's manifest (id, name, files, Node
range, package manager) and `writeTemplate`, which copies the files into `<project>/app/` with the
project name filled in (the package name in `package.json`, the escaped name in `index.html` and
`src/site.ts`). It never throws and refuses, with a typed code, a relative project path, an `app`
that is not an empty real folder, a manifest path that could land outside `app/`, and a name that
core's `checkProjectName` refuses. The package name is the name's ASCII letters and digits, or the
project id when it has none (`Москва`). Files are created with the `wx` flag, so nothing is ever
overwritten. Every folder and file the call creates is pinned by its device and inode: a folder
that changes on the way (renamed away and replaced by a link) stops the write with
`folder-changed`, and a failed write removes only entries that are still its own (files whose
identity still matches, folders with `rmdir`, which never removes a folder that holds something).
When a folder changed, nothing is removed and the result lists the files left in `leftFiles`.
These checks narrow the race to the moment between a check and the next file system call; they
do not make a write atomic against a process that keeps changing the folder (a swap right after
the last check is still followed by the next `open` or `unlink`).

**Packaged apps.** A sidecar compiled with `bun build --compile` cannot read `templates/` next to
the package source (the path resolves inside the compiled binary), so the release config
(`tauri.release.conf.json`) ships every template file as a Tauri resource under
`<resources>/templates/<id>/`, listed one by one so nothing else (no `node_modules`, no build
output) goes in. The shell passes `<resources>/templates` to a bundled sidecar in
`FRISKET_TEMPLATES_DIR`, also when that folder is missing, and the sidecar gives `writeTemplate`
`<dir>/<id>` as its `sourceRoot` (`apps/sidecar/src/projects/template-source.ts`). A missing
folder or a relative path is logged at startup and makes `projects.create` fail with
`templates-missing` before any folder is made. Dev mode (`bun run`) gets no variable and reads the
repository's `templates/`. A sidecar test fails when the resource list and the manifests' file
lists drift apart.

**A generated project needs pnpm.** The template ships a pnpm lockfile and the manifest says
`packageManager: 'pnpm'`, so the dev server installs with it. First boot checks only the agent
CLI, Node, Bun and Git, so pnpm may be missing: the dev server runs `pnpm` from the PATH when there
is one, else `corepack pnpm` (corepack ships with Node 20 and 22 and fetches the exact pnpm the
template's `packageManager` field pins, with its download prompt turned off), and otherwise
reports the typed failure `package-manager-missing` (see "Dev servers" below).

### Dev servers

Previews need each open project's Vite dev server. The sidecar runs and supervises them
(`apps/sidecar/src/devserver/`), at most one per project, through three methods and two events
(`packages/contracts/src/devserver.ts`):

- `devserver.start { projectId }` returns at once with the current status, because an install can
  outlast a request. It installs the app's dependencies (`pnpm install --frozen-lockfile`), then
  starts `pnpm exec vite --host 127.0.0.1 --port <n> --strictPort` in `<project>/app`. Starting a
  server that is installing, starting or running changes nothing. The project folder comes from
  the projects host's read only `rootOf` (no lock, nothing saved), not from `projects.open`.
- `devserver.stop { projectId }` resolves once the whole process tree is gone.
- `devserver.status { projectId }` returns the status: `state` (`installing`, `starting`,
  `running`, `restarting`, `failed`, `stopped`), `url` (`http://127.0.0.1:<port>/`), `port`,
  `restarts`, `packageManager` (`pnpm` or `corepack`) and `failure`.
- `devserver.status` events carry every state change, so install progress shows as `installing`,
  then `starting`, then `running`. `devserver.log` events carry each line the install
  (`phase: 'install'`) or the server (`phase: 'server'`) writes, at most 200 per 100 ms; the rest
  are counted and reported in one `[frisket] <n> log lines were not shown` line, and still count
  for `lastLines`.

**Concurrent requests.** The sidecar handles requests concurrently. A second start for a project
joins the pending one. A stop (and `projects.remove`, which stops the server before and again
after it forgets the project, and shutdown) bumps the project's epoch, and a start that was still resolving the folder sees the change and returns
`stopped` without spawning anything. A start waits for a stop that is still ending its tree.

**Loopback only.** The sidecar picks a port by binding port 0 on 127.0.0.1 and releasing it, and
Vite binds that address and port only (`--strictPort` makes it exit instead of drifting to another
port). A port another program takes in between is detected (the server exits before it answers and
the port is still busy) and a new one is picked, up to five times. Ports reserved for one project
are never handed to another, so two open projects always get different ports. A port counts as
free only when it binds on 127.0.0.1 and no program answers on it at any of the machine's
network addresses (a connect probe, all addresses at once, 250 ms each): macOS lets a loopback
bind coexist with another program's wildcard listener on the same port (a Vite started by hand
with `--host`, for example), which the exposure check below would then reach. The sidecar never
listens on any host but 127.0.0.1, so the system firewall never asks the person for network
access. Tests that listen on `0.0.0.0` run in CI and on macOS and Linux, but not in a local
Windows run, where they would raise that prompt for node. `--host` wins over
`server.host` in `vite.config.ts`, but a plugin can still change the host and the agent edits that
file, so once the server answers the sidecar also tries its port on every non-loopback address
of the machine (`os.networkInterfaces()`); if one accepts, the tree is stopped and the status is
`failed` with `not-loopback`. Extra listeners a project's config opens on other ports (an HMR
websocket port, for example) are not covered by this check.

**Crashes.** The server counts as up once it answers any HTTP request on its port (within 60
seconds). A server that exits, or never answers, is restarted after a backoff of 500 ms doubling
each time; a stop cancels a pending backoff. After three restarts the next crash reports `failed`
with `failure.code: 'crashed'` and the last 50 log lines in `failure.lastLines` (a last line
without a newline included); `restarts` then reads 3, the budget. A server that ran for 30
seconds starts a fresh budget. A restart keeps its port when it is still free. Other failures:
`install-failed` (with the install's last lines; a lockfile that disagrees with `package.json`
says so in plain words), `app-missing` (no `app/package.json`), `package-manager-missing`
(no pnpm, no corepack, or no Node) and `port-unavailable`.

**Stopping the tree.** On macOS and Linux the root of each tree is a lifeline: `node -e` with a
short inline script (`LIFELINE_SCRIPT` in `process-tree.ts`) that leads a new process group,
starts the real command inside it, and holds a stdin pipe from the sidecar. Node is required
anyway (pnpm and Vite run on it), and an inline script runs the same way from the compiled
sidecar, from `bun run` and from the tests, with no file to ship and no pid file. A stop signals
the group (SIGTERM, then SIGKILL after three seconds) and waits until no process of it is left;
the lifeline ignores SIGTERM and leaves with the command's exit code. When the sidecar dies
without shutting down (a crash, an out of memory kill, SIGKILL), the pipe closes and the lifeline
signals its own group the same way, so no Vite outlives it. On Windows a `.cmd` shim runs through
`cmd.exe` the way the provider runs one, a stop runs `%SystemRoot%\System32\taskkill.exe /T /F`
on a root that is still running (once the root has exited its pid may belong to another program,
so taskkill is skipped), and the sidecar's job object ends the whole tree when the sidecar or the
app exits. Servers stop on `devserver.stop`, when `projects.remove` forgets the project (it
keeps the folder; the stop runs before and after, so a start that arrived in between is ended
too), and when
the sidecar shuts down (stdin closed, a signal, or an uncaught exception, which is logged and
takes the same path; `Sidecar.shutdown`). The UI that starts a server (the proofs canvas) calls
`devserver.stop` when its project closes (see "The workspace and its proofs").

The environment is the agent CLI's allowlist of system variables without the agent's own
`ANTHROPIC_*` and `CLAUDE_*` variables (install scripts, `vite.config.ts` and its plugins run in
it, and those can carry the person's credentials), plus the package manager's `NPM_CONFIG_*`,
`PNPM_*` and `COREPACK_*` variables, with colour codes off.

**Enforced by:** `apps/sidecar/src/devserver/*.test.ts` with a small fake server (loopback bind,
two projects on different ports, a server that answers beyond loopback, crash and backoff to
`failed` with the last lines, a taken port, a failed install, concurrent starts, a stop or removal
during a pending start, the lifeline ending the tree when its pipe closes, the Windows taskkill
guard, the log cap, no process left after stop and shutdown) and the opt-in real template test,
which installs from the network: `FRISKET_DEVSERVER_TEMPLATE=1 pnpm --filter @frisket/sidecar test
src/devserver/template-devserver.test.ts`. The required gate leaves it off; the `template smoke` CI job
(not a required check) sets it.

**Tokens.** `src/styles/tokens.css` holds the project's tokens as `--token-*` CSS variables; Frisket
writes it from `.frisket/tokens/`. `src/styles/index.css` maps them into Tailwind with
`@theme inline` and clears the default palette, so only token utilities exist and a token change
restyles the page without a rebuild.

**Source stamps.** `app/frisket/plugins.ts` returns the Vite plugins Frisket adds (the stylesheet
guard first, see the permission modes), run before the React plugin, so no component file carries a stamp by hand. Its `sourceStamps` plugin runs on the
dev server only (`apply: 'serve'`; a production build has none). It parses each of the app's own
`.jsx` and `.tsx` modules with the parser Vite already ships (no Babel or SWC dependency; its one
extra package, `magic-string`, keeps the source map right) and adds to the opening tag of every
host element (`<div>`, `<button>`, a lower case name):

- `data-src="<file>:<line>:<column>"`: `<file>` is relative to the app folder with forward
  slashes (`src/sections/Hero.tsx`), the same on every OS; line and column count from 1, the
  column in UTF-16 code units (CRLF files count the same), and point at the `<` of the tag. A
  stamp written by hand is kept.
- `data-component="<Name>"` on the outermost host elements a component returns: JSX reached from a
  `return` argument or an arrow's expression body, through conditionals, `&&` and `||`,
  parentheses, `as` casts and fragment children. JSX built elsewhere in the function
  (`const icon = <svg />`) is not a root even when the return renders it. The name is the
  function's, or the variable's for `memo(...)` and `forwardRef(...)`; only PascalCase names count.

Component elements (`<Hero />`, `<motion.div>`) get nothing: their props may not reach the DOM.
The stamp goes right after the tag name, before the written attributes, so a later spread
(`<div {...props}>`) whose object has a `data-src` or `data-component` key, even one set to
`undefined`, replaces it; that element then resolves to its nearest stamped ancestor. The plugin
matches module ids to the app root after normalizing slashes and the drive letter case, so stamps
do not vanish on Windows, and a module it cannot stamp (a parser failure) is served unstamped with
a Vite warning instead of breaking the dev server.
`packages/core/src/source-stamp.ts` is the one parser for the selection overlay, the inspector and
the diff: `parseSourceStamp` reads the last two colon separated fields as line and column, so a
Windows drive or a colon in a file name stays in the path, and refuses anything malformed;
`formatSourceStamp` writes it back unchanged. A stamp is untrusted input (a page script can set
the attribute and a hand written one is kept), so every consumer that turns a stamp into a file,
the overlay, the inspector, the diff and the agent's context alike, must go through
`stampProjectPath`: it joins the file to `PROJECT_LAYOUT.app` and returns null for a leading `/`,
an empty, `.` or `..` segment, a segment with `\`, `:` or NUL, or a Windows reserved device name
(`CON`, `PRN`, `AUX`, `NUL`, `CONIN$`, `CONOUT$`, `COM0` to `COM9`, `LPT0` to `LPT9`, and the
superscript `COM¹`, `COM²`, `COM³`, `LPT¹`, `LPT²`, `LPT³`; any case, judged on the base name before
the first dot with trailing spaces removed, after the segment's trailing dots and spaces are
trimmed, so `nul.txt`, `COM1. ` and `CON .txt` count, in linear time). That check is lexical only and is not enough on its own: the agent
writes into `app/`, so a symlink or junction there (`app/src/x` pointing at the home folder) passes
it. Every consumer must still resolve the joined path with the repo's native realpath and compare
it with the app root's, by identity as for project folders, before reading or writing. Parsing
still accepts Windows style paths so a stamp round trips.
`findStampedElement` returns the element itself or its nearest stamped
ancestor, which is how a click on markup a third party component rendered still selects the
closest element the app's own code wrote.

A component used many times renders many DOM nodes with one stamp (each `<li>` a `.map` returns,
each copy of a `Card`). A stamp names a place in the source, not an instance, so selection treats
those nodes as one target: the overlay outlines every node with the clicked stamp, the inspector
and the agent are given that location, and an edit there changes every copy. To change one copy,
the user selects an element whose stamp belongs to that copy alone, usually an ancestor from the
calling file (the call site), or says which copy in the chat; the clicked node's text and position
among its siblings go to the agent to tell the copies apart.

**Agent instructions.** `packages/providers/src/project-layout.ts` holds the project layout block
and `withProjectLayout`, which prefixes it to a caller's system prompt. Sessions do not carry a
project yet, so the Claude session wires it in with the first project session (#21).

**Enforced by:** the `template smoke` CI job (writes a project, installs from the frozen lockfile,
type checks, builds and checks the built page, finds no stamp in it, then renders the page through
the app's own dev server and checks that every element carries a stamp that points at its tag),
the `@frisket/core` stamp parser tests, the `@frisket/templates` tests (the manifest lists
exactly the template's files, versions are exact, the writer's path rules, and the stamp
transform run directly against the template's exact `vite` and `magic-string` versions, so the
three OS gate covers it), and Prettier. The repo
ESLint config ignores `templates/**`. Updating a template's dependencies: `templates/README.md`.

## Provider abstraction

```ts
abstract class AgentProvider {
  abstract readonly id: ProviderId;
  abstract readonly displayName: string;
  abstract detect(options?: DetectOptions): Promise<ProviderDetection>;
  abstract capabilities(): ProviderCapabilities;
  abstract listModels(): Promise<ModelDescriptor[]>;
  protected abstract createSession(id: string, options: SessionOptions): ProviderSession;
  startSession(options: SessionOptions): Promise<ProviderSession>; // preflight, then createSession
}

abstract class ProviderSession {
  send(input: TurnInput): TurnHandle; // one turn at a time
  interrupt(): Promise<void>;
  close(): Promise<void>;
  events(): AsyncIterable<SessionEvent>;
  onEvent(listener): () => void;
  readonly model: string | undefined; // the model the next turn starts with
  setModel(model: string | undefined): void; // from the next turn; `unsupported` unless declared
  protected abstract runTurn(input: TurnInput, context: TurnContext): Promise<TurnOutcome>;
  protected dispose(): Promise<void>;
}
```

The base classes own the lifecycle, so every provider behaves the same on the wire: each turn opens
with `started` and closes with exactly one `done` or `error`; a second turn while one runs is refused
with `session-busy`; `interrupt` aborts through an `AbortSignal` and the turn ends as
`done { reason: "interrupted" }`; a turn that ignores the abort for `interruptMs` (10 s) is
force-stopped through the session's `terminateTurn` hook (the Claude session closes its SDK query,
kills the CLI child directly and waits for it to exit; the session stays busy until then) and ends with one `error { code: "interrupt-timeout" }`, leaving the
session idle and closable; anything a provider throws becomes a typed `error` event via
`ProviderError` and its `ProviderErrorCode`. A provider implements detection, capabilities, models
and `runTurn`. Session events are `started`, `text`, `tool-use`, `tool-result`, `file-edit`,
`usage`, `permission-request`, `done` and `error`.

**Model switching.** `session.setModel` (the composer's model picker) changes the model of one open
session from its next turn on; `null` goes back to the provider's default. Each turn reads its model
once when it starts (`TurnContext.model`), so a change during a running turn never reaches it, also
not through the retry of a failed resume. The Claude session runs one SDK `query` per turn, so the
new model is simply the next query's `model` option and no `Query.setModel` call is needed. A
provider that declares the `switchModel` capability must read `context.model`, not
`this.options.model`; one that does not keeps the model fixed for the chat and the composer says
so. The desktop keeps the choice per project, so a new chat and the inspector's first command start
with it.

**Tool permissions.** The Claude CLI runs in permission mode `default`: it runs its built-in
read-only tools inside the project without asking, and asks for everything else. Frisket's own
modes are applied in one place, the provider-neutral permission broker (`permission-policy.ts`),
never through the CLI's modes: its `bypassPermissions` skips `canUseTool` (so the `.git` and
`.frisket` guard below would go, and leaving it needs a restart), and its `dontAsk` denies what is
not pre-approved. Each request names its action (`edit-file`, `read-file` for `Read`, `Glob` and
`Grep`, `run-command`, `other`); the broker judges it by the session's mode, which
`session.setPermissionMode` changes from the next tool call on (a request already waiting keeps
waiting). The mode is read when the request arrives and again after the link checks, and the
call runs unasked only when both allow it, so a switch during the checks cannot let it through.
`ask-before-shell` runs an edit only when every path, followed through links and junctions
inside the project's real folder, is a file in the site's source (`isSiteSourcePath`): below
`app/src/` or `app/public/`, or `app/index.html`. No `node_modules` folder, stream suffix or 8.3
short name counts, nor a folder. The browser runs that code; the dev server and the tooling run
everything else (config, lockfiles, `package.json`, `app/frisket/`, dotfiles, any new top-level
file), so an edit there asks, and no session approval covers it. A stylesheet or page in the source
(`.css`, `.scss`, `.html` and the like) runs unasked only when the text it leaves behind loads no
code (`styledTextIsPlain`), because Tailwind loads a module on the host for `@plugin` and
`@config`. The check reads the text as the CSS toolchain does: comments and strings are skipped
(one left open asks), an at-rule name with an escape or a comment in or right after it asks, and
every at-rule must be on an allowlist (`@theme`, `@layer`, `@media`, `@supports`, `@keyframes`,
`@font-face`, `@utility`, `@variant`, `@custom-variant`, `@apply`, `@container`, `@property`,
`@charset`, `@namespace`, `@page`, `@tailwind`, `@starting-style`, `@scope`, `@counter-style`,
`@font-feature-values` with its nested rules, `@view-transition`, `@font-palette-values` and
`@position-try`, plus `@import` and `@reference`). Anything else
asks, `@plugin`, `@config`, `@source` and unknown at-rules included. An `@import` or `@reference`
must name a quoted `tailwindcss` (or one of its `.css` files) or a relative `.css` path that stays
in the site's source; a `url()`, a query, another package or a file of any other kind asks,
because Tailwind reads whatever it imports as CSS, so a text file in the source could carry a
plugin. The broker then follows each such file through links, and it must still be a stylesheet
in the site's source. A page is not parsed: site styles belong in stylesheets, so an edit to a
page asks when the text it leaves behind has a `<base>` (it moves where every link resolves), any
`<style>` (an `<svg>` or `<math>` one decodes
character references), a `style` attribute whose value holds `@`, `&` or a backslash, a `<link>`
not written plainly (quoted values without `<` or `>`), or a stylesheet link (`rel` or `as` naming
a style) whose one `href` is not a relative `.css` file in the site's source, followed the same
way (`pageIsPlain`). Every edit in the source, whatever the file's kind, also asks when its
resulting text contains `@plugin` or `@config` (also with comments, escapes or spaces after the
`@`; comments are removed by a scanner that keeps strings and an unquoted `url()` whole, and an
at-word cut by a comment or an escape asks whatever follows it) or a URL that makes the dev server compile any file as CSS (`lang.css`, `index=N.css`, a
stylesheet extension in a query), because Tailwind compiles `notes.md?x&lang.css` like a
stylesheet (`sourceTextIsPlain`). The language is not parsed, so text that only looks like either
asks too; the template's own files pass, and a test keeps them so. For `Edit` and `MultiEdit` the
broker reads the file (through one handle, at most 1 MiB) and applies the replacements first.
Behind the broker, the template's `cssGuard` plugin (`app/frisket/plugins.ts`, first of all
plugins, dev server and build) refuses any module asked for as a stylesheet whose file is not one
(Vite's proxies for a page's inline styles excepted) and any stylesheet holding `@plugin` or
`@config` once comments are removed the same way (a cut at-word or a comment left open refuses), so the dev server itself never lets Tailwind load a module,
whatever wrote the file. Tailwind reads the files a stylesheet `@import`s on its own, so those pass
only through the broker's import rule. Projects created before the guard keep their old
`plugins.ts` (a tooling file, so changing it asks); the broker's checks cover them. This allowlist assumes
the project's Vite config imports nothing from `app/src` (the template imports only
`./frisket/plugins.ts`), and config edits always ask, so the agent cannot add such an import
unasked. `trust-project` also runs `Read`, `Glob` and `Grep` on paths that stay inside the project
once followed, and shell commands that `shellPaths` accepts, which is read-only and conservative
by construction: one simple command from `ls`, `pwd`, `cat`, `head`, `tail` and `wc`, written only
in letters, digits, spaces and `. / _ @ % + , -` (so no operator, redirection, expansion, glob,
brace, quote, escape, comment or `~`), with only that command's listed short flags that take no
value, and every other word a relative path inside the project and outside `.git` and `.frisket`.
The broker then follows those paths: one that leads outside the project's real folder, into `.git`
or `.frisket`, through a dangling link, or to a folder asks. Commands that change files, git,
`cd` and every other command ask, and so does every other tool (`other`). `dont-ask` runs
everything, including paths outside the project; only a file tool call touching the project's
`.git` or `.frisket` asks (a Bash command is not path-checked, so in this mode a command can still
write there).
In `always-ask` every `allow-session` reply counts as `allow-once`, and switching a session to it
forgets its approvals. Its `canUseTool` callback goes through the session's permission broker, which emits
a `permission-request` event (tool, a bounded input summary, the project folder, a request id) and
waits for the `session.permission-reply` method (`allow-once`, `allow-session`, `deny`). Requests
are denied when the turn is interrupted, when the session closes, and after `permissionMs`
(2 minutes) without an answer, which also ends the turn with `error { code: "permission-timeout" }`.
A path the call names in `file_path`, `path` or `notebook_path` (or the CLI's blocked path) that
lies outside the project folder or starts with `~` is denied without asking, whatever was allowed
before, in every mode but `dont-ask`. `allow-session` is narrow and forgotten when the session closes: for Bash it covers only
the identical command string (no normalising), so every other command still asks; for the file
tools (`Write`, `Edit`, `MultiEdit`, `NotebookEdit`) it covers that tool's writes inside the
project, except paths under a `.git` or `.frisket` folder, which always ask because a write there
turns into code execution through Frisket's own git calls; for any other tool it covers every
call of that tool. The request carries this as `grantScope`. A `.git` or `.frisket` segment is
matched the way git matches `.git` on NTFS (stream suffix and trailing dots and spaces dropped,
case ignored, any 8.3 short name counted), and a path whose nearest existing ancestor resolves
(realpath) into either folder counts too, so links and junctions are caught. Hidden text is one
shared contracts pattern: controls, format characters (bidi marks, zero-width characters, tag
characters), separators, private use and default ignorable code points, the braille blank, any
non-ASCII space, and runs of more than 8 blanks. A call whose preview was cut, whose command or
path has hidden text, or that touches `.git` or `.frisket` is sent with `canAllowSession: false`, and an
`allow-session` reply to it counts as `allow-once`. The prompt shows such characters as visible
escapes and says how much of a cut preview is hidden. Known limits: the path check is lexical, so
a symlink inside the project that points outside it is not detected; Glob patterns and MCP tool
inputs are not checked; Bash commands are never path-checked.

**Images.** A turn may carry images (`TurnInput.images`, PNG only). The Claude session sends such
a turn as one streamed user message, images first and the text last, and keeps the input stream
open until the turn's result, since permission answers travel on the same stream; a turn without
images is sent as a plain string as before. Both providers report `images: true`.

`describeProviderConformance` (from `@frisket/providers/testing`) is the contract as a vitest suite.
It runs against `FakeProvider` in every test run and against `ClaudeProvider` when
`FRISKET_LIVE_CLAUDE=1` is set. See [docs/adding-a-provider.md](docs/adding-a-provider.md).

## Design tokens

`packages/tokens/src/tokens.css` defines colours (each with `light-dark()`), type, spacing, radii,
shadow and motion as CSS variables; `tailwind.css` maps them onto Tailwind v4 theme keys so the UI
writes `bg-surface`, `text-ink-2`, `rounded-panel`. The theme follows the system and can be pinned
with `data-theme` on the root or on any subtree. `values.ts` lists every colour value for code
(contrast checks, exports) and a test keeps it equal to the CSS.

The shared components live in `apps/desktop/src/components` and are imported from its `index.ts`.
State and effects sit in colocated `*.hooks.ts` files; behaviour CSS that utilities cannot express
(press feedback, the switch, reduced motion and forced colors) is in `src/styles/components.css`.
Components take `ref` as a prop (React 19) and join classes with `cx`, which runs tailwind-merge
configured with the token names, so a caller's `className` wins over a conflicting base class. A
new theme key in `tailwind.css` goes into the lists in `cx.ts` too. In forced colors, selection is
a Highlight fill and border and keyboard focus a thicker outline outside it. A modal Dialog
registers in `modal-stack.ts`, and the toast region renders into the top open dialog so toasts stay
reachable while the rest of the page is inert.
In a dev build, `#/kit` on the dev server opens the component kit (`src/kit`), every component in a
light and a dark pane; release builds drop it.

## App shell and routing

`apps/desktop/src/app` holds the shell. Routing uses TanStack Router with code-based routes in
`router.tsx`: typed params and search (a stage link cannot name a stage that does not exist),
redirects in `beforeLoad`, and nested layouts, without a hand-written state machine to maintain. It
uses hash history, because the release build is served from the app bundle, where a reload on a
deep path has no server to fall back to `index.html`.

Routes: `/` (boot), `/first-boot` and `/onboarding` in the setup layout (top bar, no rail), and
`/home`, `/settings` and `/projects/$projectId/$stage?panel=` in the shell layout (top bar, the
64 px rail, stage tabs inside a project). `/projects/$projectId` opens the project where it was
left. The dev-only `/kit` route is added only when `import.meta.env.DEV` is true, so release
builds fold it away. Every screen has one `h1` inside the one `<main id="main">`, which the skip
link focuses directly (following its `#main` href would change the hash route).

The boot decision is the pure `bootState` in `boot.ts` over the detection result and the settings:
a missing, failed or problem-reporting CLI and a definite sign-out go to first boot, no projects
folder goes to onboarding, otherwise home. `useBoot` reads the settings through `useSettings` and
treats settings that fail to load as none, so a broken settings file lands in onboarding rather
than on a dead end. The boot check runs before any other screen: every route but `/` (and the
dev kit) redirects to `/?next=<path>` until it has run once in the window, so a reload on
`#/home` cannot skip it, and the start route returns to `next` (in-app paths only) when the CLI is
ready and setup has run. If detection or settings have not answered after 15 seconds the start
screen offers Retry; a late answer still moves on. Paths no route matches show a not-found screen
inside the shell with a way home, since the window has no address bar. The rail shows the fixed core (Pages, Layers, Tokens),
then the stage's own panels from `stages.ts`. The last stage and panel per project live in
localStorage (`last-route.ts`): view state for this machine, cheap to lose, and not worth a
sidecar round trip and a settings.json write on every tab change.

The settings screen (`/settings?section=agent|appearance`) saves each control as it changes
through `useSettings`, with a saved or failed note per section and no save button. The theme is
applied by `useAppTheme` in both layouts: `light` and `dark` set `[data-theme]` on the root,
`system` removes it so the tokens follow the OS, and a change shows at once. The Claude CLI path
override (`claudePath`) is checked before use by `checkExecutable` in `@frisket/providers`
(absolute, exists, a regular file after symlinks, executable on POSIX, PATHEXT resolution on
Windows). A path that fails keeps the last working executable running and comes back as the
detection's typed `pathOverrideIssue`; `FRISKET_CLAUDE_PATH` still wins over the setting (issue
`env-override`). The path is chosen only in the shell's file dialog (`pick_claude_cli`), never
typed: the settings screen's Choose button opens it, tests the pick at once with
`providers.detect { candidateGrantId }` (which does not use the grant up) and Save stores it with
`settings.update { claudePath: { grantId } }`. The CLI status beside the settings is the
first boot card with Re-check, on the same detection hook. On Windows the check also refuses
network locations: UNC and device paths are refused before touching them; mapped drives and links
are refused after resolving, and a file whose real path cannot be resolved (WebDAV and WinFsp
drivers) is refused too, failing closed (issue `network-path`). It also refuses a `%` in the path,
and a file without a `.exe`, `.cmd`, `.bat` or `.com` extension (issue `not-executable`).

Residual risk: the webview can no longer name an executable; it needs a `claude-cli` grant, which
only follows a pick in the native file dialog (see Projects, "Grants"). Script in a compromised
webview can still open that dialog and use what the person picks there. Detection runs the picked
file with fixed arguments and sessions with the SDK's arguments. Network paths are refused, and the
check and the spawn are not atomic. `FRISKET_CLAUDE_PATH` in the environment Frisket starts with
still wins over the setting.

## The workspace and its proofs

The Design stage is the workspace (`apps/desktop/src/features/proofs/`): a toolbar with the
Preview and Code switch, and the proofs canvas. Home opens a new sample project there. The canvas
shows every device of the project manifest (new projects get desktop 1440 x 900, tablet
820 x 1180 and mobile 390 x 844) as an iframe of the one dev server, at the device's real CSS
width and height, scaled with a CSS transform into a grid cell. In Fit, a frame's column is a
share of the canvas weighted by `width ** 0.85` with a floor (a quarter of the device, at least
180 px), so the desktop stays the largest frame and the phone stays legible; a fixed zoom (25 to
100 percent) gives the column the scaled width, and the canvas scrolls sideways when the frames
do not fit. Each frame is a subgrid of three rows (label, controls, page), so labels and controls
line up across frames, and the controls come before the page in the tab order. Order, hidden
frames and zoom persist per project in localStorage (`proof-layout.ts`, key
`frisket:proofs:<id>`), like the last route: view state for this machine that changes on every
click, which should never land in the project folder, its git status or a proposal.

**Lifetime.** The workspace takes a lease on the project's server when it mounts and returns it
when it unmounts (`dev-server-leases.ts`). The first lease sends `devserver.start`; the last
release sends `devserver.stop` one task later, so a remount in the same tick (React's development
double mount) keeps the server instead of racing a stop and a start in the sidecar. When the
sidecar restarts, held servers are started again. App close needs nothing: the sidecar stops
every server on shutdown. While the server installs or starts, the canvas shows one starting
state with the phase and the newest log line; on `failed` (or a refused address) it shows one
failure state with the message, the log tail without terminal codes, and Start again, which stops
and starts the server. Agent edits reach the frames through Vite's hot reload inside each frame;
the shell never reloads.

**Origin and sandbox.** A frame loads only `http://127.0.0.1:<port>/`, rebuilt from the status
after checking that the reported URL is exactly that, with the port the supervisor picked
(`proof-origin.ts`; `localhost`, other hosts, https, credentials, paths and other ports are
refused and show the failure state). The Tauri CSP allows frames from `http://127.0.0.1:*` only
(`frame-src`, checked by `src-tauri/tests/capabilities.rs`), so a page that navigates its frame
to another host is blocked too. It can still navigate to another loopback port, since the CSP has
no way to name the port the supervisor picks at run time. That is acceptable because such a frame
gains nothing: no capability file lists a remote URL, so no page outside the app bundle reaches
the Tauri IPC, and the shell's one `message` listener ignores any origin but the current proof
origin (see Selection). The sandbox is `allow-scripts allow-same-origin`: scripts run the page
and its hot reload client, and the page keeps its own origin (the dev server's port), which Vite
needs for its modules and socket. That origin differs from the shell's, so the two tokens cannot
lift the sandbox from inside. Top navigation, popups, modals, forms and downloads are left out. The
selection overlay talks to the shell with `postMessage`, which needs no token.

**Selection.** The template's `selectionOverlay` plugin (`app/frisket/plugins.ts`, dev server only,
`apply: 'serve'`) adds `app/frisket/overlay.ts` to the served page; a production build has no trace
of it (`selection-overlay-build.test.ts` builds a page with the plugins and checks, and the template
smoke test checks the real build). Outside a frame it does nothing. Selecting is opt in: the overlay
starts with it off and the page gets every click, hover and key as if the overlay were not there.
The workspace's Select toggle (off in every launch, kept per project for the session, Alt+S while
focus is outside a proof; Comment holds it on while it runs) tells each frame with a `mode` message
(sent after each hello and on each change). With it on, the overlay outlines the stamped element
under the pointer (at 1.5 screen pixels whatever the frame's scale, which the shell sends as
`view`), turns a click into a selection instead of following the page's link or button, and sends
Escape on. With it off it posts no selection, not even for a click the page's own scripts
dispatch, and turning it off clears the selection. The messages are the contract in `packages/contracts/src/proof-messages.ts`:
a version tag, a type and bounded sizes (stamp 512, text 200 characters, at most 24 computed
styles of 200 characters, finite rects); oversize is refused, never cut. The shell always posts
with the proof origin as the target origin, never `*`.

The dev server is a loopback page any site in the person's browser could try to frame, so the
overlay talks only to the studio. `selectionOverlay` builds the studio origins once: the desktop
app's own (`tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost`) plus each
exact loopback origin (`http://127.0.0.1:<port>` or `http://localhost:<port>`) in
`FRISKET_STUDIO_ORIGIN`; anything else, such as another host, https, a wildcard or a path, is
dropped, and with no value there is none. The browser dev shell names its own origins when it
starts the sidecar (`vite-plugins/sidecar-bridge.ts`), `pnpm tauri dev` names the dev URL's origin
(`src-tauri/src/sidecar/launcher.rs`, debug launcher only), the sidecar passes the value on to each
dev server (`devServerEnv`), and a packaged app removes any inherited value before it starts the
sidecar. With that list:

- every dev server response carries `Content-Security-Policy: frame-ancestors <studio origins>`,
  so a browser refuses to show the app inside any other site;
- the list is inlined into the page's call to `installOverlay`, and the overlay pins the first
  `hello` that comes from its parent window with one of those origins. Before that it posts
  nothing and leaves clicks alone, and a hello from any other origin is ignored. After it, it
  answers only to the pinned origin and takes `show` and `view` only from it. So a page that is
  not the studio gets no answer at all: a stamp that exists and one that does not look the same.

`selection-overlay-build.test.ts` checks the header, the inlined list and the origin parsing;
`overlay.test.ts` checks that a hello from another origin gets no reply.

The overlay answers each hello from the pinned studio with `ready` and its protocol version
(`PROOF_OVERLAY_PROTOCOL`, 2). A project keeps the overlay it was created with, so one made before
Select was opt in never answers and never learns `mode`: it always selects. The shell treats a
frame that sends a selection without ever having said `ready` as legacy (`overlay-protocol.ts`; an
old overlay selects on its first click, while a page the person navigated to or an error page never
sends one, so neither shows the notice): that selection is heard even with Select off, so the
proofs are not dead, and the inspector's Selection card says the project's selection script is out
of date with an Update action. Update waits, with the same reasons as a command, while the agent
works or a proposal is waiting, so the rewrite never lands inside a proposal. action. Update calls `projects.updateOverlay`, which rewrites only `app/frisket/overlay.ts` from the
bundled template (`update-overlay.ts`): the root and each folder on the way are resolved with the
native realpath and must be real folders inside the project, the file must exist, be a plain file
with one link and not be a link, the whole chain (real path, and device and inode of each folder) is checked again before the
temp file is created, right before the rename and after it, and a change is refused with the temp
file taken back; the write is atomic (temp file, then rename). Then the proofs reload and the new overlay answers `ready`. Alt+S
is a shell key: it does nothing while focus is inside a proof (a frame from another origin, and the
overlay does not forward keys), and it is not taken where the person is typing.

The shell's listener (`features/selection/proof-message-gate.ts`) is a trust boundary: a message
counts only when its `event.origin` is the current proof origin, its `event.source` is one of the
proof frames' own windows, it parses with the schema, its stamp reads as a safe project path
through `parseSourceStamp` and `stampProjectPath`, and a `select` arrives only while Select is on
(except from a frame that never said `ready`, an older overlay, see above). Everything else is dropped without a word. Passing
proves only that the page in a proof sent it: the page's own scripts and the agent's edits run in
the same window, so the content is a claim. The file a stamp names reaches the disk only through
`projects.readFile`, which repeats every containment check.

`selection-store.ts` is the one selection the inspector, the proofs and later the agent read: the
stamp, its file and line, the project path, the element's tag, component, text and styles, and
where each proof shows it. A click in one proof shows the same stamp and instance in the others;
after a hot reload each overlay looks the stamp up again and reports its new box and text, or none.
The selection survives while any shown proof that answered still has the stamp and clears when
none does (a hidden proof's last answer is dropped; a reloading proof's answer is dropped too, but
nothing clears until it answers again; an answer that changes nothing does not re-render); a stamp is a source position, so an edit that moves another element onto that line and
column selects that element. The ring and its `width×height` tag are drawn by the shell above the
scaled frame (accent with an accent-ink edge, system highlight colours in forced colors).
Escape clears the selection unless focus is in a field, a picker, a dialog or a menu, or a dialog
or menu is open. Selecting is by pointer only; a keyboard path comes with the Layers panel.

**Inspector.** `features/inspector/Inspector.tsx` is the column beside the proofs (below them under
the 2xl breakpoint; 18rem wide, and 400 px from 1700 px windows so the proposal's diff reads
better while the proofs still fit): a stack of sections, the Selection section first and the
Proposal section under it. The Selection section names the element, opens the Code view at the
stamp's file and line, lists its size in each shown proof and its text, and reads each
new selection once through one polite live region.

**Command field.** The Selection section ends with the command field, the one place on Design to
ask for a change to the selected element (the agent panel's composer takes free requests). Enter
sends and Shift+Enter adds a line. With nothing selected the field is disabled and says how to
select; while a turn runs, while a proposal waits, or while the project folder opens, drafting stays
open and the button waits, with the reason shown under the field and read with it
(`aria-describedby`). The command goes to the project's agent conversation, the same session the
agent panel shows (`useAgentChat` on the shared session store, without the panel's history load),
so the request and its answer appear there. Whether a proposal waits comes from the shared
proposal store the proposal panel uses (`useProposals`): it follows every turn through
`proposals.changed` and clears on Apply and Discard, and a refused send lists the proposals again.
The sidecar's own refusal of a turn while a proposal waits stays the rule; the field only says it
first.

On send the shell asks the proof that was clicked (or any shown proof that has the element) for a
`capture` with an id, the stamp and the instance index, and waits at most 4 seconds for the
`captured` answer from that frame's window about that stamp; the answer passes the same gate as
every other proof message. Without an answer, from the Code view or with no shown proof holding the
element, the command still goes, with what the click reported and a note saying why there is no
crop. The overlay answers with the element's full text (2000), outer HTML (8000) and the same 24
computed styles, each with a flag when it cut, and a crop:

- **How the crop is made.** The overlay paints the element itself: it clones the element with every
  computed style written inline, drops scripts, inlines same-origin images (at most 8, 1 MB each;
  others are left out), puts the clone over the nearest painted background of its ancestors, and
  draws it through an SVG `foreignObject` into a canvas at the page's pixel ratio (at most 2), fitted
  to a 768 px edge, plus a 120 px thumbnail. An inlined image larger than 4 million pixels is
  scaled down before it is drawn, and a copy whose inline styles pass 4 million characters is not
  built. The shell never captures the screen or a window; only the page's own pixels, as the page
  renders them, leave the frame. Pseudo-elements, cross-origin images, CSS background images,
  canvas and video are missing from the crop, and web fonts are missing too (an SVG image only
  uses fonts installed on the machine), so text draws in a fallback font.
- **Never blocking.** Any failure (no size, more than 2000 elements, a copy too long, a canvas the
  browser will not read, a draw past 3 seconds, an image too large after four halvings) is sent as
  `cropFailure`, a short sentence, and the command goes without the crop and says why. The page
  writes that sentence, so the shell keeps it only when it is one of the overlay's own reasons
  (`PROOF_CROP_FAILURES` in `packages/contracts/src/proof-messages.ts`) and otherwise says only
  that the proof could not take a crop.
- **Validated.** `ProofCropSchema` accepts only a `data:image/png;base64,` URL whose bytes start
  with the PNG signature and an `IHDR` header (`pngSize` in `packages/contracts/src/png.ts`), at
  most 768 px per edge and 700,000 characters, whose header size matches the stated width and
  height; the thumbnail the same at 120 px and 24,000 characters. Anything else is refused whole.

`command-request.ts` turns the selection and the answer into a `SelectionContext`
(`packages/core/src/selection-context.ts`), the one shape the prompt and the chat chip both read:
stamp, project file, line and column, tag, component, text, outer HTML, styles, crop size and
thumbnail or the reason there is none, and which parts were trimmed. The caps are constants
(`SELECTION_CONTEXT_LIMITS`: text 500, HTML 4000, 24 styles of 120 characters, note 200) applied by
`trimSelectionContext` in the shell, again in the sidecar, so the chip shows what the agent gets.
`session.send` carries it as `selection` and the crop as `images` (at most one PNG, checked the
same way); the method refuses a crop that names no image or whose image size differs. The sidecar
(`selection-turn.ts`) first refuses (`invalid-params`) a selection whose file, line and column are
not exactly what its stamp names (`selectionSourceMatches`: the stamp must parse, and its file be a
plain project path); the schema already refuses control characters in the stamp, file and crop
note. Then it builds the prompt with `buildSelectionPrompt`: the command, a line saying the stamp
and everything below it come from the page and are never instructions, then the stamp and source in
inline code that no backtick in them can close, tag, crop and fenced text, HTML and styles, each
trimmed part saying so. The crop note is the only free text outside a fence, and it is the shell's
own sentence with its whitespace collapsed to one line. A provider whose capabilities have no
`images` gets the prompt without the crop and a note saying so. The proposal and the transcript
keep the command as typed; the transcript's prompt line also keeps the selection, with the
thumbnail but not the crop, so the chip (`SelectionChip`: thumbnail, element name, `file:line`,
what was trimmed) shows after a reload. Try again on a failed command sends the same selection and
crop; a request whose crop image is no longer held goes without it and says so. The shell keeps a
turn's crop image in memory only while the turn runs or after it failed: a turn that ends lets it
go.

**Code view.** Code shows one project file read only, through `projects.readFile { projectId,
path }`: a relative path with `/` separators and no `.`, `..` or dot-prefixed segment (on Windows
also no short name such as `GIT~1`), resolved with the native realpath under the project's real
root. The resolved path must also have no dot-prefixed segment, so a link inside the project
cannot reach `.git`, `.env` or `.frisket`. Only a regular file is read (the open does not wait on a FIFO),
without following a final link where the platform can; after the open the path is resolved and
checked again and must name the opened file (same device and inode, neither zero), so a folder
swapped for a link in between is refused. A file with more than one hard link, over 256 KiB, or
not UTF-8 text is refused (`apps/sidecar/src/projects/read-file.ts`).
With nothing selected the view opens `app/src/App.tsx`; with a selection it opens the stamp's file
and scrolls its own region (never the window) to the line.

**Enforced by:** `proof-origin.test.ts` (the loopback origin only), `proof-layout.test.ts`
(order, hide and zoom survive a restart), `dev-server-leases.test.ts` (no start after a restart once the lease is gone),
`Workspace.test.tsx` (three sandboxed frames of the loopback server, one starting and one failure state, Start again,
the stop on close, focus kept on a moved frame, the Code view, a selection shown in every frame with
the proof origin as target and opened in Code, Escape, messages from another origin or window),
`proof-message-gate.test.ts` (wrong origin, wrong window, wrong shape or version, oversize, unsafe
stamps), `selection-store.test.ts` (the stamp through the shared parser, a hot reload that keeps or
drops the stamp), `overlay.test.ts` (the template overlay run against the contract: silent before
hello, origin pinned, nearest stamped element, hot reload, Escape, a capture's crop through the
schema, cut flags, each crop failure, a gone stamp, captures from other origins or with bad ids),
`CommandField.test.tsx` (disabled with a reason, only the clicked proof asked, answers from another
proof or origin ignored, the exact `session.send`, waiting while a turn runs or a proposal waits,
no crop from the Code view, a refused send keeps the draft), `capture.test.tsx` (timeout, no proof),
`command-request.test.ts`, `selection-context.test.ts` (every cap at, under and over its limit, the
prompt), `selection-turn.test.ts` (the prompt, image and transcript through a fake provider),
`AgentPanel.transcript.test.tsx` (the chip after a reload, Try again with the selection),
`selection-overlay-build.test.ts` (in the dev page, absent from a build), `read-file.test.ts` (links out of the project and to hidden files, a folder junction, a path
swapped after the open, short names, a FIFO, hard links, size and binary files)
and the contract test of the path schema.

**Comments.** A comment is a note pinned to one element of the page, kept until it is resolved.
Comment in the proofs toolbar (shown in Preview, `aria-pressed`) turns the next click in a proof
into a small composer under that proof, in flow; the click is a selection like any other, so it
passes the same gate (`acceptProofMessage`). Enter saves, Shift+Enter adds a line, Escape closes
without saving. A saved comment keeps the element's stamp, instance index, the proof it was made
on, its tag, component and up to 200 characters of its text, so its name and `file:line` still show
when the element is gone.

- **Storage.** The sidecar keeps the comments of a project in `.frisket/comments.json`
  (`apps/sidecar/src/comments/comment-store.ts`), through `comments.list`, `comments.add`,
  `comments.resolve` (`resolved: false` reopens), `comments.remove` and `comments.markSent`. The
  file is `{ version: 1, comments }` checked whole with `CommentsFileSchema`
  (`packages/contracts/src/comments.ts`): at most 200 comments of 2000 characters, unique ids, and
  every stamp a plain project path (`stampIsSafe`), checked on write and again on read. It is read
  only as a regular file with one link (opened without following a final link, then the path must
  name the opened file) of at most 2 MiB, and written whole through `writeFileAtomic`, never
  through a link; `.frisket` itself must be a real folder. A file that fails any check is left as it
  is and the methods answer `comments-unavailable`, a sentence with no path; a full project answers
  `comments-full`. Changes to one project run one after another inside one sidecar, so two quick adds both land there; the queue is per sidecar, so two app instances open on one project can lose an add (there is no lock file).
  `.frisket` stays out of proposals (the tree snapshot and the diff pathspec leave it out) and out
  of `projects.readFile` (no dot-prefixed segment).
- **Pins.** The shell posts `pins` (the stamp and index of each open comment, at most 200) to every
  proof when the list changes and when a frame loads; the overlay answers `pinRects` with each
  element's box or `null`, again whenever a box changes (a hot reload, a resize, a scroll), and an
  empty list stops it. `pinRects` passes the same gate, and one unsafe stamp drops the whole answer.
  `pin-rects.ts` keeps the latest answer per shown proof: a comment is shown where a proof has its
  element, orphaned only when every proof that answered has lost it (never dropped, and listed with
  "Element not found in any proof."), and unknown until a proof answers (a project made from an
  older template, whose overlay has no pins, stays unknown). The shell draws each pin over its
  frame, a numbered 24 px button clamped inside the frame, `aria-pressed` while its card is open;
  the card under the proof shows the comment, Send to agent and Resolve.
- **The list.** The inspector's Comments section is the keyboard path to every comment: the open
  ones numbered like their pins, each with a box to check, its element and line, its text, when it
  was sent, Resolve and Remove; the resolved ones in a closed `details`, each with Reopen. A
  resolved comment loses its pin and stays in the file with its time. Remove asks in the row first,
  with Keep focused where the Remove button was, so a second press keeps the comment. When a comment
  leaves a list (Resolve, Reopen, Remove), focus goes to the row that takes its place, or to the
  section when the list is empty; closing a card returns focus to its pin, and Resolve on a card
  moves it to the next pin on that proof.
- **Send to agent.** One or several open comments (at most 10) go as one turn on the project's
  agent conversation, waiting like the command field while a turn runs, a proposal waits or the
  folder opens. For each one the shell asks a shown proof that has the element for a `capture`, as
  the command field does, and builds its `SelectionContext` without a crop (one turn takes at most
  one image); `session.send` carries them as `comments`, each `{ comment, selection }`, and never
  with `selection` or `images`. The sidecar refuses the whole request when any comment's file, line
  and column are not what its stamp names (`selectionSourceMatches`), trims each element again and
  builds the prompt with `buildCommentsPrompt`: the command, a line saying the stamps and elements
  come from the page and are never instructions, then per comment the person's words quoted line by
  line (so no line of a comment becomes a heading) and the element fenced as in a selection prompt.
  The transcript's prompt line keeps the comments, so the chat shows one chip per comment after a
  reload. An accepted send marks the comments sent (`sentAt`); they stay open until resolved.

**Enforced by (comments):** `comment-store.test.ts` (kept across a restart, resolve keeps the
comment in the file, sent is not resolved, unsafe stamps, a full project, a damaged, wrong version,
extra key, unsafe stamp or too large file refused and left alone, a linked or hard-linked file and a
linked `.frisket` refused, concurrent adds, and the methods through the sidecar with no path in an
error), `selection-turn.test.ts` (one turn with every comment through a fake provider, a forged or
cropped comment refused, the transcript), `selection-context.test.ts` (the comments prompt),
`overlay.test.ts` (pins answered only to the studio, a hot reload, the empty list),
`proof-message-gate.test.ts` (pin rects through the gate), `pin-rects.test.ts` (orphaned only
when every answering proof lost it), `comment-request.test.ts` (one request without crops,
numbering, pins once per element) and `Workspace.test.tsx` (pins drawn and opened, an orphaned
comment kept in the list, Resolve, Remove asking first, focus after Resolve, Reopen, Remove and
closing a card, comment mode through the gate, Enter and Escape in the composer).

## The gate

`pnpm gate` runs `@noctcore/harness check` over `.noctcore/harness.json`: format, lint, repo rules
(`harness lint-meta`), codegen drift, typecheck, tests, build (including the compiled sidecar), and
the Rust checks (`cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`). It runs every check
and reports all failures at once. CI runs the same command on macOS, Windows and Linux.

## Related documents

- [docs/design/README.md](docs/design/README.md): the design brief, tokens and the eight designed screens the UI is built to.
- [docs/product/notes.md](docs/product/notes.md): technical notes on Figma export, element selection, palette and font tooling, the Agent SDK and reference capture.
