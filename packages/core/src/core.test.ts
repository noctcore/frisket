import { describe, expect, it } from 'vitest';

import { gateChecks, nextStage, type Skill, summarizeGate, wcagMinContrast } from './index.ts';

describe('summarizeGate', () => {
  it('counts each status and blocks on any failure', () => {
    const summary = summarizeGate([
      { checkId: 'contrast', status: 'pass', message: 'ok' },
      { checkId: 'targets', status: 'warn', message: 'small' },
      { checkId: 'alt', status: 'fail', message: 'missing alt' },
    ]);
    expect(summary).toEqual({ passed: 1, warned: 1, failed: 1, blocked: true });
  });

  it('does not block on warnings alone', () => {
    const summary = summarizeGate([{ checkId: 'targets', status: 'warn', message: 'small' }]);
    expect(summary.blocked).toBe(false);
  });
});

describe('nextStage', () => {
  it('walks the stages in order and stops at export', () => {
    expect(nextStage('references')).toBe('direction');
    expect(nextStage('export')).toBeNull();
  });
});

describe('gateChecks', () => {
  it('keeps only enabled gate checks', () => {
    const skills: Skill[] = [
      { id: 'a', name: 'A', kind: 'gate-check', description: '', enabled: true },
      { id: 'b', name: 'B', kind: 'gate-check', description: '', enabled: false },
      { id: 'c', name: 'C', kind: 'craft', description: '', enabled: true },
    ];
    expect(gateChecks(skills).map((skill) => skill.id)).toEqual(['a']);
  });
});

describe('wcagMinContrast', () => {
  it('maps the level to its ratio', () => {
    expect(wcagMinContrast('AA')).toBe(4.5);
    expect(wcagMinContrast('AAA')).toBe(7);
  });
});
