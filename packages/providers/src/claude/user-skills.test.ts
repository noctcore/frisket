import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ClaudeProvider } from './claude-provider.ts';
import type { QueryFn } from './claude-session.ts';
import { prepareUserSkills, SKILL_LIMITS, userSkillsDir } from './user-skills.ts';
import type { Options, SDKMessage } from './sdk.ts';

let base: string;
let config: string;
let cache: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'frisket-skills-'));
  config = join(base, 'claude');
  cache = join(base, 'cache');
  mkdirSync(join(config, 'skills'), { recursive: true });
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

function skill(name: string, files: Record<string, string> = { 'SKILL.md': `# ${name}\n` }): void {
  for (const [file, content] of Object.entries(files)) {
    const path = join(config, 'skills', name, file);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, content);
  }
}

const prepare = (env: NodeJS.ProcessEnv = { CLAUDE_CONFIG_DIR: config }) =>
  prepareUserSkills({ env, cacheDir: cache });

describe('userSkillsDir', () => {
  it('uses CLAUDE_CONFIG_DIR when absolute, else the home folder, USERPROFILE on Windows', () => {
    const dirs = [
      userSkillsDir({ env: { CLAUDE_CONFIG_DIR: config }, platform: 'linux', home: '/h' }),
      userSkillsDir({ env: { CLAUDE_CONFIG_DIR: 'relative' }, platform: 'linux', home: '/h' }),
      userSkillsDir({ env: { USERPROFILE: '/u' }, platform: 'win32', home: '/h' }),
      userSkillsDir({ env: { USERPROFILE: '/u' }, platform: 'linux', home: '/h' }),
    ];
    expect(dirs).toEqual([
      join(config, 'skills'),
      join('/h', '.claude', 'skills'),
      join('/u', '.claude', 'skills'),
      join('/h', '.claude', 'skills'),
    ]);
  });
});

describe('prepareUserSkills', () => {
  it('returns null with no skills folder or no skill in it, and never writes then', () => {
    rmSync(join(config, 'skills'), { recursive: true });
    expect(prepare()).toBeNull();
    mkdirSync(join(config, 'skills', 'notes'), { recursive: true });
    writeFileSync(join(config, 'skills', 'notes', 'readme.md'), 'x');
    expect(prepare()).toBeNull();
    expect(existsSync(cache)).toBe(false);
  });

  it('copies only skill folders into a plugin that holds a manifest and skills, nothing else', () => {
    skill('taste', { 'SKILL.md': '# taste\n', 'refs/notes.md': 'notes' });
    writeFileSync(join(config, 'settings.json'), '{"hooks":{}}');
    writeFileSync(join(config, 'CLAUDE.md'), 'global');
    mkdirSync(join(config, 'plugins'));
    writeFileSync(join(config, 'skills', '.mcp.json'), '{}');
    skill('.hidden');
    const plugin = prepare();
    expect(plugin).not.toBeNull();
    const found = readdirSync(plugin ?? '', { recursive: true })
      .map(String)
      .sort();
    expect(found).toEqual(
      [
        '.claude-plugin',
        join('.claude-plugin', 'plugin.json'),
        'skills',
        join('skills', 'taste'),
        join('skills', 'taste', 'SKILL.md'),
        join('skills', 'taste', 'refs'),
        join('skills', 'taste', 'refs', 'notes.md'),
      ].sort(),
    );
    expect(readFileSync(join(plugin ?? '', 'skills', 'taste', 'SKILL.md'), 'utf8')).toBe(
      '# taste\n',
    );
  });

  it('reuses an unchanged copy and builds a new one when a skill changes', () => {
    skill('a');
    const first = prepare();
    expect(prepare()).toBe(first);
    skill('a', { 'SKILL.md': '# a changed and longer\n' });
    expect(prepare()).not.toBe(first);
    expect(existsSync(first ?? '')).toBe(true);
  });

  it('bounds the number of skills', () => {
    for (let i = 0; i < SKILL_LIMITS.skills + 5; i += 1) skill(`s${String(i).padStart(3, '0')}`);
    const plugin = prepare();
    expect(readdirSync(join(plugin ?? '', 'skills')).length).toBe(SKILL_LIMITS.skills);
  });

  it.skipIf(process.platform === 'win32')('skips a link inside a skill that leaves it', () => {
    skill('real');
    writeFileSync(join(base, 'secret.txt'), 'secret');
    symlinkSync(join(base, 'secret.txt'), join(config, 'skills', 'real', 'secret.txt'));
    const plugin = prepare();
    const found = readdirSync(join(plugin ?? '', 'skills'), { recursive: true }).map(String);
    expect(found.sort()).toEqual(['real', join('real', 'SKILL.md')].sort());
  });

  // 'junction' is ignored off Windows, where this is a plain directory link.
  describe.each(['dir', 'junction'] as const)('a top-level %s link', (kind) => {
    const link = (target: string, name: string): boolean => {
      try {
        symlinkSync(target, join(config, 'skills', name), kind);
        return true;
      } catch {
        return false; // a Windows machine that may not create links
      }
    };

    it('loads when it resolves inside the home folder, once per real folder', () => {
      const shared = join(base, 'home', '.agents', 'skills', 'taste');
      mkdirSync(shared, { recursive: true });
      writeFileSync(join(shared, 'SKILL.md'), '# taste');
      if (!link(shared, 'taste') || !link(shared, 'taste-again')) return;
      const plugin = prepareUserSkills({
        env: { CLAUDE_CONFIG_DIR: config },
        cacheDir: cache,
        home: join(base, 'home'),
      });
      const found = readdirSync(join(plugin ?? '', 'skills'), { recursive: true }).map(String);
      expect(found.sort()).toEqual(['taste', join('taste', 'SKILL.md')].sort());
    });

    it('is skipped when it resolves outside the home folder', () => {
      const elsewhere = join(base, 'elsewhere', 'taste');
      mkdirSync(elsewhere, { recursive: true });
      writeFileSync(join(elsewhere, 'SKILL.md'), '# taste');
      mkdirSync(join(base, 'home'));
      if (!link(elsewhere, 'taste')) return;
      skill('own');
      const plugin = prepareUserSkills({
        env: { CLAUDE_CONFIG_DIR: config },
        cacheDir: cache,
        home: join(base, 'home'),
      });
      const found = readdirSync(join(plugin ?? '', 'skills')).map(String);
      expect(found).toEqual(['own']);
    });

    it('does not let a link inside the linked skill reach out of it', () => {
      const shared = join(base, 'home', '.agents', 'skills', 'taste');
      mkdirSync(shared, { recursive: true });
      writeFileSync(join(shared, 'SKILL.md'), '# taste');
      mkdirSync(join(base, 'home', 'other'));
      writeFileSync(join(base, 'home', 'other', 'x.md'), 'x');
      try {
        symlinkSync(join(base, 'home', 'other'), join(shared, 'refs'), kind);
      } catch {
        return;
      }
      if (!link(shared, 'taste')) return;
      const plugin = prepareUserSkills({
        env: { CLAUDE_CONFIG_DIR: config },
        cacheDir: cache,
        home: join(base, 'home'),
      });
      const found = readdirSync(join(plugin ?? '', 'skills'), { recursive: true }).map(String);
      expect(found.sort()).toEqual(['taste', join('taste', 'SKILL.md')].sort());
    });
  });
});

describe('a session', () => {
  const SESSION = 's1';
  const done = [
    { type: 'system', subtype: 'init', session_id: SESSION },
    {
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: 'ok',
      session_id: SESSION,
      total_cost_usd: 0,
      usage: {
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    },
  ] as unknown as SDKMessage[];

  async function optionsOf(deps: { userSkillsCacheDir?: string }): Promise<Options> {
    const calls: Options[] = [];
    const query = ((params: { options?: Options }) => {
      calls.push(params.options ?? {});
      return (async function* () {
        await Promise.resolve();
        yield* done;
      })();
    }) as unknown as QueryFn;
    const provider = new ClaudeProvider({
      query,
      locate: () => '/bin/claude',
      runner: (_p, args) =>
        Promise.resolve({
          exitCode: 0,
          stdout: args[0] === '--version' ? '2.1.334' : '{"loggedIn":true}',
          stderr: '',
        }),
      env: { PATH: '/bin', CLAUDE_CONFIG_DIR: config },
      ...deps,
    });
    const session = await provider.startSession({ cwd: '/work' });
    await session.send({ text: 'hi' }).finished;
    await session.close();
    return calls[0] ?? {};
  }

  it('loads the skills plugin and no filesystem settings', async () => {
    skill('taste');
    const options = await optionsOf({ userSkillsCacheDir: cache });
    expect(options.settingSources).toEqual([]);
    expect(options.plugins).toEqual([
      { type: 'local', path: expect.stringContaining(cache) as string, skipMcpDiscovery: true },
    ]);
  });

  it('starts normally when there is no skills folder or no cache folder is given', async () => {
    rmSync(join(config, 'skills'), { recursive: true });
    const none = await optionsOf({ userSkillsCacheDir: cache });
    skill('taste');
    const noCache = await optionsOf({});
    expect([none.plugins, noCache.plugins]).toEqual([undefined, undefined]);
    expect([none.settingSources, noCache.settingSources]).toEqual([[], []]);
  });
});
