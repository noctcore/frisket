import type { RequestEnvelope, SidecarOutbound } from './protocol.ts';

/** A whole 1 x 1 PNG, as base64. */
const ONE_PIXEL_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/**
 * Representative wire messages. The TypeScript tests parse each one with zod, and the codegen
 * writes them to a fixture the Rust tests deserialize and re-serialize, so both sides are held to
 * the same bytes. Test and codegen data only: not exported from the package entry.
 */
export const WIRE_SAMPLES: {
  readonly requests: readonly RequestEnvelope[];
  readonly outbound: readonly SidecarOutbound[];
} = {
  requests: [
    { v: 1, kind: 'request', id: 'r1', method: 'providers.detect', params: {} },
    {
      v: 1,
      kind: 'request',
      id: 'r1b',
      method: 'providers.detect',
      params: { providerId: 'claude', candidateGrantId: '0b9d3a52-6a3e-4f43-9a51-3f8e2b7c1d10' },
    },
    {
      v: 1,
      kind: 'request',
      id: 'r2',
      method: 'session.start',
      params: { providerId: 'claude', cwd: '/tmp/project' },
    },
    {
      v: 1,
      kind: 'request',
      id: 'r3',
      method: 'session.send',
      params: {
        sessionId: 's1',
        text: 'Make this bolder',
        selection: {
          stamp: 'src/sections/Hero.tsx:42:7',
          file: 'app/src/sections/Hero.tsx',
          line: 42,
          column: 7,
          tag: 'a',
          component: null,
          text: 'Open an account',
          html: '<a href="#next">Open an account</a>',
          styles: [{ name: 'font-weight', value: '500' }],
          crop: { image: 1, width: 1, height: 1, thumbnail: null },
          cropNote: null,
          trimmed: [],
        },
        images: [{ mediaType: 'image/png', data: ONE_PIXEL_PNG }],
      },
    },
    {
      v: 1,
      kind: 'request',
      id: 'r3c',
      method: 'session.send',
      params: {
        sessionId: 's1',
        text: 'Make the changes these comments ask for.',
        comments: [
          {
            comment: 'Two bars read as a pause icon.\nTry three.',
            selection: {
              stamp: 'src/sections/Header.tsx:18:9',
              file: 'app/src/sections/Header.tsx',
              line: 18,
              column: 9,
              tag: 'button',
              component: null,
              text: '',
              html: null,
              styles: [],
              crop: null,
              cropNote: 'Sent from a comment, so no crop was taken.',
              trimmed: [],
            },
          },
        ],
      },
    },
    {
      v: 1,
      kind: 'request',
      id: 'c1',
      method: 'comments.add',
      params: {
        projectId: 'ledgerly-4f2a',
        element: {
          stamp: 'src/sections/Header.tsx:18:9',
          index: 0,
          device: 'tablet',
          tag: 'button',
          component: null,
          text: '',
        },
        text: 'Two bars read as a pause icon.',
      },
    },
    {
      v: 1,
      kind: 'request',
      id: 'c2',
      method: 'comments.resolve',
      params: { projectId: 'ledgerly-4f2a', commentId: '0b9d3a52-6a3e-4f43', resolved: true },
    },
    {
      v: 1,
      kind: 'request',
      id: 'r4',
      method: 'settings.update',
      params: { theme: 'dark', claudePath: null },
    },
    {
      v: 1,
      kind: 'request',
      id: 'r4b',
      method: 'settings.update',
      params: { projectsFolder: { grantId: '5f1c2e9a-8b47-4d6e-a3f0-2c9b8d7e6a51' } },
    },
    {
      v: 1,
      kind: 'request',
      id: 'd1',
      method: 'devserver.start',
      params: { projectId: 'ledgerly-4f2a' },
    },
    {
      v: 1,
      kind: 'request',
      id: 'g1',
      method: 'grants.issue',
      params: { kind: 'project-location', path: 'C:\\Users\\me\\Sites\\Ledgerly' },
    },
    {
      v: 1,
      kind: 'request',
      id: 'r6',
      method: 'projects.create',
      params: { name: 'Ledgerly', templateId: 'landing', location: { kind: 'default' } },
    },
    {
      v: 1,
      kind: 'request',
      id: 'r10',
      method: 'session.permission-reply',
      params: { sessionId: 's1', requestId: 'p1', decision: 'deny', reason: 'not now' },
    },
    {
      v: 1,
      kind: 'request',
      id: 'r11',
      method: 'session.setPermissionMode',
      params: { sessionId: 's1', mode: 'dont-ask' },
    },
    {
      v: 1,
      kind: 'request',
      id: 'r12',
      method: 'session.setModel',
      params: { sessionId: 's1', model: 'claude-sonnet-4-5' },
    },
    {
      v: 1,
      kind: 'request',
      id: 'r13',
      method: 'session.setModel',
      params: { sessionId: 's1', model: null },
    },
    {
      v: 1,
      kind: 'request',
      id: 'r7',
      method: 'projects.create',
      params: {
        name: 'Ledgerly',
        templateId: 'landing',
        location: { kind: 'picked', grantId: '9a7e4c2b-1d3f-4b5a-8c6e-0f2d4b6a8c1e' },
      },
    },
  ],
  outbound: [
    {
      v: 1,
      kind: 'event',
      event: { type: 'sidecar.ready', protocolVersion: 1, sidecarVersion: '0.0.0' },
    },
    {
      v: 1,
      kind: 'response',
      id: 'r1',
      result: {
        providers: [
          {
            providerId: 'claude',
            displayName: 'Claude',
            installed: true,
            executablePath: '/usr/local/bin/claude',
            version: '2.1.334',
            auth: 'logged-in',
            authMethod: 'claude.ai',
            problems: [],
            pathOverrideIssue: 'not-executable',
          },
        ],
      },
    },
    {
      v: 1,
      kind: 'response',
      id: 'r5',
      result: {
        settings: {
          version: 3,
          projectsFolder: 'C:\\Users\\me\\Frisket',
          defaultProviderId: 'claude',
          defaultModel: null,
          permissionMode: 'ask-before-shell',
          proposalMode: 'propose-first',
          allowApiKey: false,
          theme: 'system',
          claudePath: null,
          onboarded: true,
          onboardingStep: 'figma',
        },
        recovery: null,
      },
    },
    {
      v: 1,
      kind: 'response',
      id: 'r7',
      result: {
        projects: [
          {
            status: 'available',
            id: 'ledgerly',
            name: 'Ledgerly',
            rootPath: '\\\\nas\\share\\Frisket\\ledgerly',
            stage: 'direction',
            createdAt: '2026-12-01T10:00:00.000Z',
            updatedAt: '2026-12-02T14:30:00.000Z',
            lastOpenedAt: '2026-12-03T09:00:00.000Z',
          },
          {
            status: 'unavailable',
            id: 'old-site',
            name: 'Old site',
            rootPath: '/Users/me/Frisket/old-site',
            lastOpenedAt: '2026-11-20T09:00:00.000Z',
            reason: 'folder-missing',
            message: 'the folder is gone or was moved',
          },
        ],
      },
    },
    {
      v: 1,
      kind: 'error',
      id: 'r8',
      error: {
        code: 'project-error',
        message: 'no projects folder is set',
        projectCode: 'projects-folder-unset',
      },
    },
    {
      v: 1,
      kind: 'error',
      id: 'r9',
      error: {
        code: 'settings-error',
        message: 'the settings file could not be backed up',
        settingsCode: 'settings-file-blocked',
      },
    },
    {
      v: 1,
      kind: 'response',
      id: 'g1',
      result: {
        grantId: '9a7e4c2b-1d3f-4b5a-8c6e-0f2d4b6a8c1e',
        expiresAt: '2026-12-04T10:05:00.000Z',
      },
    },
    {
      v: 1,
      kind: 'error',
      id: 'r7',
      error: {
        code: 'grant-invalid',
        message: 'The folder choice expired. Pick the folder again.',
      },
    },
    {
      v: 1,
      kind: 'error',
      id: null,
      error: { code: 'parse-error', message: 'line is not JSON' },
    },
    {
      v: 1,
      kind: 'error',
      id: 'r3',
      error: { code: 'provider-error', message: 'session busy', providerCode: 'session-busy' },
    },
    {
      v: 1,
      kind: 'event',
      event: {
        type: 'session.event',
        event: { type: 'text', sessionId: 's1', turnId: 1, text: 'Hello' },
      },
    },
    {
      v: 1,
      kind: 'event',
      event: {
        type: 'devserver.log',
        projectId: 'ledgerly-4f2a',
        phase: 'server',
        stream: 'stdout',
        line: '  Local:   http://127.0.0.1:51234/',
      },
    },
    {
      v: 1,
      kind: 'event',
      event: {
        type: 'devserver.status',
        status: {
          projectId: 'ledgerly-4f2a',
          state: 'failed',
          url: 'http://127.0.0.1:51234/',
          port: 51234,
          restarts: 3,
          packageManager: 'corepack',
          failure: {
            code: 'crashed',
            message: 'the dev server kept crashing',
            lastLines: [
              "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'vite' imported from the app",
              'the dev server exited (code 1)',
            ],
          },
        },
      },
    },
    {
      v: 1,
      kind: 'event',
      event: {
        type: 'proposals.changed',
        projectId: 'ledgerly-4f2a',
        prompt: 'Make the hero button 48 px tall on phones',
        appliedCommit: '3f2c9a1e8b7d6c5f4a3b2c1d0e9f8a7b6c5d4e3f',
      },
    },
    {
      v: 1,
      kind: 'event',
      event: {
        type: 'proposals.changed',
        projectId: 'ledgerly-4f2a',
        prompt: 'Make the hero button 48 px tall on phones',
        applyError: 'Apply was refused: src/App.tsx was committed after the turn',
      },
    },
    {
      v: 1,
      kind: 'response',
      id: 'd1',
      result: {
        status: {
          projectId: 'ledgerly-4f2a',
          state: 'installing',
          url: null,
          port: null,
          restarts: 0,
          packageManager: 'pnpm',
          failure: null,
        },
      },
    },
    {
      v: 1,
      kind: 'event',
      event: {
        type: 'session.event',
        event: {
          type: 'tool-use',
          sessionId: 's1',
          turnId: 1,
          toolUseId: 't1',
          toolName: 'Write',
          input: { file_path: 'index.html', content: '<h1>Hi</h1>' },
        },
      },
    },
    {
      v: 1,
      kind: 'event',
      event: {
        type: 'session.event',
        event: {
          type: 'permission-request',
          sessionId: 's1',
          turnId: 1,
          requestId: 'p1',
          toolName: 'Bash',
          inputSummary: '{"command":"ls"}',
          projectPath: '/tmp/project',
        },
      },
    },
    {
      v: 1,
      kind: 'event',
      event: {
        type: 'session.event',
        event: {
          type: 'permission-request',
          sessionId: 's1',
          turnId: 1,
          requestId: 'p2',
          toolName: 'Edit',
          inputSummary: '{"file_path":"index.html"}',
          projectPath: '/tmp/project',
          timeoutMs: 120000,
          preview: {
            kind: 'file-write',
            path: 'index.html',
            before: '<h1>Hi</h1>',
            after: '<h1>Hello</h1>',
            truncated: false,
            fullLength: 25,
            replaceAll: true,
          },
          grantScope: 'project-files',
          canAllowSession: true,
        },
      },
    },
    {
      v: 1,
      kind: 'event',
      event: {
        type: 'session.event',
        event: {
          type: 'permission-resolved',
          sessionId: 's1',
          turnId: 1,
          requestId: 'p2',
          outcome: 'timed-out',
        },
      },
    },
    {
      v: 1,
      kind: 'event',
      event: {
        type: 'session.event',
        event: {
          type: 'usage',
          sessionId: 's1',
          turnId: 1,
          inputTokens: 10,
          outputTokens: 20,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costUsd: 0.0012,
        },
      },
    },
    {
      v: 1,
      kind: 'event',
      event: {
        type: 'session.event',
        event: {
          type: 'done',
          sessionId: 's1',
          turnId: 1,
          reason: 'completed',
          result: 'Hello',
          durationMs: 1200,
        },
      },
    },
  ],
};
