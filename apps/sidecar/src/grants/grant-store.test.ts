import { describe, expect, it } from 'vitest';

import { createGrantStore, GRANT_TTL_MS, GrantError, MAX_OPEN_GRANTS } from './grant-store.ts';

function store(start = Date.parse('2026-12-04T10:00:00.000Z')) {
  let clock = start;
  const grants = createGrantStore({ now: () => new Date(clock) });
  return {
    grants,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

const problemOf = (run: () => unknown): string => {
  try {
    run();
    return 'accepted';
  } catch (error) {
    if (error instanceof GrantError) return error.problem;
    throw error;
  }
};

describe('createGrantStore', () => {
  it('issues unguessable ids with the expiry time', () => {
    const { grants } = store();
    const a = grants.issue('project-location', '/a');
    const b = grants.issue('project-location', '/a');
    expect(a.grantId).not.toBe(b.grantId);
    expect(a.grantId).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.expiresAt).toBe(
      new Date(Date.parse('2026-12-04T10:00:00.000Z') + GRANT_TTL_MS).toISOString(),
    );
  });

  it('peeks without using the grant up, and consumes once', () => {
    const { grants } = store();
    const { grantId } = grants.issue('claude-cli', '/opt/claude');
    expect(grants.peek(grantId, 'claude-cli')).toBe('/opt/claude');
    expect(grants.peek(grantId, 'claude-cli')).toBe('/opt/claude');
    expect(grants.consume(grantId, 'claude-cli')).toBe('/opt/claude');
    expect(problemOf(() => grants.consume(grantId, 'claude-cli'))).toBe('unknown');
    expect(problemOf(() => grants.peek(grantId, 'claude-cli'))).toBe('unknown');
  });

  it('works until the last moment and expires at the deadline', () => {
    const { grants, advance } = store();
    const first = grants.issue('projects-folder', '/f').grantId;
    const second = grants.issue('projects-folder', '/f').grantId;
    advance(GRANT_TTL_MS - 1);
    expect(grants.peek(first, 'projects-folder')).toBe('/f');
    advance(1);
    expect(problemOf(() => grants.consume(first, 'projects-folder'))).toBe('expired');
    expect(problemOf(() => grants.consume(second, 'projects-folder'))).toBe('expired');
  });

  it('refuses another kind and burns the grant', () => {
    const { grants } = store();
    const { grantId } = grants.issue('project-location', '/bin');
    expect(problemOf(() => grants.peek(grantId, 'claude-cli'))).toBe('wrong-kind');
    expect(problemOf(() => grants.consume(grantId, 'project-location'))).toBe('unknown');
  });

  it('keeps at most the newest grants', () => {
    const { grants } = store();
    const ids = Array.from(
      { length: MAX_OPEN_GRANTS + 1 },
      (_, index) => grants.issue('project-location', `/p${String(index)}`).grantId,
    );
    expect(problemOf(() => grants.peek(ids[0] ?? '', 'project-location'))).toBe('unknown');
    expect(grants.peek(ids[MAX_OPEN_GRANTS] ?? '', 'project-location')).toBe(
      `/p${String(MAX_OPEN_GRANTS)}`,
    );
    expect(grants.peek(ids[1] ?? '', 'project-location')).toBe('/p1');
  });

  it('never puts the path in an error message', () => {
    const { grants } = store();
    const { grantId } = grants.issue('project-location', '/Users/someone/secret');
    let message = '';
    try {
      grants.consume(grantId, 'claude-cli');
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain('GrantError');
    expect(message).not.toContain('/Users/someone');
  });
});
