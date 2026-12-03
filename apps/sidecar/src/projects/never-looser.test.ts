import * as contracts from '@frisket/contracts';
import * as core from '@frisket/core';
import { describe, expect, it } from 'vitest';

/**
 * Core may be stricter than the contract schema (a blank name, an update before the creation)
 * but never looser: whatever core accepts, `ProjectManifestSchema` must accept too. The cases are
 * generated from a fixed seed so a failure reproduces, and mix valid values with near misses for
 * every field, so a rule core forgets shows up as a red case instead of a manifest the sidecar
 * later refuses to read.
 */

/** A small seeded generator (mulberry32), so every run sees the same cases. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const T = '2026-12-03T09:00:00.000Z';
const NASTY = ['/', '\\', '.', ' ', '​', '‮', '﻿', '\uD83D', '\u0085', 'é', 'A', '_'];

function cases(count: number) {
  const next = random(0x5eed);
  const pick = <V>(values: readonly V[]): V => values[Math.floor(next() * values.length)] as V;
  const int = (min: number, max: number): number => min + Math.floor(next() * (max - min + 1));
  const pad = (value: number, width = 2): string => String(value).padStart(width, '0');

  const word = (alphabet: string, maxLength: number): string => {
    let out = '';
    const length = int(0, maxLength);
    for (let index = 0; index < length; index += 1) {
      out += next() < 0.08 ? pick(NASTY) : (alphabet[int(0, alphabet.length - 1)] ?? 'a');
    }
    return out;
  };
  const lower = 'abcdefghijklmnopqrstuvwxyz0123456789-_';
  const mixed = `${lower}ABCDEFGHIJKLMNOPQRSTUVWXYZ`;

  const timestamp = (): string => {
    const date = `${pad(int(1999, 2030), 4)}-${pad(int(0, 13))}-${pad(int(0, 32))}`;
    const time = `${pad(int(0, 25))}:${pad(int(0, 61))}:${pad(int(0, 61))}`;
    const fraction = next() < 0.5 ? '' : `.${'1234567890123'.slice(0, int(1, 12))}`;
    return `${date}T${time}${fraction}${pick(['Z', 'Z', 'Z', '+01:00', ''])}`;
  };
  /** Mostly a valid value, sometimes a near miss, so whole manifests pass often enough. */
  const often = <V>(valid: V, misses: readonly V[]): V => (next() < 0.88 ? valid : pick(misses));

  const device = (id: string): Record<string, unknown> => ({
    id: often(id, [word(lower, 34), 'Phone', '', 'd'.repeat(32), 'd'.repeat(33)]),
    label: often('Mobile', [' ', word(mixed, 42), 'x'.repeat(40), 'x'.repeat(41)]),
    width: often(int(1, 10_000), [0, 10_001, 1.5, int(1, 12_000)]),
    height: often(844, [0, -1, 10_001, int(1, 12_000)]),
    ...(next() < 0.04 ? { color: 'red' } : {}),
  });

  return Array.from({ length: count }, () => ({
    version: 1,
    id: often('p1', [word(mixed, 66), 'a/b', '', 'p'.repeat(64), 'p'.repeat(65)]),
    name: often(word(mixed, 30) || 'x', [
      ` ${word(mixed, 10)}`,
      word(mixed, 122),
      '',
      'n'.repeat(120),
      'n'.repeat(121),
    ]),
    createdAt: often('2026-01-01T00:00:00.000Z', [timestamp(), timestamp()]),
    updatedAt: often(T, [timestamp(), timestamp()]),
    stage: often('design', ['shipping']),
    providerId: often('claude', [
      word(lower, 34),
      'Bad Provider',
      '',
      'c'.repeat(32),
      'c'.repeat(33),
    ]),
    sessionId: often(pick([null, '8f2c6f0e-4c1b']), [
      word(mixed, 130),
      '',
      's'.repeat(128),
      's'.repeat(129),
    ]),
    templateId: often('vite-react', ['', word(lower, 66), 'Vite', 't'.repeat(64), 't'.repeat(65)]),
    devices: often([device('mobile'), device('tablet')], [[], [device('a'), device('a')]]),
    ...(next() < 0.03 ? { extra: true } : {}),
  })) as unknown as core.ProjectManifest[];
}

/** The cases a review found core accepting while the contract refused them. */
const REVIEW_CASES: {
  label: string;
  change: Partial<Record<keyof core.ProjectManifest, unknown>>;
}[] = [
  { label: 'February 30', change: { createdAt: '2026-02-30T00:00:00Z' } },
  { label: 'February 29 in 2025', change: { createdAt: '2025-02-29T00:00:00Z' } },
  { label: 'hour 24', change: { createdAt: '2026-01-01T24:00:00Z' } },
  {
    label: 'a device with an extra key',
    change: { devices: [{ id: 'a', label: 'A', width: 1, height: 1, color: 'red' }] },
  },
];

const BASE: core.ProjectManifest = {
  version: 1,
  id: 'p1',
  name: 'Probe',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: T,
  stage: 'references',
  providerId: 'claude',
  sessionId: null,
  templateId: 'vite-react',
  devices: [{ id: 'mobile', label: 'Mobile', width: 390, height: 844 }],
};

const contractAccepts = (value: unknown): boolean =>
  contracts.ProjectManifestSchema.safeParse(value).success;

describe('core is never looser than the contract', () => {
  it.each([
    ['a 64 character id', { id: 'p'.repeat(64) }, true],
    ['a 65 character id', { id: 'p'.repeat(65) }, false],
    ['a 120 character name', { name: 'n'.repeat(120) }, true],
    ['a 121 character name', { name: 'n'.repeat(121) }, false],
    ['a 32 character provider id', { providerId: 'c'.repeat(32) }, true],
    ['a 128 character session id', { sessionId: 's'.repeat(128) }, true],
    ['a 129 character session id', { sessionId: 's'.repeat(129) }, false],
    ['a 64 character template id', { templateId: 't'.repeat(64) }, true],
    ['a 65 character template id', { templateId: 't'.repeat(65) }, false],
    [
      'a 32 character device id',
      { devices: [{ id: 'd'.repeat(32), label: 'A', width: 1, height: 1 }] },
      true,
    ],
    [
      'a 33 character device id',
      { devices: [{ id: 'd'.repeat(33), label: 'A', width: 1, height: 1 }] },
      false,
    ],
    [
      'a 40 character label',
      { devices: [{ id: 'a', label: 'x'.repeat(40), width: 1, height: 1 }] },
      true,
    ],
    [
      'a 41 character label',
      { devices: [{ id: 'a', label: 'x'.repeat(41), width: 1, height: 1 }] },
      false,
    ],
  ] as const)('both sides agree on %s', (_label, change, accepted) => {
    const candidate = { ...BASE, ...change };
    expect(core.validateManifest(candidate).ok).toBe(accepted);
    expect(contractAccepts(candidate)).toBe(accepted);
  });

  it.each(REVIEW_CASES)('core refuses $label', ({ change }) => {
    const candidate = { ...BASE, ...change } as core.ProjectManifest;
    expect(contractAccepts(candidate)).toBe(false);
    expect(core.validateManifest(candidate).ok).toBe(false);
  });

  it('accepts nothing in 5000 generated manifests that the schema refuses', () => {
    const generated = cases(5000);
    const looser = generated.filter(
      (candidate) => core.validateManifest(candidate).ok && !contractAccepts(candidate),
    );
    expect(looser.slice(0, 3)).toEqual([]);
    // The cases must exercise both sides, or the check above proves nothing.
    const accepted = generated.filter((candidate) => core.validateManifest(candidate).ok).length;
    expect(accepted).toBeGreaterThan(50);
    expect(accepted).toBeLessThan(generated.length - 50);
  });

  it('builds nothing from generated inputs that the schema refuses', () => {
    const looser = cases(5000)
      .map((candidate) =>
        core.createProjectManifest({
          id: candidate.id,
          name: candidate.name,
          providerId: candidate.providerId,
          templateId: candidate.templateId,
          now: candidate.createdAt,
          devices: candidate.devices,
        }),
      )
      .filter((result) => result.ok && !contractAccepts(result.manifest));
    expect(looser.slice(0, 3)).toEqual([]);
  });
});
