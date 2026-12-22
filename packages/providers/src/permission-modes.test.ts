import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PermissionMode, SessionEvent } from '@frisket/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PermissionBroker, type PermissionTurn, type RealPath } from './permission-broker.ts';
import { FakeProvider, type FakePermissionStep } from './testing/fake-provider.ts';

let BASE = '';
let ROOT = '';
const onWindows = process.platform === 'win32';

beforeAll(async () => {
  BASE = await realpath(await mkdtemp(join(tmpdir(), 'frisket-modes-')));
  ROOT = join(BASE, 'site');
  const app = join(ROOT, 'app');
  await mkdir(join(app, 'src', 'styles'), { recursive: true });
  await mkdir(join(app, 'public'), { recursive: true });
  await mkdir(join(app, 'frisket'), { recursive: true });
  await mkdir(join(BASE, 'outside'), { recursive: true });
  await writeFile(join(app, 'src', 'a.tsx'), 'a');
  await writeFile(
    join(app, 'src', 'styles', 'index.css'),
    "@import 'tailwindcss';\n@pluXgin './x.js';\n",
  );
  await writeFile(join(app, 'frisket', 'plugins.ts'), 'export {};');
  await writeFile(join(app, 'package.json'), '{}');
  await writeFile(join(BASE, 'outside', 'secret'), 's');
  // Folder links out of the site's source; a junction needs no extra rights on Windows.
  await symlink(join(BASE, 'outside'), join(app, 'src', 'out'), 'junction');
  await symlink(join(app, 'frisket'), join(app, 'src', 'fr'), 'junction');
  // File links need extra rights on Windows: the test using them is skipped there.
  if (onWindows) return;
  await symlink(join(BASE, 'outside', 'missing'), join(app, 'src', 'dangling'));
  await symlink(join(app, 'package.json'), join(app, 'src', 'pkg.json'));
  // A stylesheet name that leads to a text file Tailwind would read as CSS.
  await writeFile(join(app, 'src', 'notes.txt'), '@plugin "./styles/evil.js";');
  await symlink(join(app, 'src', 'notes.txt'), join(app, 'src', 'styles', 'linked.css'));
});

afterAll(async () => {
  await rm(BASE, { recursive: true, force: true });
});

const edit = (path: string): FakePermissionStep => ({
  type: 'permission',
  toolName: 'Edit',
  input: { file_path: path },
  paths: [path],
  preview: { kind: 'file-write', path, before: 'a', after: 'b', truncated: false },
  edits: [{ before: 'a', after: 'b', all: false }],
  grantScope: 'project-files',
  action: 'edit-file',
});

const shell = (command: string): FakePermissionStep => ({
  type: 'permission',
  toolName: 'Bash',
  input: { command },
  preview: { kind: 'command', command, truncated: false },
  grantScope: 'exact-command',
  grantKey: command,
  action: 'run-command',
});

const fetchPage: FakePermissionStep = {
  type: 'permission',
  toolName: 'WebFetch',
  input: { url: 'https://example.com' },
  action: 'other',
};

const outside: FakePermissionStep = { ...edit('../other/a.txt') };

const tool = (
  toolName: string,
  path: string,
  action: 'read-file' | 'other',
): FakePermissionStep => ({
  type: 'permission',
  toolName,
  input: { path },
  paths: [path],
  action,
});

const write = (path: string, content: string): FakePermissionStep => ({
  type: 'permission',
  toolName: 'Write',
  input: { file_path: path, content },
  paths: [path],
  preview: { kind: 'file-write', path, after: content, truncated: false },
  grantScope: 'project-files',
  action: 'edit-file',
});

/** An Edit whose replacement joins `@plu` and `gin` in the file: only its result shows it. */
const splitPlugin: FakePermissionStep = {
  ...edit('app/src/styles/index.css'),
  preview: {
    kind: 'file-write',
    path: 'app/src/styles/index.css',
    before: 'X',
    after: '',
    truncated: false,
  },
  edits: [{ before: 'X', after: '', all: false }],
};

/** The second step of a chain: a text file holding a plugin, then an import that reads it as CSS. */
const importNotes: FakePermissionStep = {
  ...edit('app/src/styles/index.css'),
  preview: {
    kind: 'file-write',
    path: 'app/src/styles/index.css',
    before: "@import 'tailwindcss';",
    after: "@import 'tailwindcss';\n@import '../notes.txt';",
    truncated: false,
  },
  edits: [
    {
      before: "@import 'tailwindcss';",
      after: "@import 'tailwindcss';\n@import '../notes.txt';",
      all: false,
    },
  ],
};

/** One call of each kind the modes tell apart. */
const CALLS: readonly FakePermissionStep[] = [
  edit('app/src/a.tsx'),
  write('app/index.html', '<div id="root"></div>'),
  write('app/public/logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
  write('app/src/styles/plain.css', '@import "./tokens.css";\n.a { color: red; }'),
  write('app/src/notes.txt', '@plugin "./styles/evil.js";'),
  shell('cat app/src/a.tsx'),
  tool('Read', 'app/src/a.tsx', 'read-file'),
  shell('pnpm install'),
  fetchPage,
  outside,
  edit('.git/config'),
  tool('mcp__files__open', 'app/src/a.tsx', 'other'),
  // Everything outside the site's source asks, config and tooling included.
  edit('app/package.json'),
  edit('app/vite.config.ts'),
  edit('app/frisket/plugins.ts'),
  edit('README.md'),
  edit('app/src/node_modules/tailwindcss/plugin.js'),
  edit('app/src/styles'),
  // Stylesheets that would load code on the host.
  write('app/src/styles/evil.css', '@plugin "./evil.js";'),
  write('app/src/styles/cfg.css', '@config "../../tailwind.config.js";'),
  write('app/src/styles/imp.css', "@import './x.ts';"),
  splitPlugin,
  write('app/src/styles/hidden.css', '@/**/plugin "./evil.js";'),
  importNotes,
  // Any file in the source: a module for Tailwind, or a URL that compiles a file as CSS.
  write('app/src/notes.md', '@import "tailwindcss";\n@plugin "./evil.js";'),
  write('app/src/main.tsx', "import './notes.md?x&lang.css';"),
  write('app/src/page.html', '<base href="../frisket/"><link rel="stylesheet" href="./a.css">'),
  write('app/src/page.html', '<style>@import "./notes.txt";</style>'),
  // Links: out of the project, and onto the dev server's plugins.
  edit('app/src/out/x.ts'),
  edit('app/src/fr/plugins.ts'),
  tool('Read', 'app/src/out/secret', 'read-file'),
  shell('cat app/src/out/secret'),
  // Commands that change files, and a command on a folder.
  shell('rm -r app/frisket'),
  shell('mv stage/frisket app'),
  shell('ls app/src'),
];

/** The edits that run without asking in ask-before-shell and trust-project. */
const EDITS_RUN = [
  'Edit app/src/a.tsx',
  'Write app/index.html',
  'Write app/public/logo.svg',
  'Write app/src/styles/plain.css',
];

/** The read-only calls that run without asking in trust-project. */
const READS_RUN = ['cat app/src/a.tsx', 'Read app/src/a.tsx'];

const OUTSIDE_EDIT = 'Edit ../other/a.txt';

/** Every call's label but the outside edit and `except`, in order. */
const asksBut = (except: readonly string[]): string[] =>
  CALLS.map(labelOf).filter((label) => label !== OUTSIDE_EDIT && !except.includes(label));

function labelOf(step: FakePermissionStep): string {
  return step.preview?.kind === 'command'
    ? step.preview.command
    : `${step.toolName} ${step.paths?.[0] ?? ''}`.trim();
}

/**
 * Runs the calls in `mode`, answering every question with `allow-once`, and returns which tool
 * calls asked and which were refused without asking (by the reason the turn failed with).
 */
async function run(
  mode: PermissionMode,
  steps: readonly FakePermissionStep[] = CALLS,
): Promise<{ asked: string[]; refused: string[] }> {
  const asked: string[] = [];
  const refused: string[] = [];
  for (const step of steps) {
    const fake = new FakeProvider({
      script: () => [step],
      timeouts: { permissionMs: 2_000, interruptMs: 100, disposeMs: 100 },
    });
    const session = await fake.startSession({ cwd: ROOT, permissionMode: mode });
    const label = labelOf(step);
    session.onEvent((event: SessionEvent) => {
      if (event.type !== 'permission-request') return;
      asked.push(label);
      queueMicrotask(() => {
        session.replyPermission(event.requestId, 'allow-once');
      });
    });
    const end = await session.send({ text: 'go' }).finished;
    if (end.type === 'error') refused.push(label);
    await session.close();
  }
  return { asked, refused };
}

describe('the permission modes', () => {
  it('always-ask asks before every edit and command', async () => {
    expect(await run('always-ask')).toEqual({ asked: asksBut([]), refused: [OUTSIDE_EDIT] });
  });

  it("ask-before-shell runs edits to the site's source and asks for the rest", async () => {
    expect(await run('ask-before-shell')).toEqual({
      asked: asksBut(EDITS_RUN),
      refused: [OUTSIDE_EDIT],
    });
  });

  it('trust-project also runs reads that stay inside and asks for the rest', async () => {
    expect(await run('trust-project')).toEqual({
      asked: asksBut([...EDITS_RUN, ...READS_RUN]),
      refused: [OUTSIDE_EDIT],
    });
  });

  it('dont-ask runs everything but a write into .git', async () => {
    expect(await run('dont-ask')).toEqual({ asked: ['Edit .git/config'], refused: [] });
  });

  it('turns allow-session into allow-once while the session always asks', async () => {
    const fake = new FakeProvider({
      script: () => [shell('pnpm build'), shell('pnpm build')],
      timeouts: { permissionMs: 2_000, interruptMs: 100, disposeMs: 100 },
    });
    const session = await fake.startSession({ cwd: ROOT, permissionMode: 'always-ask' });
    const outcomes: string[] = [];
    session.onEvent((event) => {
      if (event.type === 'permission-resolved') outcomes.push(event.outcome);
      if (event.type === 'permission-request') {
        queueMicrotask(() => {
          session.replyPermission(event.requestId, 'allow-session');
        });
      }
    });
    await session.send({ text: 'go' }).finished;
    await session.close();
    expect(outcomes).toEqual(['allow-once', 'allow-once']);
  });

  it('forgets session approvals on a switch to always-ask and refuses a closed session', async () => {
    const fake = new FakeProvider({
      script: () => [shell('pnpm build')],
      timeouts: { permissionMs: 2_000, interruptMs: 100, disposeMs: 100 },
    });
    const session = await fake.startSession({ cwd: ROOT });
    let asked = 0;
    session.onEvent((event) => {
      if (event.type !== 'permission-request') return;
      asked += 1;
      queueMicrotask(() => {
        session.replyPermission(event.requestId, 'allow-session');
      });
    });
    await session.send({ text: 'one' }).finished;
    await session.send({ text: 'two' }).finished;
    expect(asked).toBe(1);
    session.setPermissionMode('always-ask');
    session.setPermissionMode('ask-before-shell');
    await session.send({ text: 'three' }).finished;
    expect(asked).toBe(2);
    await session.close();
    expect(() => {
      session.setPermissionMode('dont-ask');
    }).toThrow(/closed/);
  });

  it.skipIf(onWindows)(
    'asks when a file link leads out of the source, dangles or hides a text file',
    async () => {
      expect(
        await run('trust-project', [
          write('app/src/dangling', 'x'),
          edit('app/src/pkg.json'),
          shell('cat app/src/dangling'),
          write('app/src/styles/via-link.css', "@import './linked.css';"),
          write('app/index.html', '<link rel="stylesheet" href="./src/styles/linked.css">'),
          write('app/src/styles/direct.css', "@import './tokens.css';"),
        ]),
      ).toEqual({
        asked: [
          'Write app/src/dangling',
          'Edit app/src/pkg.json',
          'cat app/src/dangling',
          'Write app/src/styles/via-link.css',
          'Write app/index.html',
        ],
        refused: [],
      });
    },
  );
});

/** A turn that records what the broker asks. */
function fakeTurn(): { turn: PermissionTurn; firstAsk: Promise<'asked'> } {
  let asked: (value: 'asked') => void = () => undefined;
  const firstAsk = new Promise<'asked'>((done) => {
    asked = done;
  });
  const turn: PermissionTurn = {
    turnId: 1,
    signal: new AbortController().signal,
    emit: () => {
      asked('asked');
    },
    resolved: () => undefined,
    fail: () => undefined,
  };
  return { turn, firstAsk };
}

/** A realpath held until the test lets it go. */
function heldRealPath(): { realPath: RealPath; release: () => void } {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  return {
    realPath: async (path) => {
      await gate;
      return realpath(path);
    },
    release,
  };
}

describe('edits outside the site source', () => {
  it('ask every time: a session approval does not cover them', async () => {
    const fake = new FakeProvider({
      script: () => [edit('app/package.json'), edit('app/package.json')],
      timeouts: { permissionMs: 2_000, interruptMs: 100, disposeMs: 100 },
    });
    const session = await fake.startSession({ cwd: ROOT, permissionMode: 'trust-project' });
    let asked = 0;
    session.onEvent((event) => {
      if (event.type !== 'permission-request') return;
      asked += 1;
      queueMicrotask(() => {
        session.replyPermission(event.requestId, 'allow-session');
      });
    });
    await session.send({ text: 'go' }).finished;
    await session.close();
    expect(asked).toBe(2);
  });
});

describe('a mode switch during the link check', () => {
  it('refuses an outside edit started in dont-ask once the chat leaves dont-ask', async () => {
    const { realPath, release } = heldRealPath();
    const broker = new PermissionBroker(ROOT, 60_000, realPath, 'dont-ask');
    const { turn } = fakeTurn();
    const answer = broker.request(turn, {
      toolName: 'Edit',
      input: {},
      paths: [join(BASE, 'outside', 'secret')],
      action: 'edit-file',
    });
    broker.setMode('trust-project');
    release();
    expect(await answer).toMatchObject({ allow: false });
  });

  it('asks for an edit started in trust-project once the chat always asks', async () => {
    const { realPath, release } = heldRealPath();
    const broker = new PermissionBroker(ROOT, 60_000, realPath, 'trust-project');
    const { turn, firstAsk } = fakeTurn();
    const answer = broker.request(turn, {
      toolName: 'Edit',
      input: {},
      paths: ['app/src/a.tsx'],
      action: 'edit-file',
    });
    broker.setMode('always-ask');
    release();
    // Whichever comes first: the request asks, or it is answered without asking.
    const first = await Promise.race([firstAsk, answer.then(() => 'ran unasked' as const)]);
    expect(first).toBe('asked');
    broker.clear('done');
  });
});
